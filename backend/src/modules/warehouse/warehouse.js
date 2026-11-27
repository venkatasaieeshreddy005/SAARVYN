import * as S from "@saarvyn/shared";
import {
  COD_MISMATCH_TOLERANCE_PAISE,
  afterHubStatus,
  classify,
  earliestDeliveryDate,
  istDate,
  unitsFor,
} from "@saarvyn/shared";
import PDFDocument from "pdfkit";
import { AuditService, DB, ScopeService } from "../../common/core.js";

import { AppError, forbidden } from "../../common/errors.js";
import { SYSTEM } from "../../common/principal.js";
import { paginate } from "../../common/util.js";
import { idOr } from "../../common/util.js";
import { LedgerService } from "../finance/ledger.service.js";
import { IngestService } from "../manifests/ingest.service.js";
import { NotificationsService, guestLink } from "../notifications/notifications.service.js";
import { OtpService } from "../parcels/otp.service.js";
import { IncidentsCore, ScanService } from "../parcels/parcels.js";
import { ParcelStateService } from "../parcels/state.service.js";
import { RealtimeService } from "../realtime/realtime.js";
import { logger } from "../../common/logger.js";
import { branchFor } from "../dispatch/dispatch.js";
import { SchedulingService } from "../scheduling/scheduling.service.js";
export class WarehouseService {
  static {
    this.inject = [
      DB,
      ParcelStateService,
      ScanService,
      IncidentsCore,
      OtpService,
      NotificationsService,
      LedgerService,
      AuditService,
      RealtimeService,
      SchedulingService,
    ];
  }
  constructor(db, state, scan, incidents, otp, notify, ledger, audit, rt, scheduling) {
    this.scheduling = scheduling;
    this.db = db;
    this.state = state;
    this.scan = scan;
    this.incidents = incidents;
    this.otp = otp;
    this.notify = notify;
    this.ledger = ledger;
    this.audit = audit;
    this.rt = rt;
  }
  /** Suggested rack zone: least loaded zone in the warehouse. */
  async suggestZone(warehouseId) {
    const wh = warehouseId ? await this.db.m.Warehouse.findById(warehouseId).lean() : null;
    if (!wh?.zones?.length) return undefined;
    const load = await this.db.m.Parcel.aggregate([
      {
        $match: {
          warehouseId: wh._id,
          zone: { $ne: null },
          status: {
            $in: [
              "RECEIVED",
              "AWAITING_SLOT",
              "SCHEDULED",
              "ASSIGNED",
              "AT_HUB_AFTER_ATTEMPT",
              "ON_HOLD",
              "RTO_PENDING",
            ],
          },
        },
      },
      { $group: { _id: "$zone", n: { $sum: "$units" } } },
    ]);
    const m = new Map(load.map((l) => [l._id, l.n]));
    return (
      [...wh.zones].sort(
        (a, b) => (m.get(a.code) ?? 0) / (a.capacityUnits || 1) - (m.get(b.code) ?? 0) / (b.capacityUnits || 1),
      )[0]?.code ?? undefined
    );
  }
  /** Receive scan (05 §9.2): parcel status + custody + manifest counters in one transaction. */
  async receive(by, manifestId, body, grant) {
    const manifest = await this.db.m.Manifest.findById(manifestId).lean();
    if (!manifest) throw new AppError("NOT_FOUND", "Manifest not found.");
    if (manifest.status === "CLOSED") throw new AppError("CONFLICT", "This manifest is closed.");
    if (body.manual && !body.manualReason)
      throw new AppError("VALIDATION_FAILED", "Give a reason for typing the code.", {
        fieldErrors: { manualReason: ["Required"] },
      });
    const res = await this.scan.resolve(by, grant, body.code, body.manual, "RECEIVE");
    const match = res.matches.find((m) => String(m.manifestId ?? "") === manifestId) ?? res.matches[0];
    if (!match) throw new AppError("NOT_FOUND", `No parcel matches ${body.code}. Register it as unexpected.`);
    const parcel = await this.db.m.Parcel.findById(match.id).lean();
    if (String(parcel.manifestId) !== manifestId)
      throw new AppError("CONFLICT", `${parcel.code} belongs to another manifest.`, { parcel: parcel.code });
    if (!["MANIFESTED", "COLLECTED"].includes(parcel.status))
      throw new AppError("CONFLICT", `${parcel.code} was already received.`, {
        parcel: parcel.code,
        status: parcel.status,
      });
    const weight = body.actualWeightGrams ?? parcel.weightGrams ?? 0;
    const cls = classify(weight, parcel.dims ?? []);
    const zone = body.zone ?? (await this.suggestZone(parcel.warehouseId));
    const now = new Date();
    const result = await this.db.tx(async (s) => {
      const set = { receivedAt: now, earliestDate: earliestDeliveryDate(now), zone };
      let mismatch = false;
      if (body.actualWeightGrams && cls && cls !== parcel.class) {
        set.class = cls;
        set.units = unitsFor(cls);
        set.weightGrams = body.actualWeightGrams;
        mismatch = true;
      }
      const updated = await this.state.transition(
        {
          parcelId: parcel._id,
          to: "RECEIVED",
          actor: by,
          set,
          data: { manifest: manifest.code, condition: body.condition, manual: body.manual, weightMismatch: mismatch },
          expectFrom: ["MANIFESTED", "COLLECTED"],
        },
        s,
      );
      await this.db.m.CustodyEvent.create(
        [
          {
            parcelId: parcel._id,
            kind: "RECEIVED",
            fromHolder: { type: "PARTNER", id: String(parcel.partnerId) },
            toHolder: { type: "WAREHOUSE", id: String(parcel.warehouseId ?? "") },
            scannedBy: by.userId,
            manual: body.manual,
            at: now,
          },
        ],
        { session: s },
      );
      await this.db.m.Manifest.updateOne(
        { _id: manifest._id },
        { $inc: { receivedCount: 1 }, $set: { status: "RECEIVING" } },
        { session: s },
      );
      let incident;
      if (!cls) {
        const i = await this.incidents.open(
          {
            type: "OVERWEIGHT",
            severity: "HIGH",
            branchId: parcel.branchId,
            parcelId: parcel._id,
            hold: true,
            note: `Measured ${weight} g, above 20 kg.`,
            by,
            isDemo: !!parcel.isDemo,
          },
          s,
        );
        await this.state.transition({ parcelId: parcel._id, to: "ON_HOLD", actor: by, reason: "Overweight" }, s);
        incident = i.code;
      } else if (body.condition === "DAMAGED") {
        const i = await this.incidents.open(
          {
            type: "DAMAGED_AT_INTAKE",
            severity: "MEDIUM",
            branchId: parcel.branchId,
            parcelId: parcel._id,
            partnerId: parcel.partnerId,
            hold: true,
            note: body.note ?? "Damaged at intake",
            by,
            evidence: { photoKeys: body.photoKeys ?? [] },
            isDemo: !!parcel.isDemo,
          },
          s,
        );
        await this.state.transition({ parcelId: parcel._id, to: "ON_HOLD", actor: by, reason: "Damaged at intake" }, s);
        incident = i.code;
      }
      return { parcel: updated, incident, mismatch };
    });
    if (body.manual)
      await this.audit.log(by, {
        action: "receive.manual",
        object: { kind: "parcel", id: String(parcel._id), code: parcel.code },
        branchId: parcel.branchId,
        flags: ["MANUAL_ENTRY"],
        reason: body.manualReason,
      });
    this.rt.emit(`branch:${parcel.branchId}`, "parcel.updated", {
      type: "parcel",
      id: String(parcel._id),
      patch: { status: "RECEIVED" },
    });
    const partner = await this.db.m.Partner.findById(parcel.partnerId).select("code name").lean();
    return {
      parcel: {
        id: String(parcel._id),
        code: parcel.code,
        partner: partner?.code,
        pin: parcel.pin,
        class: result.parcel.class,
        units: result.parcel.units,
        weightGrams: result.parcel.weightGrams,
        zone,
        status: result.parcel.status,
      },
      weightMismatch: result.mismatch,
      incident: result.incident,
      labelUrl: `/api/v1/parcels/${parcel._id}/label.pdf`,
    };
  }
  async unexpected(by, manifestId, body) {
    const manifest = await this.db.m.Manifest.findById(manifestId).lean();
    if (!manifest) throw new AppError("NOT_FOUND", "Manifest not found.");
    await this.db.m.Manifest.updateOne({ _id: manifest._id }, { $inc: { unexpectedCount: 1 } });
    const inc = await this.incidents.open({
      type: "PARTNER_INTEGRATION",
      severity: "LOW",
      branchId: manifest.branchId,
      partnerId: manifest.partnerId,
      note: `Unexpected parcel ${body.code} on ${manifest.code}: ${body.note}`,
      by,
      isDemo: !!manifest.isDemo,
    });
    await this.audit.log(by, {
      action: "receive.unexpected",
      object: { kind: "manifest", id: String(manifest._id), code: manifest.code },
      branchId: manifest.branchId,
      after: { code: body.code },
    });
    return { registered: body.code, incident: inc.code };
  }
  /** Close manifest: missing parcels become MISSING_AT_WAREHOUSE incidents. */
  async close(by, manifestId) {
    const manifest = await this.db.m.Manifest.findById(manifestId).lean();
    if (!manifest) throw new AppError("NOT_FOUND", "Manifest not found.");
    if (manifest.status === "CLOSED") throw new AppError("CONFLICT", "Already closed.");
    const missing = await this.db.m.Parcel.find({
      manifestId: manifest._id,
      status: { $in: ["MANIFESTED", "COLLECTED"] },
    }).lean();
    await this.db.tx(async (s) => {
      for (const p of missing)
        await this.incidents.open(
          {
            type: "MISSING_AT_WAREHOUSE",
            severity: "HIGH",
            branchId: p.branchId,
            parcelId: p._id,
            partnerId: p.partnerId,
            note: `Not received when ${manifest.code} closed.`,
            by,
            isDemo: !!p.isDemo,
          },
          s,
        );
      await this.db.m.Manifest.updateOne(
        { _id: manifest._id },
        { $set: { status: "CLOSED", closedAt: new Date(), missingCount: missing.length } },
        { session: s },
      );
      await this.audit.log(
        by,
        {
          action: "manifest.close",
          object: { kind: "manifest", id: String(manifest._id), code: manifest.code },
          branchId: manifest.branchId,
          after: { missing: missing.length },
        },
        s,
      );
    });
    return { closed: true, missing: missing.map((p) => p.code) };
  }
  /* ---------- dispatch handover (two sided custody, 04 §5) ---------- */
  /** Agents with parcels assigned today, for the dispatch handover picker (03 §4). */
  async handoverAgents(b, date) {
    const agents = await this.db.m.Employee.find({ branchId: b._id, role: "DELIVERY_AGENT", status: "ACTIVE" })
      .select("name code vehicle")
      .sort({ code: 1 })
      .lean();
    const asg = await this.db.m.Assignment.aggregate([
      { $match: { branchId: b._id, date, status: "ACTIVE", parcelId: { $ne: null } } },
      { $group: { _id: "$agentId", n: { $sum: 1 }, ids: { $push: "$parcelId" } } },
    ]);
    const out = [];
    for (const a of agents) {
      const g = asg.find((x) => String(x._id) === String(a._id));
      const ids = g?.ids ?? [];
      const [outCount, pending] = await Promise.all([
        this.db.m.Parcel.countDocuments({ _id: { $in: ids }, status: "OUT_FOR_DELIVERY" }),
        this.db.m.CustodyEvent.countDocuments({
          parcelId: { $in: ids },
          kind: "HANDOVER_OUT",
          pendingConfirmation: true,
        }),
      ]);
      out.push({
        id: String(a._id),
        code: a.code,
        name: a.name,
        vehicle: a.vehicle?.type,
        assigned: g?.n ?? 0,
        out: outCount,
        scannedPending: pending,
      });
    }
    return { date, agents: out };
  }
  async handoverList(b, agentId, date) {
    const agent = await this.db.m.Employee.findOne({ ...idOr(agentId), branchId: b._id }).lean();
    if (!agent) throw new AppError("NOT_FOUND", "Agent not found.");
    const routes = await this.db.m.Route.find({ agentId: agent._id, date }).sort({ run: 1 }).lean();
    const order = new Map();
    let i = 0;
    for (const r of routes) for (const s of r.stops) for (const pid of s.parcelIds ?? []) order.set(String(pid), i++);
    const asg = await this.db.m.Assignment.find({
      agentId: agent._id,
      date,
      status: "ACTIVE",
      parcelId: { $ne: null },
    }).lean();
    const parcels = await this.db.m.Parcel.find({ _id: { $in: asg.map((a) => a.parcelId) } })
      .select("code status class units zone window codAmountPaise fragile")
      .lean();
    const pending = await this.db.m.CustodyEvent.find({
      parcelId: { $in: parcels.map((p) => p._id) },
      kind: "HANDOVER_OUT",
      pendingConfirmation: true,
    }).lean();
    const scanned = new Set(pending.map((c) => String(c.parcelId)));
    const sasg = new Map(asg.map((a) => [String(a.parcelId), a.stopSeq]));
    const items = parcels
      .map((p) => ({
        ...p,
        id: String(p._id),
        stopSeq: sasg.get(String(p._id)),
        routeOrder: order.get(String(p._id)) ?? 999,
        scanned: scanned.has(String(p._id)) || p.status === "OUT_FOR_DELIVERY",
        out: p.status === "OUT_FOR_DELIVERY",
      }))
      // Loading order = reverse of route order (last stop loaded first).
      .sort((a, b) => b.routeOrder - a.routeOrder);
    return {
      agent: { id: String(agent._id), code: agent.code, name: agent.name },
      date,
      items,
      scanned: items.filter((x) => x.scanned).length,
      total: items.length,
    };
  }
  async handoverScan(by, grant, b, agentId, code, manual) {
    const list = await this.handoverList(b, agentId, istDate());
    const res = await this.scan.resolve(by, grant, code, manual, "HANDOVER");
    const m = res.matches[0];
    if (!m) throw new AppError("NOT_FOUND", `No parcel matches ${code}.`);
    const item = list.items.find((i) => i.id === m.id);
    if (!item) throw new AppError("CONFLICT", `${m.code} is not on ${list.agent.name}'s list. Mismatches are blocked.`);
    if (item.status !== "ASSIGNED")
      throw new AppError("CONFLICT", `${m.code} is ${String(item.status).toLowerCase().replace(/_/g, " ")}.`);
    if (!item.scanned) {
      await this.db.m.CustodyEvent.create({
        parcelId: item._id,
        kind: "HANDOVER_OUT",
        fromHolder: { type: "WAREHOUSE", id: String(b._id) },
        toHolder: { type: "AGENT", id: list.agent.id },
        scannedBy: by.userId,
        manual,
        pendingConfirmation: true,
        at: new Date(),
      });
    }
    this.rt.emit([`agent:${list.agent.id}`, `branch:${b._id}`], "handover.progress", {
      type: "handover",
      id: list.agent.id,
      patch: { scanned: list.scanned + (item.scanned ? 0 : 1), total: list.total },
    });
    return { parcel: m.code, scanned: list.scanned + (item.scanned ? 0 : 1), total: list.total };
  }
  /** "Out for delivery" email at handover (no code: the delivery code is sent when the agent arrives). */
  async notifyOutForDelivery(p, emp, session) {
    const c = await this.db.m.Customer.findById(p.customerId).session(session).lean();
    if (!c || c.status === "DELETED") return;
    await this.notify.email(
      c.email,
      "out_for_delivery",
      {
        parcelCode: p.code,
        window: p.window,
        agentFirstName: emp.name.split(" ")[0],
        link: guestLink(p._id, c._id, c.tokenVersion ?? 0),
      },
      { session, parcelId: p._id, isDemo: !!p.isDemo },
    );
  }
  /** Agent accepts: both sides recorded → OUT_FOR_DELIVERY and an "out for delivery" email; the code follows at the door. */
  async accept(agent, parcelIds, missing) {
    const emp = await this.db.m.Employee.findById(agent.employeeId).lean();
    if (!emp) throw forbidden();
    const pending = await this.db.m.CustodyEvent.find({
      kind: "HANDOVER_OUT",
      pendingConfirmation: true,
      "toHolder.id": String(emp._id),
    }).lean();
    const pendingIds = new Set(pending.map((p) => String(p.parcelId)));
    const accepted = [];
    for (const id of parcelIds) {
      const p = await this.db.m.Parcel.findOne(idOr(id)).lean();
      if (!p || !pendingIds.has(String(p._id)))
        throw new AppError("CONFLICT", `${id} was not scanned out to you by the warehouse.`);
      if (p.deliveryDate !== istDate()) throw new AppError("CONFLICT", `${p.code} is not for today.`);
      await this.db.tx(async (s) => {
        await this.db.m.CustodyEvent.updateOne(
          { parcelId: p._id, kind: "HANDOVER_OUT", pendingConfirmation: true },
          { $set: { pendingConfirmation: false, confirmedBy: agent.userId } },
          { session: s },
        );
        await this.state.transition(
          { parcelId: p._id, to: "OUT_FOR_DELIVERY", actor: agent, expectFrom: "ASSIGNED" },
          s,
        );
        await this.notifyOutForDelivery(p, emp, s);
        await this.db.m.Route.updateMany(
          { agentId: emp._id, date: p.deliveryDate, status: "PROVISIONAL" },
          { $set: { status: "ACTIVE" } },
          { session: s },
        );
      });
      accepted.push(p.code);
    }
    const flagged = [];
    for (const id of missing) {
      const p = await this.db.m.Parcel.findOne(idOr(id)).lean();
      if (!p) continue;
      await this.db.m.CustodyEvent.deleteMany({ parcelId: p._id, kind: "HANDOVER_OUT", pendingConfirmation: true });
      const i = await this.incidents.open({
        type: "MISSING_AT_HANDOVER",
        severity: "HIGH",
        branchId: p.branchId,
        parcelId: p._id,
        agentId: emp._id,
        note: `${emp.name} did not receive ${p.code} at handover.`,
        by: agent,
        isDemo: !!p.isDemo,
      });
      flagged.push(i.code);
    }
    this.rt.emit(`branch:${emp.branchId}`, "handover.progress", {
      type: "handover",
      id: String(emp._id),
      patch: { accepted: accepted.length },
    });
    return { accepted: accepted.length, parcels: accepted, incidents: flagged };
  }
  /* ---------- returns in (failed attempts and pickups) ---------- */
  async returnsIn(by, grant, body) {
    const res = await this.scan.resolve(by, grant, body.code, body.manual, "RETURN_IN");
    if (res.kind === "RETURN") {
      const r = await this.db.m.ReturnRequest.findById(res.matches[0]?.id).lean();
      if (!r) throw new AppError("NOT_FOUND", "Return not found.");
      if (r.status !== "PICKED_UP")
        throw new AppError("CONFLICT", `${r.code} is ${r.status?.toLowerCase().replace(/_/g, " ")}.`);
      await this.db.tx(async (s) => {
        await this.state.transitionReturn(
          {
            returnId: r._id,
            to: "RECEIVED_AT_HUB",
            actor: by,
            set: { receivedAt: new Date(), ...(body.condition !== "GOOD" ? { condition: body.condition } : {}) },
          },
          s,
        );
        await this.db.m.CustodyEvent.create(
          [
            {
              returnId: r._id,
              parcelId: r.originalParcelId,
              kind: "RETURN_IN",
              fromHolder: { type: "AGENT", id: "" },
              toHolder: { type: "WAREHOUSE", id: String(r.branchId) },
              scannedBy: by.userId,
              manual: body.manual,
              at: new Date(),
            },
          ],
          { session: s },
        );
      });
      return { kind: "RETURN", code: r.code, status: "RECEIVED_AT_HUB" };
    }
    const m = res.matches[0];
    if (!m) throw new AppError("NOT_FOUND", `No parcel matches ${body.code}.`);
    const p = await this.db.m.Parcel.findById(m.id).lean();
    if (p.status !== "ATTEMPT_FAILED")
      throw new AppError(
        "CONFLICT",
        `${p.code} is ${p.status?.toLowerCase().replace(/_/g, " ")}, not a failed attempt.`,
      );
    const partner = await this.db.m.Partner.findById(p.partnerId).select("sla").lean();
    const next = afterHubStatus({
      attempts: p.attemptCount ?? 0,
      maxAttempts: partner?.sla?.maxAttempts ?? 3,
      todayIst: istDate(),
      promisedBy: p.promisedBy,
      graceDays: partner?.sla?.graceDays ?? 2,
      lastReason: p.lastFailureReason ?? undefined,
    });
    const lastAgent = p.assignmentId
      ? (await this.db.m.Assignment.findById(p.assignmentId).select("agentId").lean())?.agentId
      : null;
    const final = await this.db.tx(async (s) => {
      await this.state.transition(
        { parcelId: p._id, to: "AT_HUB_AFTER_ATTEMPT", actor: by, data: { condition: body.condition } },
        s,
      );
      await this.db.m.CustodyEvent.create(
        [
          {
            parcelId: p._id,
            kind: "RETURN_IN",
            fromHolder: { type: "AGENT", id: "" },
            toHolder: { type: "WAREHOUSE", id: String(p.warehouseId ?? "") },
            scannedBy: by.userId,
            manual: body.manual,
            at: new Date(),
          },
        ],
        { session: s },
      );
      if (body.condition !== "GOOD") {
        await this.incidents.open(
          {
            type: "DAMAGED_AT_INTAKE",
            severity: "MEDIUM",
            branchId: p.branchId,
            parcelId: p._id,
            hold: true,
            note: body.note ?? "Damaged on return",
            by,
            isDemo: !!p.isDemo,
          },
          s,
        );
        await this.state.transition({ parcelId: p._id, to: "ON_HOLD", actor: SYSTEM, reason: "Damaged on return" }, s);
        return "ON_HOLD";
      }
      if (p.assignmentId)
        await this.db.m.Assignment.updateOne(
          { _id: p.assignmentId },
          { $set: { status: "COMPLETED" } },
          { session: s },
        );
      await this.state.transition(
        {
          parcelId: p._id,
          to: next,
          actor: SYSTEM,
          set: {
            earliestDate: S.addDays(istDate(), 1),
            // A failed delivery is a missed parcel: after the customer chooses again, the manager assigns it by hand.
            ...(next === "AWAITING_SLOT"
              ? {
                  missed: {
                    reason: p.lastFailureReason ?? "ATTEMPT_FAILED",
                    at: new Date(),
                    agentId: lastAgent ?? null,
                    count: (p.missed?.count ?? 0) + 1,
                  },
                }
              : {}),
          },
          unset: ["assignmentId", "reservationId", "deliveryDate", "window", "otp"],
        },
        s,
      );
      return next;
    });
    // The customer chooses a new window, from the next day. If no day can be booked yet, the email waits and goes
    // out when the next plan publishes.
    if (final === "AWAITING_SLOT") {
      const fresh = await this.db.m.Parcel.findById(p._id).lean();
      const c = await this.db.m.Customer.findById(p.customerId).select("name").lean();
      await this.scheduling
        .offerOrDefer(fresh, "slot_invite", {
          firstName: c?.name?.split(" ")[0],
          parcelCode: p.code,
          earliestDate: fresh.earliestDate,
        })
        .catch((err) => logger.warn({ err: err.message, parcel: p.code }, "new window email failed"));
    }
    return { kind: "PARCEL", code: p.code, status: final };
  }
  /* ---------- partner handover (RTO and returns) ---------- */
  async partnerHandover(by, grant, body) {
    const partner = await this.db.m.Partner.findOne(
      /^[a-f0-9]{24}$/i.test(body.partnerId) ? { _id: body.partnerId } : { code: body.partnerId.toUpperCase() },
    ).lean();
    if (!partner) throw new AppError("NOT_FOUND", "Partner not found.");
    const rows = [];
    const batchId = `HND-${partner.code}-${Date.now().toString(36).toUpperCase()}`;
    for (const code of body.codes) {
      const res = await this.scan.resolve(by, grant, code, false, "PARTNER_HANDOVER");
      const m = res.matches[0];
      if (!m) throw new AppError("NOT_FOUND", `No parcel or return matches ${code}.`);
      if (res.kind === "RETURN") {
        const r = await this.db.m.ReturnRequest.findById(m.id).lean();
        if (String(r.partnerId) !== String(partner._id))
          throw new AppError("CONFLICT", `${r.code} belongs to another partner.`);
        if (r.status !== "RECEIVED_AT_HUB") throw new AppError("CONFLICT", `${r.code} is not at the hub.`);
        await this.db.tx(async (s) => {
          await this.state.transitionReturn(
            {
              returnId: r._id,
              to: "HANDED_TO_PARTNER",
              actor: by,
              set: { handedOverAt: new Date(), handoverBatchId: batchId },
            },
            s,
          );
          await this.db.m.CustodyEvent.create(
            [
              {
                returnId: r._id,
                parcelId: r.originalParcelId,
                kind: "RETURN_TO_PARTNER",
                fromHolder: { type: "WAREHOUSE", id: String(r.branchId) },
                toHolder: { type: "PARTNER", id: String(partner._id) },
                scannedBy: by.userId,
                at: new Date(),
              },
            ],
            { session: s },
          );
        });
        rows.push({ code: r.code, kind: "Return", status: "Handed to partner" });
      } else {
        const p = await this.db.m.Parcel.findById(m.id).lean();
        if (String(p.partnerId) !== String(partner._id))
          throw new AppError("CONFLICT", `${p.code} belongs to another partner.`);
        if (p.status !== "RTO_PENDING")
          throw new AppError("CONFLICT", `${p.code} is not waiting for return to origin.`);
        await this.db.tx(async (s) => {
          await this.state.transition(
            {
              parcelId: p._id,
              to: "RTO_HANDED_OVER",
              actor: by,
              data: { batchId, representative: body.representativeName },
            },
            s,
          );
          await this.db.m.CustodyEvent.create(
            [
              {
                parcelId: p._id,
                kind: "RTO_OUT",
                fromHolder: { type: "WAREHOUSE", id: String(p.warehouseId ?? "") },
                toHolder: { type: "PARTNER", id: String(partner._id) },
                scannedBy: by.userId,
                at: new Date(),
              },
            ],
            { session: s },
          );
          await this.ledger.onRtoHandedOver(p, new Date(), s);
        });
        rows.push({ code: p.code, kind: "RTO", status: "Returned to partner" });
      }
    }
    await this.audit.log(by, {
      action: "warehouse.partnerHandover",
      object: { kind: "partner", id: String(partner._id), code: batchId },
      after: { count: rows.length, representative: body.representativeName },
    });
    return { batchId, partner: partner.code, rows, representativeName: body.representativeName, at: new Date() };
  }
  async handoverSheet(batch, by) {
    const doc = new PDFDocument({ size: "A4", margin: 48 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    const done = new Promise((r) => doc.on("end", () => r(Buffer.concat(chunks))));
    doc.font("Helvetica-Bold").fontSize(18).text("SAARVYN partner handover sheet");
    doc
      .font("Helvetica")
      .fontSize(10)
      .text(`Batch ${batch.batchId} · Partner ${batch.partner} · ${S.formatIST(batch.at)} IST`);
    doc.text(`Handed over by ${by.name} to ${batch.representativeName}`).moveDown();
    batch.rows.forEach((r, i) =>
      doc.font("Courier").text(`${String(i + 1).padStart(3)}  ${r.code.padEnd(22)} ${r.kind.padEnd(8)} ${r.status}`),
    );
    doc
      .moveDown(2)
      .font("Helvetica")
      .text("Partner representative signature: ____________________")
      .moveDown()
      .text("SAARVYN operator signature: ____________________");
    doc.moveDown().fontSize(8).text("Simulated demonstration document. No real partnership exists.");
    doc.end();
    return done;
  }
  /* ---------- cash deposits (BR-23) ---------- */
  async deposit(by, b, body) {
    const agent = await this.db.m.Employee.findOne({ ...idOr(body.agentId), branchId: b._id }).lean();
    if (!agent) throw new AppError("NOT_FOUND", "Agent not found.");
    const date = body.date ?? istDate();
    const cash = await this.db.m.CodCollection.find({ agentId: agent._id, date, mode: "CASH", depositId: null }).lean();
    const expected = cash.reduce((s, c) => s + (c.amountPaise ?? 0), 0);
    const diff = body.countedCashPaise - expected;
    const mismatch = Math.abs(diff) > COD_MISMATCH_TOLERANCE_PAISE;
    const out = await this.db.tx(async (s) => {
      const [dep] = await this.db.m.CodDeposit.create(
        [
          {
            agentId: agent._id,
            branchId: b._id,
            date,
            expectedCashPaise: expected,
            countedCashPaise: body.countedCashPaise,
            receivedBy: by.userId,
            status: mismatch ? "MISMATCH" : "MATCHED",
            isDemo: !!b.isDemo,
          },
        ],
        { session: s },
      );
      await this.db.m.CodCollection.updateMany(
        { _id: { $in: cash.map((c) => c._id) } },
        { $set: { depositId: dep._id } },
        { session: s },
      );
      let incident;
      if (mismatch) {
        const i = await this.incidents.open(
          {
            type: "COD_MISMATCH",
            severity: Math.abs(diff) > 100_000 ? "HIGH" : "MEDIUM",
            branchId: b._id,
            agentId: agent._id,
            note: `${agent.name}: expected ${S.formatINR(expected)}, counted ${S.formatINR(body.countedCashPaise)} (${diff < 0 ? "short" : "over"} by ${S.formatINR(Math.abs(diff))}).`,
            by,
            evidence: { expected, counted: body.countedCashPaise, diff },
            isDemo: !!b.isDemo,
          },
          s,
        );
        await this.db.m.CodDeposit.updateOne({ _id: dep._id }, { $set: { incidentId: i._id } }, { session: s });
        incident = i.code;
      }
      await this.audit.log(
        by,
        {
          action: "cod.deposit",
          object: { kind: "cod_deposit", id: String(dep._id) },
          branchId: b._id,
          after: { expected, counted: body.countedCashPaise },
          category: "FINANCE",
        },
        s,
      );
      return { depositId: String(dep._id), status: dep.status, incident };
    });
    return { ...out, expectedCashPaise: expected, countedCashPaise: body.countedCashPaise, differencePaise: diff };
  }
  async reconciliation(b, date) {
    const agents = await this.db.m.Employee.find({ branchId: b._id, role: "DELIVERY_AGENT" })
      .select("name code")
      .lean();
    const cols = await this.db.m.CodCollection.find({ branchId: b._id, date }).lean();
    const deps = await this.db.m.CodDeposit.find({ branchId: b._id, date }).lean();
    const rows = agents.map((a) => {
      const mine = cols.filter((c) => String(c.agentId) === String(a._id));
      const cash = mine.filter((c) => c.mode === "CASH").reduce((s, c) => s + (c.amountPaise ?? 0), 0);
      const upi = mine.filter((c) => c.mode === "UPI_SIMULATED");
      const dep = deps.filter((d) => String(d.agentId) === String(a._id));
      return {
        agent: { id: String(a._id), code: a.code, name: a.name },
        expectedCashPaise: cash,
        depositedPaise: dep.reduce((s, d) => s + (d.countedCashPaise ?? 0), 0),
        upiPaise: upi.reduce((s, c) => s + (c.amountPaise ?? 0), 0),
        upiRefs: upi.map((c) => c.upiRef),
        deposits: dep,
        status: dep.some((d) => d.status === "MISMATCH")
          ? "MISMATCH"
          : dep.length
            ? "MATCHED"
            : cash
              ? "PENDING"
              : "NONE",
      };
    });
    return {
      date,
      rows,
      totals: {
        cash: rows.reduce((s, r) => s + r.expectedCashPaise, 0),
        upi: rows.reduce((s, r) => s + r.upiPaise, 0),
        deposited: rows.reduce((s, r) => s + r.depositedPaise, 0),
      },
    };
  }
  /** /warehouse Today counters. */
  async today(b) {
    const today = istDate();
    const startToday = S.istToUtc(today, "00:00");
    const [inbound, received, pending, damaged, ready, returnsWaiting, rto] = await Promise.all([
      this.db.m.Manifest.find({ branchId: b._id, status: { $in: ["OPEN", "RECEIVING"] } })
        .sort({ submittedAt: -1 })
        .limit(20)
        .lean(),
      this.db.m.Parcel.countDocuments({ branchId: b._id, receivedAt: { $gte: startToday } }),
      this.db.m.Parcel.countDocuments({ branchId: b._id, status: { $in: ["MANIFESTED", "COLLECTED"] } }),
      this.db.m.Incident.countDocuments({ branchId: b._id, type: "DAMAGED_AT_INTAKE", status: { $ne: "RESOLVED" } }),
      this.db.m.Parcel.countDocuments({ branchId: b._id, status: "ASSIGNED", deliveryDate: today }),
      this.db.m.Parcel.countDocuments({ branchId: b._id, status: "ATTEMPT_FAILED" }),
      this.db.m.Parcel.countDocuments({ branchId: b._id, status: "RTO_PENDING" }),
    ]);
    const partners = new Map(
      (
        await this.db.m.Partner.find({ _id: { $in: inbound.map((m) => m.partnerId) } })
          .select("code name")
          .lean()
      ).map((p) => [String(p._id), p]),
    );
    const returnsAtHub = await this.db.m.ReturnRequest.countDocuments({ branchId: b._id, status: "RECEIVED_AT_HUB" });
    return {
      expectedInbound: inbound.map((m) => ({ ...m, id: String(m._id), partner: partners.get(String(m.partnerId)) })),
      received,
      pendingScans: pending,
      damaged,
      readyForDispatch: ready,
      returnsWaiting,
      partnerHandoversDue: rto + returnsAtHub,
    };
  }
  async inventory(b, q) {
    const f = {
      branchId: b._id,
      status: {
        $in: q.status
          ? q.status.split(",")
          : ["RECEIVED", "AWAITING_SLOT", "SCHEDULED", "ASSIGNED", "AT_HUB_AFTER_ATTEMPT", "ON_HOLD", "RTO_PENDING"],
      },
    };
    if (q.zone) f.zone = q.zone;
    if (q.q) f.$or = [{ code: q.q.toUpperCase() }, { partnerTrackingId: q.q }];
    const page = await paginate(
      this.db.m.Parcel,
      f,
      { page: Number(q.page ?? 1), pageSize: Number(q.pageSize ?? 25), sort: q.sort ?? "-receivedAt" },
      ["receivedAt", "code", "zone", "status"],
      "-otp",
    );
    const byZone = await this.db.m.Parcel.aggregate([
      {
        $match: {
          branchId: b._id,
          status: {
            $in: [
              "RECEIVED",
              "AWAITING_SLOT",
              "SCHEDULED",
              "ASSIGNED",
              "AT_HUB_AFTER_ATTEMPT",
              "ON_HOLD",
              "RTO_PENDING",
            ],
          },
        },
      },
      { $group: { _id: "$zone", n: { $sum: 1 }, units: { $sum: "$units" } } },
    ]);
    const byStatus = await this.db.m.Parcel.aggregate([
      {
        $match: {
          branchId: b._id,
          status: {
            $in: [
              "RECEIVED",
              "AWAITING_SLOT",
              "SCHEDULED",
              "ASSIGNED",
              "AT_HUB_AFTER_ATTEMPT",
              "ON_HOLD",
              "RTO_PENDING",
            ],
          },
        },
      },
      { $group: { _id: "$status", n: { $sum: 1 } } },
    ]);
    const dwell = await this.db.m.Parcel.aggregate([
      {
        $match: {
          branchId: b._id,
          receivedAt: { $ne: null },
          status: { $in: ["RECEIVED", "AWAITING_SLOT", "SCHEDULED", "ASSIGNED"] },
        },
      },
      { $group: { _id: null, avg: { $avg: { $subtract: [new Date(), "$receivedAt"] } } } },
    ]);
    const wh = await this.db.m.Warehouse.findOne({ branchId: b._id }).lean();
    return {
      ...page,
      byZone,
      byStatus,
      dwellHours: dwell[0] ? dwell[0].avg / 3600_000 : 0,
      capacityUnits: wh?.capacityUnits ?? 0,
      usedUnits: byZone.reduce((s, z) => s + z.units, 0),
      zones: wh?.zones ?? [],
    };
  }
}
export class WarehouseController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [WarehouseService, DB, ScopeService];
  }
  static {
    this.classMeta = { tags: ["warehouse"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "warehouse/today",
        handler: "today",
        meta: { perm: ["parcel.receiveScan"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query", name: "branchId" }],
      },
      {
        method: "get",
        path: "warehouse/inventory",
        handler: "inventory",
        meta: { perm: ["parcel.receiveScan", "dashboard.branch"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "post",
        path: "manifests/:id/receive",
        handler: "receive",
        status: 200,
        meta: { perm: ["parcel.receiveScan"], idempotent: { required: false } },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.receiveBody },
        ],
      },
      {
        method: "post",
        path: "manifests/:id/unexpected",
        handler: "unexpected",
        status: 200,
        meta: { perm: ["parcel.receiveScan"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.unexpectedParcelBody },
        ],
      },
      {
        method: "post",
        path: "manifests/:id/close",
        handler: "close",
        status: 200,
        meta: { perm: ["parcel.receiveScan"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "get",
        path: "handover",
        handler: "agents",
        meta: { perm: ["handover.scan"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query", name: "date" }],
      },
      {
        method: "get",
        path: "handover/:agentId",
        handler: "list",
        meta: { perm: ["handover.scan"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "agentId" }, { kind: "query", name: "date" }],
      },
      {
        method: "post",
        path: "handover/:agentId/scan",
        handler: "scan",
        status: 200,
        meta: { perm: ["handover.scan"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "agentId" },
          { kind: "zbody", schema: S.handoverScanBody },
        ],
      },
      {
        method: "post",
        path: "handover/:agentId/complete",
        handler: "complete",
        status: 200,
        meta: { perm: ["handover.scan"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "agentId" }],
      },
      {
        method: "post",
        path: "agent/handover/accept",
        handler: "accept",
        status: 200,
        meta: { perm: ["handover.accept"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.handoverAcceptBody }],
      },
      {
        method: "get",
        path: "agent/handover",
        handler: "agentList",
        meta: { perm: ["handover.accept"] },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "warehouse/returns-in/scan",
        handler: "returnsIn",
        status: 200,
        meta: { perm: ["return.receive"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.returnsInScanBody }],
      },
      {
        method: "get",
        path: "warehouse/partner-handover",
        handler: "due",
        meta: { perm: ["return.receive"] },
        args: [{ kind: "me" }, { kind: "grant" }],
      },
      {
        method: "post",
        path: "warehouse/partner-handover",
        handler: "partnerHandover",
        status: 200,
        meta: { perm: ["return.receive"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.partnerHandoverBody }, { kind: "res" }],
      },
      {
        method: "post",
        path: "cod/deposits",
        handler: "deposit",
        meta: { perm: ["cod.deposit"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.codDepositBody }],
      },
      {
        method: "get",
        path: "cod/reconciliation",
        handler: "reconciliation",
        meta: { perm: ["cod.reconcile", "cod.deposit"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
    ];
  }
  constructor(svc, db, scope) {
    this.svc = svc;
    this.db = db;
    this.scope = scope;
  }
  branch(p, g, id) {
    return branchFor(this.db, this.scope, p, g, id);
  }
  async manifestScoped(p, g, id) {
    const m = await this.db.m.Manifest.findOne(
      /^[a-f0-9]{24}$/i.test(id) ? { _id: id } : { code: id.toUpperCase() },
    ).lean();
    await this.scope.assertIn(p, g, "manifest", m, "Manifest");
    return m;
  }
  async today(p, g, branchId) {
    return this.svc.today(await this.branch(p, g, branchId));
  }
  async inventory(p, g, q) {
    return this.svc.inventory(await this.branch(p, g, q.branchId), q);
  }
  async receive(p, g, id, b) {
    const m = await this.manifestScoped(p, g, id);
    return this.svc.receive(p, String(m._id), b, g);
  }
  async unexpected(p, g, id, b) {
    const m = await this.manifestScoped(p, g, id);
    return this.svc.unexpected(p, String(m._id), b);
  }
  async close(p, g, id) {
    const m = await this.manifestScoped(p, g, id);
    return this.svc.close(p, String(m._id));
  }
  async agents(p, g, date) {
    return this.svc.handoverAgents(await this.branch(p, g), date ?? istDate());
  }
  async list(p, g, agentId, date) {
    return this.svc.handoverList(await this.branch(p, g), agentId, date ?? istDate());
  }
  async scan(p, g, agentId, b) {
    return this.svc.handoverScan(p, g, await this.branch(p, g), agentId, b.code, b.manual);
  }
  async complete(p, g, agentId) {
    const list = await this.svc.handoverList(await this.branch(p, g), agentId, istDate());
    const missing = list.items.filter((i) => !i.scanned).map((i) => i.code);
    return {
      readyForAgent: list.scanned,
      notScanned: missing,
      message: missing.length
        ? `${missing.length} parcels not scanned. They stay assigned.`
        : `Ask ${list.agent.name} to accept ${list.scanned} parcels.`,
    };
  }
  async accept(p, b) {
    return this.svc.accept(p, b.parcelIds, b.missing);
  }
  async agentList(p) {
    const pending = await this.db.m.CustodyEvent.find({
      kind: "HANDOVER_OUT",
      pendingConfirmation: true,
      "toHolder.id": p.employeeId,
    }).lean();
    const parcels = await this.db.m.Parcel.find({ _id: { $in: pending.map((x) => x.parcelId) } })
      .select("code class units window codAmountPaise fragile")
      .lean();
    return { items: parcels.map((x) => ({ ...x, id: String(x._id) })) };
  }
  returnsIn(p, g, b) {
    return this.svc.returnsIn(p, g, b);
  }
  async due(p, g) {
    const b = await this.branch(p, g);
    const [rto, rets] = await Promise.all([
      this.db.m.Parcel.find({ branchId: b._id, status: "RTO_PENDING" })
        .select("code partnerId partnerTrackingId updatedAt")
        .lean(),
      this.db.m.ReturnRequest.find({ branchId: b._id, status: "RECEIVED_AT_HUB" })
        .select("code partnerId partnerReturnId receivedAt condition")
        .lean(),
    ]);
    const partners = await this.db.m.Partner.find({}).select("code name").lean();
    return {
      partners: partners.map((x) => ({
        id: String(x._id),
        code: x.code,
        name: x.name,
        rto: rto.filter((r) => String(r.partnerId) === String(x._id)),
        returns: rets.filter((r) => String(r.partnerId) === String(x._id)),
      })),
    };
  }
  async partnerHandover(p, g, b, res) {
    const batch = await this.svc.partnerHandover(p, g, b);
    const pdf = await this.svc.handoverSheet(batch, p);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename=${batch.batchId}.pdf`);
    res.setHeader("X-Handover-Batch", batch.batchId);
    res.send(pdf);
  }
  async deposit(p, g, b) {
    return this.svc.deposit(p, await this.branch(p, g), b);
  }
  async reconciliation(p, g, q) {
    return this.svc.reconciliation(await this.branch(p, g, q.branchId), q.date ?? istDate());
  }
}
void IngestService;
