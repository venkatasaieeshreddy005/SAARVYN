import { dailyAccrual, deliveryRevenue, istDate, warehouseCostPerDay } from "@saarvyn/shared";
import { DB, SettingsService } from "../../common/core.js";
/** 01 §4: money is written as ledger entries when the underlying event happens. Dashboards only sum ledger entries. */
export class LedgerService {
  static {
    this.inject = [DB, SettingsService];
  }
  constructor(db, settings) {
    this.db = db;
    this.settings = settings;
  }
  async entry(e, session) {
    if (e.refId) {
      // Unique {kind, refId}: event driven entries are written once even if the event replays.
      await this.db.m.LedgerEntry.updateOne(
        { kind: e.kind, refId: e.refId },
        { $setOnInsert: { basis: "ACTUAL", ...e } },
        { upsert: true, session },
      );
      return;
    }
    await this.db.m.LedgerEntry.create([{ basis: "ACTUAL", ...e }], { session });
  }
  /** Delivery: revenue by class, fragile surcharge, COD fee, agent incentive (cost). */
  async onDelivered(p, agentId, at, session) {
    const pricing = (await this.settings.get()).pricing;
    const date = istDate(at);
    const base = { date, branchId: p.branchId, partnerId: p.partnerId, refType: "parcel", isDemo: !!p.isDemo };
    await this.entry(
      { ...base, kind: "REVENUE_DELIVERY", amountPaise: deliveryRevenue(pricing, p.class ?? "S"), refId: `${p._id}` },
      session,
    );
    if (p.fragile)
      await this.entry(
        { ...base, kind: "REVENUE_FRAGILE", amountPaise: pricing.fragileSurcharge, refId: `${p._id}` },
        session,
      );
    if ((p.codAmountPaise ?? 0) > 0)
      await this.entry({ ...base, kind: "REVENUE_COD_FEE", amountPaise: pricing.codFee, refId: `${p._id}` }, session);
    await this.entry(
      {
        ...base,
        agentId,
        kind: "COST_INCENTIVE",
        amountPaise: -pricing.agentIncentiveDelivery,
        refId: `delivery:${p._id}`,
      },
      session,
    );
  }
  async onLate(p, at, penaltyPaise, session) {
    const pricing = (await this.settings.get()).pricing;
    await this.entry(
      {
        date: istDate(at),
        branchId: p.branchId,
        partnerId: p.partnerId,
        kind: "SLA_PENALTY",
        amountPaise: -(penaltyPaise ?? pricing.slaPenalty),
        refType: "parcel",
        refId: `${p._id}`,
        isDemo: !!p.isDemo,
      },
      session,
    );
  }
  async onReturnPicked(r, agentId, at, session) {
    const pricing = (await this.settings.get()).pricing;
    const base = {
      date: istDate(at),
      branchId: r.branchId ?? undefined,
      partnerId: r.partnerId,
      refType: "return",
      isDemo: !!r.isDemo,
    };
    await this.entry(
      { ...base, kind: "REVENUE_RETURN", amountPaise: pricing.returnPickup, refId: `${r._id}` },
      session,
    );
    await this.entry(
      {
        ...base,
        agentId,
        kind: "COST_INCENTIVE",
        amountPaise: -pricing.agentIncentivePickup,
        refId: `pickup:${r._id}`,
      },
      session,
    );
  }
  async onRtoHandedOver(p, at, session) {
    const pricing = (await this.settings.get()).pricing;
    await this.entry(
      {
        date: istDate(at),
        branchId: p.branchId,
        partnerId: p.partnerId,
        kind: "REVENUE_RTO",
        amountPaise: pricing.rtoHandover,
        refType: "parcel",
        refId: `${p._id}`,
        isDemo: !!p.isDemo,
      },
      session,
    );
  }
  /** ledger.dailyAccruals: salaries (÷ 26 working days) and warehouse fixed cost; ESTIMATE until month close. */
  async dailyAccruals(date, isDemo = false) {
    const pricing = (await this.settings.get()).pricing;
    const branches = await this.db.m.Branch.find({ status: { $in: ["ACTIVE", "PAUSED"] } }).lean();
    let n = 0;
    for (const b of branches) {
      await this.entry({
        date,
        branchId: b._id,
        kind: "COST_WAREHOUSE",
        amountPaise: -(b.fixedCostPerDayPaise ?? warehouseCostPerDay(pricing, b.code)),
        basis: "ESTIMATE",
        refType: "accrual",
        refId: `wh:${b._id}:${date}`,
        isDemo,
      });
      const staff = await this.db.m.Employee.find({
        branchId: b._id,
        status: "ACTIVE",
        role: { $in: ["DELIVERY_AGENT", "WAREHOUSE_OPERATOR"] },
      }).lean();
      for (const e of staff) {
        const agent = e.role === "DELIVERY_AGENT";
        const monthly =
          e.salaryMonthlyPaise || (agent ? pricing.agentBaseSalaryMonthly : pricing.operatorSalaryMonthly);
        await this.entry({
          date,
          branchId: b._id,
          agentId: agent ? e._id : undefined,
          kind: agent ? "COST_SALARY_AGENT" : "COST_SALARY_WO",
          amountPaise: -dailyAccrual(monthly, pricing.workingDaysPerMonth),
          basis: "ESTIMATE",
          refType: "accrual",
          refId: `sal:${e._id}:${date}`,
          isDemo,
        });
        n++;
      }
    }
    return n;
  }
  /** Month close: accruals of a past month become ACTUAL. */
  async closeMonth(month) {
    const r = await this.db.m.LedgerEntry.updateMany(
      { date: { $regex: `^${month}` }, basis: "ESTIMATE", refType: "accrual" },
      { $set: { basis: "ACTUAL" } },
    );
    return r.modifiedCount;
  }
}
export const todayIst = () => istDate();
