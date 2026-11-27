import * as S from "@saarvyn/shared";
import {
  TERMINAL_PARCEL_STATUSES,
  TERMINAL_RETURN_STATUSES,
  ZONE_COLORS,
  haversineMeters,
  istDate,
  pinInfo,
  zoneCode,
} from "@saarvyn/shared";
import { ensureBranchZones, zoneCentre } from "../scheduling/zones.js";
import { z } from "zod";
import { AuditService, DB, OutboxService, ScopeService } from "../../common/core.js";

import { AppError } from "../../common/errors.js";
import { isOid, mustFind } from "../../common/util.js";
import { geo } from "../../db/schemas.js";
import { NotificationsService } from "../notifications/notifications.service.js";
export class OrganisationService {
  static {
    this.inject = [DB, AuditService, OutboxService, ScopeService, NotificationsService];
  }
  constructor(db, audit, outbox, scope, notify) {
    this.db = db;
    this.audit = audit;
    this.outbox = outbox;
    this.scope = scope;
    this.notify = notify;
  }
  async branch(idOrCode, p, grant) {
    const b = await mustFind(this.db.m.Branch, idOrCode, "Branch");
    if (p && grant) await this.scope.assertIn(p, grant, "branch", b, "Branch");
    return b;
  }
  /** Live (non terminal) parcels and open returns of a branch (BR-17). */
  async liveCounts(branchId, pins) {
    const pf = pins ? { pin: { $in: pins } } : {};
    const [parcels, returns] = await Promise.all([
      this.db.m.Parcel.countDocuments({ branchId, status: { $nin: TERMINAL_PARCEL_STATUSES }, ...pf }),
      this.db.m.ReturnRequest.countDocuments({
        branchId,
        status: { $nin: TERMINAL_RETURN_STATUSES },
        ...pf,
      }),
    ]);
    return { parcels, returns };
  }
  async list(p, grant) {
    const f = await this.scope.filter(p, grant, "branch");
    const branches = await this.db.m.Branch.find(f).sort({ status: 1, city: 1 }).lean();
    const today = istDate();
    const ids = branches.map((b) => b._id);
    const [managers, agentCounts, parcelsToday, health] = await Promise.all([
      this.db.m.User.find({ _id: { $in: branches.map((b) => b.managerUserId).filter(Boolean) } })
        .select("name")
        .lean(),
      this.db.m.Employee.aggregate([
        { $match: { branchId: { $in: ids }, role: "DELIVERY_AGENT", status: "ACTIVE" } },
        { $group: { _id: "$branchId", n: { $sum: 1 } } },
      ]),
      this.db.m.Parcel.aggregate([
        { $match: { branchId: { $in: ids }, deliveryDate: today } },
        { $group: { _id: "$branchId", n: { $sum: 1 } } },
      ]),
      this.db.m.DailyMetric.find({ branchId: { $in: ids }, metric: "healthScore" })
        .sort({ date: -1 })
        .lean(),
    ]);
    const mgr = new Map(managers.map((m) => [String(m._id), m.name]));
    const ag = new Map(agentCounts.map((a) => [String(a._id), a.n]));
    const pt = new Map(parcelsToday.map((a) => [String(a._id), a.n]));
    const hs = new Map();
    for (const h of health) if (!hs.has(String(h.branchId))) hs.set(String(h.branchId), h.value ?? 0);
    return {
      items: branches.map((b) => ({
        id: String(b._id),
        code: b.code,
        city: b.city,
        state: b.state,
        status: b.status,
        manager: b.managerUserId ? (mgr.get(String(b.managerUserId)) ?? null) : null,
        managerless: !b.managerUserId && ["ACTIVE", "PAUSED", "DRAFT"].includes(b.status),
        agents: ag.get(String(b._id)) ?? 0,
        pinCount: b.pinCodes?.length ?? 0,
        parcelsToday: pt.get(String(b._id)) ?? 0,
        health: hs.get(String(b._id)) ?? null,
        location: b.location ? { lat: b.location.coordinates[1], lng: b.location.coordinates[0] } : null,
        autonomyMode: b.slotSettings?.autonomyMode,
      })),
    };
  }
  async detail(b) {
    const [warehouses, pins, manager, counts, checklist] = await Promise.all([
      this.db.m.Warehouse.find({ branchId: b._id }).lean(),
      this.db.m.PinCode.find({ branchId: b._id, ...(["ACTIVE", "PAUSED"].includes(b.status) ? { active: true } : {}) })
        .sort({ pin: 1 })
        .lean(),
      b.managerUserId ? this.db.m.User.findById(b.managerUserId).select("name email status lastLoginAt").lean() : null,
      this.liveCounts(b._id),
      this.checklist(b),
    ]);
    return {
      ...b,
      id: String(b._id),
      warehouses,
      pins: pins.map((x) => ({
        pin: x.pin,
        locality: x.locality,
        centroid: x.centroid ? { lat: x.centroid.coordinates[1], lng: x.centroid.coordinates[0] } : null,
      })),
      manager,
      live: counts,
      checklist,
    };
  }
  async create(p, body) {
    if (body.fromPlannedId) {
      const planned = await mustFind(this.db.m.Branch, body.fromPlannedId, "Planned city");
      if (planned.status !== "PLANNED")
        throw new AppError("CONFLICT", "Only planned cities can be launched from the map.");
      await this.db.m.Branch.updateOne(
        { _id: planned._id },
        {
          $set: {
            status: "DRAFT",
            city: body.city,
            state: body.state,
            address: body.address,
            ...(body.location ? { location: geo(body.location.lat, body.location.lng) } : {}),
          },
        },
      );
      await this.audit.log(p, {
        action: "branch.create",
        object: { kind: "branch", id: String(planned._id), code: planned.code },
        before: { status: "PLANNED" },
        after: { status: "DRAFT" },
      });
      return this.branch(String(planned._id));
    }
    if (await this.db.m.Branch.exists({ code: body.code }))
      throw new AppError("CONFLICT", `Branch code ${body.code} is already used.`);
    const [b] = await this.db.m.Branch.create([
      {
        code: body.code,
        city: body.city,
        state: body.state,
        address: body.address,
        status: "DRAFT",
        location: body.location ? geo(body.location.lat, body.location.lng) : undefined,
      },
    ]);
    await this.audit.log(p, {
      action: "branch.create",
      object: { kind: "branch", id: String(b._id), code: b.code },
      after: { status: "DRAFT" },
    });
    return b.toObject();
  }
  async patch(p, b, body) {
    const set = { ...body };
    if (body.location) set.location = geo(body.location.lat, body.location.lng);
    await this.db.m.Branch.updateOne({ _id: b._id }, { $set: set });
    await this.audit.log(p, {
      action: "branch.edit",
      object: { kind: "branch", id: String(b._id), code: b.code },
      branchId: b._id,
      before: b,
      after: set,
    });
    return this.branch(String(b._id));
  }
  /** 04 §11: activate requires ≥1 warehouse, ≥1 PIN, slot settings; missing manager or agents are warnings. */
  async checklist(b) {
    const [wh, agents] = await Promise.all([
      this.db.m.Warehouse.countDocuments({ branchId: b._id, status: "ACTIVE" }),
      this.db.m.Employee.countDocuments({ branchId: b._id, role: "DELIVERY_AGENT", status: "ACTIVE" }),
    ]);
    const items = [
      { key: "warehouse", label: "At least one warehouse", ok: wh > 0, blocking: true },
      { key: "pins", label: "At least one PIN code", ok: (b.pinCodes?.length ?? 0) > 0, blocking: true },
      { key: "slotSettings", label: "Slot settings", ok: !!b.slotSettings?.windowsEnabled?.length, blocking: true },
      { key: "pricing", label: "Pricing inherited from company settings", ok: true, blocking: true },
      {
        key: "manager",
        label: "Branch manager",
        ok: !!b.managerUserId,
        blocking: false,
        warning: b.managerUserId ? undefined : "You will act as manager until one is invited.",
      },
      {
        key: "agents",
        label: "Delivery agents",
        ok: agents > 0,
        blocking: false,
        warning: agents ? undefined : "No agents yet. Add them from Team after launch.",
      },
    ];
    return { items, canActivate: items.filter((i) => i.blocking).every((i) => i.ok) };
  }
  async activate(p, b) {
    const c = await this.checklist(b);
    if (!c.canActivate)
      throw new AppError("CHECKLIST_FAILED", "The branch is not ready to activate.", {
        failures: c.items.filter((i) => i.blocking && !i.ok),
      });
    if (!["DRAFT", "PAUSED"].includes(b.status))
      throw new AppError("CONFLICT", `A ${b.status?.toLowerCase()} branch cannot be activated.`);
    return this.setStatus(p, b, "ACTIVE", { launchedAt: b.launchedAt ?? new Date() });
  }
  async setStatus(p, b, status, extra = {}) {
    await this.db.tx(async (s) => {
      await this.db.m.Branch.updateOne({ _id: b._id }, { $set: { status, ...extra } }, { session: s });
      if (status === "ACTIVE" || status === "PAUSED") {
        // PIN uniqueness among ACTIVE and PAUSED branches (04 §11).
        for (const pin of b.pinCodes ?? []) {
          const other = await this.db.m.PinCode.findOne({ pin, active: true, branchId: { $ne: b._id } })
            .session(s)
            .lean();
          if (other) throw new AppError("CONFLICT", `PIN ${pin} already belongs to another active branch.`);
        }
        await this.db.m.PinCode.updateMany({ branchId: b._id }, { $set: { active: true } }, { session: s });
      }
      if (status === "DEACTIVATED")
        await this.db.m.PinCode.updateMany({ branchId: b._id }, { $set: { active: false } }, { session: s });
      await this.audit.log(
        p,
        {
          action: `branch.${status.toLowerCase()}`,
          object: { kind: "branch", id: String(b._id), code: b.code },
          branchId: b._id,
          before: { status: b.status },
          after: { status },
        },
        s,
      );
      await this.outbox.emit(
        {
          type: "branch.status_changed",
          aggregate: { kind: "branch", id: String(b._id), code: b.code },
          branchId: b._id,
          actor: p,
          data: { from: b.status, to: status },
        },
        s,
      );
    });
    return this.branch(String(b._id));
  }
  async pause(p, b) {
    if (b.status !== "ACTIVE") throw new AppError("CONFLICT", "Only an active branch can be paused.");
    return this.setStatus(p, b, "PAUSED");
  }
  async resume(p, b) {
    if (b.status !== "PAUSED") throw new AppError("CONFLICT", "Only a paused branch can be resumed.");
    return this.setStatus(p, b, "ACTIVE");
  }
  /** D-17 / BR-17: blocked while live parcels or open returns exist. */
  async deactivate(p, b) {
    const live = await this.liveCounts(b._id);
    if (live.parcels > 0 || live.returns > 0) {
      throw new AppError(
        "BRANCH_HAS_LIVE_PARCELS",
        `${b.city} still has ${live.parcels} live parcels and ${live.returns} open returns. Finish or hand them back first.`,
        live,
      );
    }
    if (b.status === "DEACTIVATED") throw new AppError("CONFLICT", "The branch is already deactivated.");
    if (b.managerUserId) await this.db.m.Branch.updateOne({ _id: b._id }, { $unset: { managerUserId: "" } });
    return this.setStatus(p, b, "DEACTIVATED", { deactivatedAt: new Date() });
  }
  async putSlotSettings(p, b, body) {
    const lim = b.slotLimits ?? S.DEFAULT_SLOT_LIMITS;
    if (p.role === "BRANCH_MANAGER" || p.actingBranchId) {
      if (body.bufferPct < (lim.bufferPctMin ?? 0) || body.bufferPct > (lim.bufferPctMax ?? 100)) {
        throw new AppError(
          "VALIDATION_FAILED",
          `Buffer must stay between ${lim.bufferPctMin}% and ${lim.bufferPctMax}%.`,
          { fieldErrors: { bufferPct: [`Between ${lim.bufferPctMin} and ${lim.bufferPctMax}`] } },
        );
      }
      if (body.autonomyMode !== b.slotSettings?.autonomyMode)
        throw new AppError("FORBIDDEN", "Only the Super Admin can change the autonomy mode.");
    }
    await this.db.m.Branch.updateOne({ _id: b._id }, { $set: { slotSettings: body } });
    await this.audit.log(p, {
      action: "branch.slotSettings.edit",
      object: { kind: "branch", id: String(b._id), code: b.code },
      branchId: b._id,
      before: b.slotSettings,
      after: body,
    });
    return body;
  }
  async putSlotLimits(p, b, body) {
    await this.db.m.Branch.updateOne({ _id: b._id }, { $set: { slotLimits: body } });
    await this.audit.log(p, {
      action: "branch.slotSettings.limits",
      object: { kind: "branch", id: String(b._id), code: b.code },
      branchId: b._id,
      before: b.slotLimits,
      after: body,
      category: "PERMISSION",
    });
    return body;
  }
  async addPins(p, b, body) {
    const results = [];
    for (const x of body.pins) {
      const owned = await this.db.m.PinCode.findOne({ pin: x.pin, active: true }).lean();
      if (owned && String(owned.branchId) !== String(b._id)) {
        const other = await this.db.m.Branch.findById(owned.branchId).select("code status").lean();
        if (other && ["ACTIVE", "PAUSED"].includes(other.status)) {
          results.push({ pin: x.pin, ok: false, error: `Already served by ${other.code}` });
          continue;
        }
      }
      if (b.pinCodes?.includes(x.pin)) {
        results.push({ pin: x.pin, ok: false, error: "Already in this branch" });
        continue;
      }
      const c =
        x.centroid ??
        pinInfo(x.pin) ??
        (b.location ? { lat: b.location.coordinates[1], lng: b.location.coordinates[0] } : { lat: 20.59, lng: 78.96 });
      const active = ["ACTIVE", "PAUSED"].includes(b.status);
      await this.db.m.PinCode.updateOne(
        { pin: x.pin, branchId: b._id },
        { $set: { locality: x.locality, centroid: geo(c.lat, c.lng), active } },
        { upsert: true },
      );
      await this.db.m.Branch.updateOne({ _id: b._id }, { $addToSet: { pinCodes: x.pin } });
      await this.addPinToZone(b, x.pin, c);
      results.push({ pin: x.pin, ok: true });
    }
    await this.audit.log(p, {
      action: "branch.pins.add",
      object: { kind: "branch", id: String(b._id), code: b.code },
      branchId: b._id,
      after: { pins: results.filter((r) => r.ok).map((r) => r.pin) },
    });
    return { results };
  }
  /** A new PIN joins the zone with the nearest centre; a branch with no zones yet gets its first zone. */
  async addPinToZone(b, pin, c) {
    const fresh = await this.db.m.Branch.findById(b._id).select("code zones pinCodes").lean();
    let zones = fresh.zones?.length ? fresh.zones.map((z) => ({ ...z })) : [];
    if (zones.some((z) => z.pins.includes(pin))) return;
    if (!zones.length) zones = [{ code: `${fresh.code}-Z1`, name: "Zone 1", color: ZONE_COLORS[0], pins: [] }];
    let best = zones[0];
    let bestD = Infinity;
    for (const z of zones) {
      const centre = zoneCentre(z);
      const d = centre ? haversineMeters(centre, c) : Infinity;
      if (d < bestD) {
        bestD = d;
        best = z;
      }
    }
    best.pins.push(pin);
    await this.db.m.Branch.updateOne({ _id: b._id }, { $set: { zones } });
  }
  /** Delivery zones of a branch, with the localities of their PIN codes. */
  async deliveryZones(b) {
    const zones = await ensureBranchZones(this.db, b);
    return {
      branch: { id: String(b._id), code: b.code, city: b.city },
      zones: zones.map((z) => ({
        ...z,
        localities: z.pins.map((pin) => ({ pin, locality: pinInfo(pin)?.locality ?? pin })),
      })),
    };
  }
  /** Rename zones, change colours or move PIN codes between zones. Every PIN of the branch must be in exactly one zone. */
  async setDeliveryZones(p, b, body) {
    const pins = new Set(b.pinCodes ?? []);
    const seen = new Set();
    for (const z of body.zones)
      for (const pin of z.pins) {
        if (!pins.has(pin)) throw new AppError("VALIDATION_FAILED", `PIN ${pin} is not served by this branch.`);
        if (seen.has(pin)) throw new AppError("VALIDATION_FAILED", `PIN ${pin} is in two zones.`);
        seen.add(pin);
      }
    const missing = [...pins].filter((x) => !seen.has(x));
    if (missing.length)
      throw new AppError("VALIDATION_FAILED", `Put every PIN code in a zone. Missing: ${missing.join(", ")}.`);
    if (new Set(body.zones.map((z) => z.code)).size !== body.zones.length)
      throw new AppError("VALIDATION_FAILED", "Zone codes must be different.");
    const zones = body.zones.map((z, i) => ({
      code: z.code,
      name: z.name,
      color: z.color ?? ZONE_COLORS[i % ZONE_COLORS.length],
      pins: z.pins,
    }));
    const before = await ensureBranchZones(this.db, b);
    await this.db.m.Branch.updateOne({ _id: b._id }, { $set: { zones } });
    await this.audit.log(p, {
      action: "branch.zones.edit",
      object: { kind: "branch", id: String(b._id), code: b.code },
      branchId: b._id,
      before: { zones: before },
      after: { zones },
    });
    return this.deliveryZones({ ...b, zones });
  }
  /** Removing a PIN with live parcels is blocked and lists the parcels (04 §11). */
  async removePin(p, b, pin) {
    const live = await this.db.m.Parcel.find({
      branchId: b._id,
      pin,
      status: { $nin: TERMINAL_PARCEL_STATUSES },
    })
      .select("code status")
      .limit(50)
      .lean();
    if (live.length)
      throw new AppError("PIN_HAS_LIVE_PARCELS", `PIN ${pin} has ${live.length} live parcels.`, {
        parcels: live.map((x) => ({ code: x.code, status: x.status })),
      });
    await this.db.tx(async (s) => {
      await this.db.m.Branch.updateOne({ _id: b._id }, { $pull: { pinCodes: pin } }, { session: s });
      await this.db.m.PinCode.deleteOne({ pin, branchId: b._id }, { session: s });
      await this.audit.log(
        p,
        {
          action: "branch.pins.remove",
          object: { kind: "branch", id: String(b._id), code: b.code },
          branchId: b._id,
          before: { pin },
        },
        s,
      );
    });
    return { removed: pin };
  }
  async createWarehouse(p, body) {
    const b = await this.branch(body.branchId);
    const city = b.code.slice(0, 3);
    const n = (await this.db.m.Warehouse.countDocuments({ branchId: b._id })) + 1;
    const code = S.warehouseCode(city, n);
    const zones = ["A", "B", "C", "D"].flatMap((r) =>
      [1, 2, 3, 4].map((c) => ({
        code: zoneCode(city, `${r}${c}`),
        name: `Rack ${r}${c}`,
        capacityUnits: Math.floor(body.capacityUnits / 16),
      })),
    );
    const [w] = await this.db.m.Warehouse.create([
      { ...body, branchId: b._id, code, location: geo(body.location.lat, body.location.lng), zones },
    ]);
    await this.db.m.Branch.updateOne({ _id: b._id }, { $addToSet: { warehouseIds: w._id } });
    await this.audit.log(p, {
      action: "warehouse.create",
      object: { kind: "warehouse", id: String(w._id), code },
      branchId: b._id,
      after: { code, capacityUnits: body.capacityUnits },
    });
    return w.toObject();
  }
  async patchWarehouse(p, id, body) {
    const w = await mustFind(this.db.m.Warehouse, id, "Warehouse");
    const set = { ...body };
    if (body.location) set.location = geo(body.location.lat, body.location.lng);
    await this.db.m.Warehouse.updateOne({ _id: w._id }, { $set: set });
    await this.audit.log(p, {
      action: "warehouse.edit",
      object: { kind: "warehouse", id: String(w._id), code: w.code },
      branchId: w.branchId,
      before: w,
      after: set,
    });
    return this.db.m.Warehouse.findById(w._id).lean();
  }
  async putZones(p, id, body) {
    const w = await mustFind(this.db.m.Warehouse, id, "Warehouse");
    await this.db.m.Warehouse.updateOne({ _id: w._id }, { $set: { zones: body.zones } });
    await this.audit.log(p, {
      action: "warehouse.zones",
      object: { kind: "warehouse", id: String(w._id), code: w.code },
      branchId: w.branchId,
      after: { zones: body.zones.length },
    });
    return this.db.m.Warehouse.findById(w._id).lean();
  }
}
export class OrganisationController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [OrganisationService, DB, ScopeService];
  }
  static {
    this.classMeta = { tags: ["organisation"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "branches",
        handler: "list",
        meta: { perm: ["branch.view", "dashboard.company"] },
        args: [{ kind: "me" }, { kind: "grant" }],
      },
      {
        method: "post",
        path: "branches",
        handler: "create",
        meta: { perm: ["branch.create"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.createBranchBody }],
      },
      {
        method: "get",
        path: "branches/:id",
        handler: "get",
        meta: { perm: ["branch.view", "dashboard.company"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "patch",
        path: "branches/:id",
        handler: "patch",
        meta: { perm: ["branch.edit"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.patchBranchBody }],
      },
      {
        method: "post",
        path: "branches/:id/activate",
        handler: "activate",
        status: 200,
        meta: { perm: ["branch.create"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "branches/:id/pause",
        handler: "pause",
        status: 200,
        meta: { perm: ["branch.pause"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "branches/:id/resume",
        handler: "resume",
        status: 200,
        meta: { perm: ["branch.pause"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "branches/:id/deactivate",
        handler: "deactivate",
        status: 200,
        meta: { perm: ["branch.deactivate"], reauth: "branch.deactivate" },
        args: [{ kind: "me" }, { kind: "param", name: "id" }],
      },
      {
        method: "get",
        path: "branches/:id/slot-settings",
        handler: "getSlot",
        meta: { perm: ["branch.slotSettings.edit"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "put",
        path: "branches/:id/slot-settings",
        handler: "putSlot",
        meta: { perm: ["branch.slotSettings.edit"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.slotSettingsBody },
        ],
      },
      {
        method: "put",
        path: "branches/:id/route-costs",
        handler: "putRouteCosts",
        meta: { perm: ["branch.slotSettings.edit"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.routeCostsBody },
        ],
      },
      {
        method: "put",
        path: "branches/:id/slot-limits",
        handler: "putLimits",
        meta: { perm: ["branch.slotSettings.limits"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.slotLimitsBody }],
      },
      {
        method: "put",
        path: "branches/:id/preferences",
        handler: "putPrefs",
        meta: { perm: ["branch.slotSettings.edit"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }, { kind: "body" }],
      },
      {
        method: "get",
        path: "branches/:id/zones",
        handler: "deliveryZones",
        meta: { perm: ["branch.view", "dashboard.company", "slotPlan.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "put",
        path: "branches/:id/zones",
        handler: "setDeliveryZones",
        meta: { perm: ["branch.slotSettings.edit"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.deliveryZonesBody },
        ],
      },
      {
        method: "get",
        path: "branches/:id/pin-codes",
        handler: "pins",
        meta: { perm: ["branch.view", "dashboard.company"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "branches/:id/pin-codes",
        handler: "addPins",
        status: 200,
        meta: { perm: ["branch.edit"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.pinCodesBody }],
      },
      {
        method: "delete",
        path: "branches/:id/pin-codes/:pin",
        handler: "removePin",
        meta: { perm: ["branch.edit"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "param", name: "pin" }],
      },
      {
        method: "get",
        path: "branches/:id/checklist",
        handler: "checklist",
        meta: { perm: ["branch.create"] },
        args: [{ kind: "param", name: "id" }],
      },
      {
        method: "get",
        path: "warehouses",
        handler: "warehouses",
        meta: { perm: ["warehouse.manage", "branch.view"] },
        args: [{ kind: "me" }, { kind: "grant" }],
      },
      {
        method: "post",
        path: "warehouses",
        handler: "createWarehouse",
        meta: { perm: ["warehouse.manage"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.warehouseBody }],
      },
      {
        method: "get",
        path: "warehouses/:id",
        handler: "warehouse",
        meta: { perm: ["warehouse.manage", "branch.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "patch",
        path: "warehouses/:id",
        handler: "patchWarehouse",
        meta: { perm: ["warehouse.manage"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.patchWarehouseBody }],
      },
      {
        method: "put",
        path: "warehouses/:id/zones",
        handler: "zones",
        meta: { perm: ["warehouse.manage"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.zonesBody }],
      },
      {
        method: "get",
        path: "pin-codes/:pin",
        handler: "pin",
        meta: { signedIn: true },
        args: [{ kind: "param", name: "pin" }],
      },
      { method: "get", path: "planned-cities", handler: "planned", meta: { perm: ["dashboard.company"] }, args: [] },
    ];
  }
  constructor(svc, db, scope) {
    this.svc = svc;
    this.db = db;
    this.scope = scope;
  }
  list(p, g) {
    return this.svc.list(p, g);
  }
  create(p, b) {
    return this.svc.create(p, b);
  }
  async get(p, g, id) {
    return this.svc.detail(await this.svc.branch(id, p, g));
  }
  async patch(p, id, b) {
    return this.svc.patch(p, await this.svc.branch(id), b);
  }
  async activate(p, id) {
    return this.svc.activate(p, await this.svc.branch(id));
  }
  async pause(p, id) {
    return this.svc.pause(p, await this.svc.branch(id));
  }
  async resume(p, id) {
    return this.svc.resume(p, await this.svc.branch(id));
  }
  async deactivate(p, id) {
    return this.svc.deactivate(p, await this.svc.branch(id));
  }
  async getSlot(p, g, id) {
    const b = await this.svc.branch(id, p, g);
    return {
      slotSettings: b.slotSettings,
      slotLimits: b.slotLimits,
      routeCosts: { bikePerKmPaise: 300, vanPerKmPaise: 800, perMinutePaise: 200, ...(b.routeCosts ?? {}) },
    };
  }
  /** Rates the route optimiser minimises: per km for bikes and vans, and per minute of the agent's time. */
  async putRouteCosts(p, g, id, body) {
    const b = await this.svc.branch(id, p, g);
    await this.db.m.Branch.updateOne({ _id: b._id }, { $set: { routeCosts: body } });
    await this.svc.audit.log(p, {
      action: "branch.routeCosts.edit",
      object: { kind: "branch", id: String(b._id), code: b.code },
      branchId: b._id,
      before: b.routeCosts,
      after: body,
    });
    return body;
  }
  async putSlot(p, g, id, b) {
    return this.svc.putSlotSettings(p, await this.svc.branch(id, p, g), b);
  }
  async putLimits(p, id, b) {
    return this.svc.putSlotLimits(p, await this.svc.branch(id), b);
  }
  async putPrefs(p, g, id, body) {
    const parsed = z
      .object({
        gateInstructionTemplates: z.array(z.string().max(200)).max(20),
        notificationPrefs: z.record(z.string(), z.boolean()),
      })
      .strict()
      .parse(body);
    const b = await this.svc.branch(id, p, g);
    await this.db.m.Branch.updateOne({ _id: b._id }, { $set: parsed });
    return parsed;
  }
  async pins(p, g, id) {
    const b = await this.svc.branch(id, p, g);
    const pins = await this.db.m.PinCode.find({ branchId: b._id }).sort({ pin: 1 }).lean();
    const live = await this.db.m.Parcel.aggregate([
      { $match: { branchId: b._id, status: { $nin: TERMINAL_PARCEL_STATUSES } } },
      { $group: { _id: "$pin", n: { $sum: 1 } } },
    ]);
    const lm = new Map(live.map((x) => [x._id, x.n]));
    return {
      items: pins.map((x) => ({
        pin: x.pin,
        locality: x.locality,
        active: x.active,
        centroid: x.centroid ? { lat: x.centroid.coordinates[1], lng: x.centroid.coordinates[0] } : null,
        liveParcels: lm.get(x.pin) ?? 0,
      })),
    };
  }
  async addPins(p, id, b) {
    return this.svc.addPins(p, await this.svc.branch(id), b);
  }
  async deliveryZones(p, g, id) {
    return this.svc.deliveryZones(await this.svc.branch(id, p, g));
  }
  async setDeliveryZones(p, g, id, body) {
    return this.svc.setDeliveryZones(p, await this.svc.branch(id, p, g), body);
  }
  async removePin(p, id, pin) {
    if (!/^\d{6}$/.test(pin)) throw new AppError("VALIDATION_FAILED", "PIN code must be 6 digits.");
    return this.svc.removePin(p, await this.svc.branch(id), pin);
  }
  async checklist(id) {
    return this.svc.checklist(await this.svc.branch(id));
  }
  async warehouses(p, g) {
    const f = await this.scope.filter(p, g, "branch");
    const branchIds = (await this.db.m.Branch.find(f).select("_id").lean()).map((b) => b._id);
    return { items: await this.db.m.Warehouse.find({ branchId: { $in: branchIds } }).lean() };
  }
  createWarehouse(p, b) {
    return this.svc.createWarehouse(p, b);
  }
  async warehouse(p, g, id) {
    const w = await mustFind(this.db.m.Warehouse, id, "Warehouse");
    await this.scope.assertIn(p, g, "manifest", w, "Warehouse");
    return w;
  }
  patchWarehouse(p, id, b) {
    return this.svc.patchWarehouse(p, id, b);
  }
  zones(p, id, b) {
    return this.svc.putZones(p, id, b);
  }
  async pin(pin) {
    if (!/^\d{6}$/.test(pin)) throw new AppError("VALIDATION_FAILED", "PIN code must be 6 digits.");
    const x = await this.db.m.PinCode.findOne({ pin, active: true }).lean();
    if (!x) {
      const info = pinInfo(pin);
      return { pin, served: false, locality: info?.locality ?? null, branch: null };
    }
    const b = await this.db.m.Branch.findById(x.branchId).select("code city status").lean();
    return {
      pin,
      served: b?.status === "ACTIVE",
      locality: x.locality,
      branch: b ? { id: String(x.branchId), code: b.code, city: b.city, status: b.status } : null,
    };
  }
  async planned() {
    return { items: await this.db.m.Branch.find({ status: "PLANNED" }).sort({ city: 1 }).lean() };
  }
}
void isOid;
