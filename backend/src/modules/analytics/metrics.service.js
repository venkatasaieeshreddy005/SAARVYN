import * as S from "@saarvyn/shared";
import { addDays, istDate, istToUtc } from "@saarvyn/shared";
import { Types } from "mongoose";
import { DB } from "../../common/core.js";
const REVENUE = ["REVENUE_DELIVERY", "REVENUE_FRAGILE", "REVENUE_COD_FEE", "REVENUE_RETURN", "REVENUE_RTO"];
const COST = ["COST_SALARY_AGENT", "COST_SALARY_WO", "COST_INCENTIVE", "COST_WAREHOUSE"];
const oid = (x) => (x ? (typeof x === "string" ? new Types.ObjectId(x) : x) : undefined);
/** 01 §6: every metric is derived from stored records. Money only from ledger entries. */
export class MetricsService {
  static {
    this.inject = [DB];
  }
  constructor(db) {
    this.db = db;
  }
  pf(s) {
    const f = {};
    if (s.branchId) f.branchId = oid(s.branchId);
    if (s.partnerId) f.partnerId = oid(s.partnerId);
    return f;
  }
  /** Delivery KPIs for parcels closed in [from, to] (IST dates inclusive). */
  async delivery(s, from, to) {
    const start = istToUtc(from, "00:00");
    const end = istToUtc(addDays(to, 1), "00:00");
    const pf = this.pf(s);
    let agentParcels = null;
    if (s.agentId)
      agentParcels = await this.db.m.DeliveryAttempt.distinct("parcelIds", {
        agentId: oid(s.agentId),
        finishedAt: { $gte: start, $lt: end },
      });
    const pmatch = { ...pf, ...(agentParcels ? { _id: { $in: agentParcels } } : {}) };
    const [delivered, closedRto, attemptsAgg] = await Promise.all([
      this.db.m.Parcel.aggregate([
        { $match: { ...pmatch, status: "DELIVERED", deliveredAt: { $gte: start, $lt: end } } },
        {
          $group: {
            _id: null,
            n: { $sum: 1 },
            onTime: { $sum: { $cond: [{ $eq: ["$onTime", true] }, 1, 0] } },
            withWindow: { $sum: { $cond: [{ $ifNull: ["$window", false] }, 1, 0] } },
          },
        },
      ]),
      this.db.m.Parcel.countDocuments({ ...pmatch, status: "RTO_HANDED_OVER", closedAt: { $gte: start, $lt: end } }),
      this.db.m.DeliveryAttempt.aggregate([
        {
          $match: {
            kind: "DELIVERY",
            finishedAt: { $gte: start, $lt: end },
            ...(s.branchId ? { branchId: oid(s.branchId) } : {}),
            ...(s.agentId ? { agentId: oid(s.agentId) } : {}),
            ...(s.partnerId
              ? {
                  parcelIds: {
                    $in: await this.db.m.Parcel.distinct("_id", {
                      partnerId: oid(s.partnerId),
                      updatedAt: { $gte: new Date(start.getTime() - 30 * 86400_000) },
                    }),
                  },
                }
              : {}),
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            failed: { $sum: { $cond: [{ $eq: ["$outcome", "FAILED"] }, 1, 0] } },
            firstOk: {
              $sum: { $cond: [{ $and: [{ $eq: ["$attemptNo", 1] }, { $eq: ["$outcome", "DELIVERED"] }] }, 1, 0] },
            },
            firstAll: { $sum: { $cond: [{ $eq: ["$attemptNo", 1] }, 1, 0] } },
          },
        },
      ]),
    ]);
    const d = delivered[0] ?? { n: 0, onTime: 0, withWindow: 0 };
    const a = attemptsAgg[0] ?? { total: 0, failed: 0, firstOk: 0, firstAll: 0 };
    return {
      delivered: d.n,
      onTimeRate: d.withWindow ? d.onTime / d.withWindow : null,
      firstAttemptSuccess: a.firstAll ? a.firstOk / a.firstAll : null,
      failedAttemptRate: a.total ? a.failed / a.total : null,
      attempts: a.total,
      failedAttempts: a.failed,
      rtoHandedOver: closedRto,
      rtoRate: d.n + closedRto ? closedRto / (d.n + closedRto) : null,
    };
  }
  /** Revenue, cost, margin from ledger entries only, with ACTUAL / ESTIMATE split. */
  async money(s, from, to) {
    const f = { date: { $gte: from, $lte: to }, ...this.pf(s) };
    if (s.agentId) f.agentId = oid(s.agentId);
    const rows = await this.db.m.LedgerEntry.aggregate([
      { $match: f },
      { $group: { _id: { kind: "$kind", basis: "$basis" }, t: { $sum: "$amountPaise" } } },
    ]);
    const sum = (kinds, basis) =>
      rows.filter((r) => kinds.includes(r._id.kind) && (!basis || r._id.basis === basis)).reduce((x, r) => x + r.t, 0);
    const revenue = sum(REVENUE);
    const penalties = sum(["SLA_PENALTY"]);
    const cost = sum(COST) + penalties + sum(["ADJUSTMENT"]);
    return {
      revenuePaise: revenue,
      costPaise: -cost,
      penaltiesPaise: -penalties,
      marginPaise: revenue + cost,
      estimatePaise: rows.filter((r) => r._id.basis === "ESTIMATE").reduce((x, r) => x + Math.abs(r.t), 0),
      basis: rows.some((r) => r._id.basis === "ESTIMATE") ? "ESTIMATE" : "ACTUAL",
      byKind: Object.fromEntries(S.LEDGER_KINDS.map((k) => [k, sum([k])])),
    };
  }
  async slotUtilisation(branchId, date) {
    const plan = await this.db.m.SlotPlan.findOne({
      branchId: oid(branchId),
      date,
      status: { $in: ["OPEN", "CLOSED", "HELD"] },
    })
      .sort({ createdAt: -1 })
      .lean();
    if (!plan) return { date, windows: [], overall: null };
    const slots = await this.db.m.DeliverySlot.find({ planId: plan._id }).lean();
    const windows = S.WINDOW_IDS.map((w) => {
      const ws = slots.filter((x) => x.window === w);
      const cap = ws.reduce((t, x) => t + (x.capacityUnits ?? 0), 0);
      const res = ws.reduce((t, x) => t + (x.reservedUnits ?? 0), 0);
      return { window: w, capacityUnits: cap, reservedUnits: res, utilisation: cap ? res / cap : null };
    });
    const cap = windows.reduce((t, w) => t + w.capacityUnits, 0);
    return { date, windows, overall: cap ? windows.reduce((t, w) => t + w.reservedUnits, 0) / cap : null };
  }
  /** Busy minutes (route duration) ÷ shift minutes, per agent and overall. */
  async agentUtilisation(branchId, from, to) {
    const f = { date: { $gte: from, $lte: to } };
    if (branchId) f.branchId = oid(branchId);
    const [routes, shifts] = await Promise.all([
      this.db.m.Route.find(f).select("agentId durationMin date").lean(),
      this.db.m.Shift.find({ ...f, status: "ROSTERED" })
        .select("agentId start end date")
        .lean(),
    ]);
    const busy = new Map();
    for (const r of routes) busy.set(String(r.agentId), (busy.get(String(r.agentId)) ?? 0) + (r.durationMin ?? 0));
    const avail = new Map();
    const toMin = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
    for (const s of shifts)
      avail.set(String(s.agentId), (avail.get(String(s.agentId)) ?? 0) + (toMin(s.end) - toMin(s.start)));
    const per = [...avail.entries()].map(([id, m]) => ({
      agentId: id,
      utilisation: m ? Math.min(1.5, (busy.get(id) ?? 0) / m) : 0,
    }));
    const totalAvail = [...avail.values()].reduce((a, b) => a + b, 0);
    const totalBusy = per.reduce((t, x) => t + (busy.get(x.agentId) ?? 0), 0);
    return { overall: totalAvail ? totalBusy / totalAvail : null, perAgent: per };
  }
  async dwellHours(branchId, from, to) {
    const agg = await this.db.m.ParcelEvent.aggregate([
      {
        $match: {
          to: "OUT_FOR_DELIVERY",
          at: { $gte: istToUtc(from, "00:00"), $lt: istToUtc(addDays(to, 1), "00:00") },
        },
      },
      { $lookup: { from: "parcels", localField: "parcelId", foreignField: "_id", as: "p" } },
      { $unwind: "$p" },
      { $match: { "p.branchId": oid(branchId), "p.receivedAt": { $ne: null } } },
      { $group: { _id: null, h: { $avg: { $divide: [{ $subtract: ["$at", "$p.receivedAt"] }, 3600000] } } } },
    ]);
    return agg[0]?.h ?? null;
  }
  async statusCounts(s, date) {
    const rows = await this.db.m.Parcel.aggregate([
      {
        $match: {
          ...this.pf(s),
          $or: [{ deliveryDate: date }, { status: { $in: ["RECEIVED", "AWAITING_SLOT", "MANIFESTED"] } }],
        },
      },
      { $group: { _id: "$status", n: { $sum: 1 } } },
    ]);
    return Object.fromEntries(rows.map((r) => [r._id, r.n]));
  }
  /** Full KPI block used by dashboards and checked against recomputation in tests. */
  async kpis(s, from, to) {
    const [d, m] = await Promise.all([this.delivery(s, from, to), this.money(s, from, to)]);
    return {
      ...d,
      ...m,
      costPerDeliveryPaise: d.delivered ? Math.round(m.costPaise / d.delivered) : null,
      revenuePerDeliveryPaise: d.delivered ? Math.round(m.revenuePaise / d.delivered) : null,
    };
  }
  /** metrics.rollup (00:30): daily aggregates into daily_metrics; also demand per PIN for AI-01 history. */
  async rollup(date) {
    const branches = await this.db.m.Branch.find({ status: { $in: ["ACTIVE", "PAUSED"] } })
      .select("_id")
      .lean();
    const partners = await this.db.m.Partner.find({}).select("_id").lean();
    const agents = await this.db.m.Employee.find({ role: "DELIVERY_AGENT" }).select("_id branchId").lean();
    const ops = [];
    const push = (metric, value, ids, basis = "ACTUAL") => {
      if (value === null || Number.isNaN(value)) return;
      ops.push({
        date,
        branchId: ids.b ?? null,
        partnerId: ids.p ?? null,
        agentId: ids.a ?? null,
        metric,
        value,
        basis,
      });
    };
    for (const b of [...branches.map((x) => x._id), undefined]) {
      const k = await this.kpis({ branchId: b }, date, date);
      for (const key of [
        "delivered",
        "onTimeRate",
        "firstAttemptSuccess",
        "failedAttemptRate",
        "attempts",
        "rtoRate",
        "revenuePaise",
        "costPaise",
        "marginPaise",
        "costPerDeliveryPaise",
      ])
        push(key, k[key], { b }, key.endsWith("Paise") ? k.basis : "ACTUAL");
      if (b) {
        const u = await this.agentUtilisation(b, date, date);
        push("agentUtilisation", u.overall, { b });
        const su = await this.slotUtilisation(b, date);
        push("slotUtilisation", su.overall, { b });
        const demand = await this.db.m.Parcel.aggregate([
          { $match: { branchId: b, deliveryDate: date } },
          { $group: { _id: "$pin", n: { $sum: 1 } } },
        ]);
        for (const x of demand) push(`demand.pin.${x._id}`, x.n, { b });
      }
    }
    for (const p of partners) {
      const k = await this.kpis({ partnerId: p._id }, date, date);
      for (const key of ["delivered", "onTimeRate", "firstAttemptSuccess", "failedAttemptRate", "revenuePaise"])
        push(key, k[key], { p: p._id });
    }
    for (const a of agents) {
      const k = await this.delivery({ agentId: a._id }, date, date);
      push("delivered", k.delivered, { a: a._id, b: a.branchId ?? undefined });
      push("onTimeRate", k.onTimeRate, { a: a._id, b: a.branchId ?? undefined });
    }
    for (const o of ops) {
      await this.db.m.DailyMetric.updateOne(
        { date: o.date, branchId: o.branchId, partnerId: o.partnerId, agentId: o.agentId, metric: o.metric },
        { $set: { value: o.value, basis: o.basis } },
        { upsert: true },
      );
    }
    return ops.length;
  }
  async series(metric, s, from, to) {
    const f = {
      metric,
      date: { $gte: from, $lte: to },
      branchId: s.branchId ? oid(s.branchId) : null,
      partnerId: s.partnerId ? oid(s.partnerId) : null,
      agentId: s.agentId ? oid(s.agentId) : null,
    };
    if (s.agentId) delete f.branchId;
    const rows = await this.db.m.DailyMetric.find(f).sort({ date: 1 }).lean();
    return rows.map((r) => ({ date: r.date, value: r.value, basis: r.basis }));
  }
  today() {
    return istDate();
  }
}
