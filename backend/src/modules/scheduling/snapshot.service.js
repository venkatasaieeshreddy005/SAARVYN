import { WINDOWS, WINDOW_IDS, addDays, haversineMeters, istDate, zonesOfBranch } from "@saarvyn/shared";
import { DB } from "../../common/core.js";
/** Builds planning snapshots from MongoDB (08 §1). SIE never reads the database. */
export class SnapshotService {
  static {
    this.inject = [DB];
  }
  constructor(db) {
    this.db = db;
  }
  depot(b, warehouse) {
    const c = warehouse?.location?.coordinates ?? b.location?.coordinates ?? [78.444, 17.471];
    return { lat: c[1], lng: c[0] };
  }
  /** Agents with a shift on the date, minus approved leave and availability reports; final dispatch also needs check in. */
  async agents(branchId, date, opts = {}) {
    const shifts = await this.db.m.Shift.find({ branchId, date, status: "ROSTERED" }).lean();
    const ids = shifts.map((s) => s.agentId);
    const [emps, leave, avail, att, recent, history] = await Promise.all([
      this.db.m.Employee.find({ _id: { $in: ids }, status: "ACTIVE", role: "DELIVERY_AGENT" }).lean(),
      this.db.m.LeaveRequest.find({
        agentId: { $in: ids },
        status: "APPROVED",
        from: { $lte: date },
        to: { $gte: date },
      }).lean(),
      this.db.m.AvailabilityReport.find({
        agentId: { $in: ids },
        kind: { $in: ["ABSENCE", "VEHICLE_PROBLEM"] },
        from: { $lte: new Date(`${date}T23:59:59+05:30`) },
        $or: [{ to: null }, { to: { $gte: new Date(`${date}T00:00:00+05:30`) } }],
      }).lean(),
      this.db.m.Attendance.find({ agentId: { $in: ids }, date }).lean(),
      this.db.m.Attendance.aggregate([
        { $match: { agentId: { $in: ids }, date: { $gte: addDays(date, -30), $lt: date }, status: "ABSENT" } },
        { $group: { _id: "$agentId", absences: { $sum: 1 } } },
      ]),
      // For the no show model: yesterday's status and each agent's absence rate over the last 90 days.
      this.db.m.Attendance.aggregate([
        { $match: { agentId: { $in: ids }, date: { $gte: addDays(date, -90), $lt: date } } },
        {
          $group: {
            _id: "$agentId",
            days: { $sum: 1 },
            absent: { $sum: { $cond: [{ $eq: ["$status", "ABSENT"] }, 1, 0] } },
            yesterday: {
              $max: {
                $cond: [{ $and: [{ $eq: ["$date", addDays(date, -1)] }, { $eq: ["$status", "ABSENT"] }] }, 1, 0],
              },
            },
          },
        },
      ]),
    ]);
    const histMap = new Map(history.map((h) => [String(h._id), h]));
    const onLeave = new Set(leave.map((l) => String(l.agentId)));
    const unavailable = new Set(avail.map((a) => String(a.agentId)));
    const attMap = new Map(att.map((a) => [String(a.agentId), a]));
    const absMap = new Map(recent.map((r) => [String(r._id), r.absences]));
    const shiftMap = new Map(shifts.map((s) => [String(s.agentId), s]));
    const out = [];
    for (const e of emps) {
      const id = String(e._id);
      if (onLeave.has(id) || unavailable.has(id)) continue;
      const a = attMap.get(id);
      if (a && ["ABSENT", "LEAVE"].includes(a.status)) continue;
      // An agent who has ended today's shift (or whose shift was closed) takes no more parcels that day.
      if (a?.checkOutAt) continue;
      const s = shiftMap.get(id);
      if (s?.closedAt) continue;
      // BR-24 applies to morning shifts; evening agents count unless marked absent.
      if (opts.requireCheckIn && (s.start ?? "08:30") <= "09:00" && !(a && ["PRESENT", "LATE"].includes(a.status)))
        continue;
      const pos = await this.db.m.AgentLocation.findOne({
        agentId: e._id,
        at: { $gte: new Date(Date.now() - 30 * 60_000) },
      })
        .sort({ at: -1 })
        .lean();
      out.push({
        id,
        name: e.name,
        shift: [s.start, s.end],
        vehicle: e.vehicle?.type ?? "BIKE",
        // The manager's capacity for this agent on this day is used exactly as given.
        capacityUnits: s.capacityUnits ?? e.vehicle?.capacityUnits ?? 40,
        maxStops: s.maxStops ?? e.vehicle?.maxStops ?? 32,
        allowsLarge: e.vehicle?.allowsLarge ?? true,
        homeBase: e.homeBase ? { lat: e.homeBase.coordinates[1], lng: e.homeBase.coordinates[0] } : undefined,
        position: pos?.location ? { lat: pos.location.coordinates[1], lng: pos.location.coordinates[0] } : undefined,
        checkedIn: !!a && ["PRESENT", "LATE"].includes(a.status),
        recentAbsences: absMap.get(id) ?? 0,
        absentYesterday: histMap.get(id)?.yesterday === 1,
        absenceRate90: histMap.get(id)?.days ? histMap.get(id).absent / histMap.get(id).days : null,
        tenureDays: Math.round((Date.now() - (e.joinedOn?.getTime() ?? Date.now())) / 86400_000),
      });
    }
    return out;
  }
  /** Customer preference windows, first time flag and failure history for each parcel. */
  async parcelsFor(filter) {
    const parcels = await this.db.m.Parcel.find(filter).lean();
    const custs = await this.db.m.Customer.find({ _id: { $in: parcels.map((p) => p.customerId) } })
      .select("preferences stats gated")
      .lean();
    const cm = new Map(custs.map((c) => [String(c._id), c]));
    return parcels.map((p) => {
      const c = cm.get(String(p.customerId));
      const loc = p.deliveryLocation?.coordinates ?? [0, 0];
      return {
        doc: p,
        snap: {
          id: String(p._id),
          pin: p.pin,
          lat: loc[1],
          lng: loc[0],
          class: p.class ?? "S",
          units: p.units ?? 1,
          promisedBy: p.promisedBy,
          status: p.status,
          ...(p.window ? { window: p.window } : {}),
          prefWindows: (c?.preferences?.windows ?? []).filter((w) => WINDOW_IDS.includes(w)),
          ...(p.arrivalProb !== undefined && p.arrivalProb !== null ? { arrivalProb: p.arrivalProb } : {}),
          attempts: p.attemptCount ?? 0,
          codAmount: p.codAmountPaise ?? 0,
          fragile: !!p.fragile,
          customerId: String(p.customerId),
          firstTimeCustomer: (c?.stats?.deliveries ?? 0) === 0,
          ...(p.combineGroupId ? { combineGroupId: p.combineGroupId } : {}),
          kind: "DELIVERY",
          custDeliveries: c?.stats?.deliveries ?? 0,
          custFailures: c?.stats?.failures ?? 0,
          gated: !!c?.gated,
        },
      };
    });
  }
  /** Last 56 days of parcels per PIN (from stored records) for AI-01. */
  async history(branchId, date) {
    const from = addDays(date, -57);
    const rows = await this.db.m.DailyMetric.find({
      branchId,
      metric: { $regex: "^demand\\.pin\\." },
      date: { $gte: from, $lt: date },
    }).lean();
    if (rows.length) return rows.map((r) => ({ date: r.date, pin: r.metric.slice(11), parcels: r.value ?? 0 }));
    const agg = await this.db.m.Parcel.aggregate([
      {
        $match: {
          branchId: typeof branchId === "string" ? new (await import("mongoose")).Types.ObjectId(branchId) : branchId,
          deliveryDate: { $gte: from, $lt: date },
        },
      },
      { $group: { _id: { d: "$deliveryDate", pin: "$pin" }, n: { $sum: 1 } } },
    ]);
    return agg.map((a) => ({ date: a._id.d, pin: a._id.pin, parcels: a.n }));
  }
  async slotPlanSnapshot(b, date) {
    const warehouse = await this.db.m.Warehouse.findOne({ branchId: b._id, status: "ACTIVE" }).lean();
    const parcels = await this.parcelsFor({
      branchId: b._id,
      $or: [
        {
          status: { $in: ["RECEIVED", "AWAITING_SLOT"] },
          $or: [{ earliestDate: { $lte: date } }, { earliestDate: null }],
        },
        { status: "SCHEDULED", deliveryDate: date },
        { status: "MANIFESTED", expectedArrival: { $lte: new Date(`${date}T00:00:00+05:30`) } },
      ],
    });
    const agents = await this.agents(b._id, date);
    const resv = await this.db.m.SlotReservation.aggregate([
      { $match: { status: "ACTIVE", date } },
      { $lookup: { from: "delivery_slots", localField: "slotId", foreignField: "_id", as: "slot" } },
      { $unwind: "$slot" },
      { $match: { "slot.branchId": b._id } },
      { $group: { _id: { window: "$slot.window", zone: "$slot.zone" }, units: { $sum: "$units" } } },
    ]);
    const zones = b.zones?.length ? b.zones : zonesOfBranch({ ...b, pins: b.pinCodes });
    const reservedByZone = new Map(resv.map((r) => [`${r._id.window}:${r._id.zone}`, r.units]));
    const pins = await this.db.m.PinCode.find({ branchId: b._id, active: true }).lean();
    const history = await this.history(b._id, date);
    const settings = {
      windows: b.slotSettings?.windowsEnabled ?? WINDOW_IDS,
      bufferPct: b.slotSettings?.bufferPct ?? 10,
      capacityMultiplierMax: b.slotLimits?.capacityMultiplierMax ?? 1.5,
    };
    return {
      request: {
        branchCode: b.code,
        planDate: date,
        settings,
        parcels: parcels.map((p) => p.snap),
        // Absence history goes with each agent so the no show model (AI-05) can use it.
        agents,
        // The AI engine plans per PIN code; a zone's reserved units are given to its first PIN as the lower bound.
        reservations: resv.map((r) => ({
          window: r._id.window,
          pin: zones.find((z) => z.code === r._id.zone)?.pins[0] ?? r._id.zone,
          units: r.units,
        })),
        depot: this.depot(b, warehouse),
        history,
        pins: pins.map((p) => ({ pin: p.pin, lat: p.centroid.coordinates[1], lng: p.centroid.coordinates[0] })),
        warehouseCapacity: warehouse?.capacityUnits ?? 1200,
      },
      agents,
      warehouse,
      zones,
      reservedByZone,
    };
  }
}
/** Node side rule fallback (used when SIE is unreachable): same formula as 08 §4. */
export function nodeFallbackCapacity(req) {
  const toMin = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
  const demand = new Map();
  for (const p of req.pins) demand.set(p.pin, 0.5);
  for (const p of req.parcels) demand.set(p.pin, (demand.get(p.pin) ?? 0) + p.units);
  const total = [...demand.values()].reduce((a, b) => a + b, 0) || 1;
  const out = [];
  for (const w of req.settings.windows) {
    const ws = toMin(WINDOWS[w].start);
    const we = toMin(WINDOWS[w].end);
    let agents = 0;
    for (const a of req.agents)
      agents +=
        (Math.max(0, Math.min(toMin(a.shift[1]), we) - Math.max(toMin(a.shift[0]), ws)) / (we - ws)) *
        0.96 *
        (a.vehicle === "VAN" ? 1.6 : 1);
    const cap = agents * 7 * 1.5 * (1 - req.settings.bufferPct / 100);
    for (const [pin, d] of demand) {
      const reserved = req.reservations.filter((r) => r.window === w && r.pin === pin).reduce((s, r) => s + r.units, 0);
      out.push({ window: w, pin, units: Math.max(reserved, Math.round((cap * d) / total)) });
    }
  }
  return out;
}
/** 08 §3 guardrail 1 and 5: never below reserved, never above multiplier × fallback. */
export function validateSlotCapacity(capacity, reserved, fallback, multiplier) {
  const errors = [];
  for (const c of capacity) {
    const k = `${c.window}:${c.pin}`;
    if (c.units < (reserved.get(k) ?? 0)) errors.push(`${k} below reserved units`);
    const fb = fallback.get(k);
    if (fb !== undefined && c.units > Math.max(fb, 1) * multiplier + 1e-9 && c.units > (reserved.get(k) ?? 0))
      errors.push(`${k} above ${multiplier}× fallback`);
  }
  return errors;
}
export const distanceM = haversineMeters;
export const today = () => istDate();
