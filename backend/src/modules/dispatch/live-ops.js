/**
 * Live operations for a branch (one screen for the manager): every agent with their zone, position, progress and
 * next stop; every parcel of the day with who has it and what happened; totals; and route lines for the map.
 */
import * as S from "@saarvyn/shared";
import { istDate, pinInfo, zoneOfPin, zonesOfBranch } from "@saarvyn/shared";
import { z } from "zod";
import { DB, ScopeService } from "../../common/core.js";
import { AppError, forbidden } from "../../common/errors.js";
import { mustFind } from "../../common/util.js";

const liveQuery = z.object({
  branchId: z.string().optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export class LiveOpsController {
  static prefix = "";
  static inject = [DB, ScopeService];
  static classMeta = { tags: ["dispatch"] };
  static routes = [
    {
      method: "get",
      path: "live-ops",
      handler: "live",
      meta: { perm: ["map.live"] },
      args: [{ kind: "me" }, { kind: "grant" }, { kind: "zquery", schema: liveQuery }],
    },
  ];
  constructor(db, scope) {
    this.db = db;
    this.scope = scope;
  }

  async branch(p, g, idOrCode) {
    const own = this.scope.branchOf(p);
    if (g !== "ALL" || p.actingBranchId) {
      if (!own) throw forbidden();
      return mustFind(this.db.m.Branch, own, "Branch");
    }
    if (!idOrCode)
      throw new AppError("VALIDATION_FAILED", "Choose a branch.", { fieldErrors: { branchId: ["Required"] } });
    return mustFind(this.db.m.Branch, idOrCode, "Branch");
  }

  async live(p, g, q) {
    const b = await this.branch(p, g, q.branchId);
    const date = q.date ?? istDate();
    const zones = zonesOfBranch(b);
    const zoneName = new Map(zones.map((z) => [z.code, z]));
    const [parcels, assignments, routes, plan, shifts] = await Promise.all([
      this.db.m.Parcel.find({ branchId: b._id, deliveryDate: date })
        .select("code status window pin attempts codAmountPaise deliveredAt partnerId units class")
        .lean(),
      this.db.m.Assignment.find({ branchId: b._id, date, status: { $in: ["ACTIVE", "COMPLETED"] } })
        .select("parcelId agentId")
        .lean(),
      this.db.m.Route.find({ branchId: b._id, date }).lean(),
      this.db.m.SlotPlan.findOne({ branchId: b._id, date, status: { $ne: "DISCARDED" } })
        .sort({ createdAt: -1 })
        .select("territories")
        .lean(),
      this.db.m.Shift.find({ branchId: b._id, date, status: "ROSTERED" }).select("agentId start end").lean(),
    ]);
    const agentIds = [...new Set([...shifts.map((s) => String(s.agentId)), ...routes.map((r) => String(r.agentId))])];
    const [emps, partners, attendance] = await Promise.all([
      this.db.m.Employee.find({ _id: { $in: agentIds } })
        .select("name code vehicle phone")
        .lean(),
      this.db.m.Partner.find({}).select("code name").lean(),
      this.db.m.Attendance.find({ branchId: b._id, date }).select("agentId status checkInAt").lean(),
    ]);
    // Latest position of each agent today (one query per agent keeps it simple and uses the agentId index).
    const since = new Date(`${date}T00:00:00+05:30`);
    const positions = new Map();
    await Promise.all(
      emps.map(async (e) => {
        const l = await this.db.m.AgentLocation.findOne({ agentId: e._id, at: { $gte: since } })
          .sort({ at: -1 })
          .lean();
        if (l?.location)
          positions.set(String(e._id), { lat: l.location.coordinates[1], lng: l.location.coordinates[0], at: l.at });
      }),
    );
    const empById = new Map(emps.map((e) => [String(e._id), e]));
    const partnerById = new Map(partners.map((x) => [String(x._id), x]));
    const agentOf = new Map(assignments.map((a) => [String(a.parcelId), String(a.agentId)]));
    const attOf = new Map(attendance.map((a) => [String(a.agentId), a]));
    const territoryOf = new Map((plan?.territories ?? []).map((t) => [String(t.agentId), t.zones]));
    const parcelById = new Map(parcels.map((x) => [String(x._id), x]));

    const agents = agentIds.map((id) => {
      const e = empById.get(id);
      const mine = routes.filter((r) => String(r.agentId) === id);
      const stops = mine.flatMap((r) => r.stops).sort((x, y) => x.seq - y.seq);
      const done = stops.filter((s) => s.status === "DONE").length;
      const failed = stops.filter((s) => s.status === "FAILED").length;
      const next = stops.find((s) => !["DONE", "FAILED", "SKIPPED"].includes(s.status));
      const nextPin = next ? parcelById.get(String(next.parcelIds?.[0]))?.pin : null;
      const terr = territoryOf.get(id) ?? [
        ...new Set(stops.map((s) => zoneOfPin(zones, parcelById.get(String(s.parcelIds?.[0]))?.pin)).filter(Boolean)),
      ];
      const shift = shifts.find((s) => String(s.agentId) === id);
      return {
        id,
        name: e?.name ?? "Agent",
        code: e?.code,
        vehicle: e?.vehicle?.type ?? "BIKE",
        shift: shift ? `${shift.start} to ${shift.end}` : null,
        attendance: attOf.get(id)?.status ?? "NOT_CHECKED_IN",
        zones: terr.map((c) => ({ code: c, name: zoneName.get(c)?.name ?? c, color: zoneName.get(c)?.color })),
        color: zoneName.get(terr[0])?.color ?? "#0F766E",
        position: positions.get(id) ?? null,
        progress: { total: stops.length, done, failed, remaining: stops.length - done - failed },
        nextStop: next
          ? { seq: next.seq, window: next.window, eta: next.etaEnd, locality: pinInfo(nextPin)?.locality ?? nextPin }
          : null,
        distanceKm: Math.round(mine.reduce((t, r) => t + (r.distanceKm ?? 0), 0) * 10) / 10,
        depot: mine[0]?.geometry?.coordinates?.[0]
          ? { lng: mine[0].geometry.coordinates[0][0], lat: mine[0].geometry.coordinates[0][1] }
          : null,
        route: stops.map((s) => ({
          seq: s.seq,
          status: s.status,
          zone: zoneOfPin(zones, parcelById.get(String(s.parcelIds?.[0]))?.pin),
          lat: s.location?.coordinates[1],
          lng: s.location?.coordinates[0],
          window: s.window,
        })),
      };
    });

    const rows = parcels.map((x) => {
      const aid = agentOf.get(String(x._id));
      const zc = zoneOfPin(zones, x.pin);
      return {
        id: String(x._id),
        code: x.code,
        status: x.status,
        statusLabel: S.PARCEL_STATUS_LABEL[x.status] ?? x.status,
        window: x.window,
        windowLabel: x.window ? S.WINDOWS[x.window].label : null,
        zone: zc,
        zoneName: zoneName.get(zc)?.name ?? zc,
        locality: pinInfo(x.pin)?.locality ?? x.pin,
        pin: x.pin,
        agentId: aid ?? null,
        agentName: aid ? (empById.get(aid)?.name ?? null) : null,
        partner: partnerById.get(String(x.partnerId))?.name ?? null,
        attempts: x.attempts ?? 0,
        cod: (x.codAmountPaise ?? 0) > 0,
        deliveredAt: x.deliveredAt ?? null,
      };
    });
    const count = (pred) => rows.filter(pred).length;
    return {
      branch: { id: String(b._id), code: b.code, city: b.city },
      date,
      zones: zones.map((z) => ({
        code: z.code,
        name: z.name,
        color: z.color,
        localities: z.pins.map((pin) => pinInfo(pin)?.locality ?? pin),
      })),
      summary: {
        total: rows.length,
        delivered: count((r) => r.status === "DELIVERED"),
        outForDelivery: count((r) => r.status === "OUT_FOR_DELIVERY"),
        failed: count((r) => ["ATTEMPT_FAILED", "AT_HUB_AFTER_ATTEMPT"].includes(r.status)),
        waiting: count((r) => ["SCHEDULED", "ASSIGNED"].includes(r.status)),
        unassigned: count((r) => !r.agentId && !["DELIVERED", "CANCELLED", "RTO_HANDED_OVER"].includes(r.status)),
        agentsOnShift: agents.length,
        agentsOnRoad: agents.filter((a) => a.progress.remaining > 0 && ["PRESENT", "LATE"].includes(a.attendance))
          .length,
      },
      agents: agents.sort((x, y) => x.name.localeCompare(y.name)),
      parcels: rows.sort((x, y) => (x.window ?? "").localeCompare(y.window ?? "") || x.code.localeCompare(y.code)),
    };
  }
}
