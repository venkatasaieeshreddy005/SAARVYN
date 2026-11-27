import * as S from "@saarvyn/shared";
import {
  FEW_LEFT_RATIO,
  MAX_RESCHEDULES,
  WINDOWS,
  WINDOW_IDS,
  addDays,
  formatDay,
  istDate,
  istTime,
  windowClosedForBooking,
  zoneOfPin,
  zonesOfBranch,
} from "@saarvyn/shared";
import { Types } from "mongoose";
import { AuditService, DB, OutboxService, SettingsService } from "../../common/core.js";
import { AppError } from "../../common/errors.js";
import { SYSTEM } from "../../common/principal.js";
import { logger } from "../../common/logger.js";
import { DecisionsService } from "../ai/decisions.service.js";
import { SieClient } from "../ai/sie.client.js";
import { EventBus } from "../events/bus.js";
import { NotificationsService, guestLink } from "../notifications/notifications.service.js";
import { IncidentsCore } from "../parcels/parcels.js";
import { ParcelStateService } from "../parcels/state.service.js";
import { RealtimeService } from "../realtime/realtime.js";
import { SnapshotService, nodeFallbackCapacity } from "./snapshot.service.js";
import { fallbackDemand } from "../ai/fallbacks.js";
import {
  assignTerritories,
  balanceTerritories,
  capCellsToAgents,
  ensureBranchZones,
  ensureRoster,
  splitCapacity,
  zoneAgentUnits,
} from "./zones.js";
/** Customer emails caused by an AI decision wait 15 minutes, so a manager can undo the decision first. */
const HOLD_MS = 15 * 60_000;
/** A new evening plan waits 1 hour for the manager to change and approve it, then it publishes by itself. */
export const PLAN_HOLD_MS = 60 * 60_000;
/** Work per zone: expected parcels, or the units customers already booked in that zone if that is more. */
function workByZone(demand, reservedByCell) {
  const booked = {};
  for (const [k, v] of reservedByCell ?? []) {
    const zone = k.split(":")[1];
    booked[zone] = (booked[zone] ?? 0) + (v ?? 0);
  }
  return Object.fromEntries(
    [...new Set([...Object.keys(demand), ...Object.keys(booked)])].map((z) => [
      z,
      Math.max(demand[z] ?? 0, booked[z] ?? 0),
    ]),
  );
}

export class SchedulingService {
  static {
    this.inject = [
      DB,
      SnapshotService,
      SieClient,
      DecisionsService,
      ParcelStateService,
      NotificationsService,
      AuditService,
      OutboxService,
      IncidentsCore,
      RealtimeService,
      EventBus,
      SettingsService,
    ];
  }
  constructor(db, snapshot, sie, decisions, state, notify, audit, outbox, incidents, rt, bus, settings) {
    this.db = db;
    this.snapshot = snapshot;
    this.sie = sie;
    this.decisions = decisions;
    this.state = state;
    this.notify = notify;
    this.audit = audit;
    this.outbox = outbox;
    this.incidents = incidents;
    this.rt = rt;
    this.bus = bus;
    this.settings = settings;
  }
  onModuleInit() {
    this.decisions.registerUndo("AI-07", (d, by, s) => this.undoPlan(d, by, s));
    this.decisions.registerUndo("AUTO_ASSIGN", (d, by, s) => this.undoAutoAssign(d, by, s));
    // Incremental offer: a parcel received while tomorrow's plan is open gets an invitation right away.
    this.bus.on("parcel.received", "incrementalOffer", async (e) => {
      await this.incrementalOffer(e.aggregate.id);
    });
  }
  /* ------------------------------------------------------------------ planning */
  async plansFor(branchId, date) {
    return this.db.m.SlotPlan.find({ branchId, date, status: { $ne: "DISCARDED" } })
      .sort({ createdAt: -1 })
      .lean();
  }
  async currentPlan(branchId, date) {
    return this.db.m.SlotPlan.findOne({ branchId, date, status: { $in: ["PROPOSED", "HELD", "OPEN", "CLOSED"] } })
      .sort({ createdAt: -1 })
      .lean();
  }
  /**
   * The evening plan for a date (18:00 for tomorrow, or on request up to 7 days ahead):
   *  1. roster: agents on shift (filled from last week when nobody is rostered yet),
   *  2. forecast per zone: AI-01 (or the same weekday average) and the manager's own numbers where typed,
   *  3. capacity per zone and window: the agents' capacity per window (AI-07 or the rule fallback) shared by demand,
   *  4. territories: which agents cover which zones,
   *  5. the plan waits 1 hour for the manager to change and approve it, then publishes (drafts for later days wait).
   */
  async runPlan(b, date, trigger, actor, forceFallback = false) {
    await ensureBranchZones(this.db, b);
    await ensureRoster(this.db, b, date);
    const snap = await this.snapshot.slotPlanSnapshot(b, date);
    const req = snap.request;
    const zones = snap.zones;
    const isDraft = date > addDays(istDate(), 1);
    const previous = await this.db.m.SlotPlan.findOne({ branchId: b._id, date, status: { $ne: "DISCARDED" } })
      .sort({ createdAt: -1 })
      .lean();
    // 1 and 2: forecast per zone, keeping the manager's numbers from an earlier version of this plan.
    const known = new Map();
    for (const p of req.parcels) known.set(p.pin, (known.get(p.pin) ?? 0) + 1);
    let forecast;
    try {
      if (forceFallback) throw new Error("fallback requested");
      const fe = await this.sie.call("/forecast/demand", {
        branchCode: b.code,
        history: req.history,
        pins: req.pins.map((p) => p.pin),
        dates: [date],
      });
      const byPin = {};
      for (const pin of req.pins.map((p) => p.pin))
        byPin[pin] = fe.decision.byPin?.[pin]?.[date] ?? { p10: 0, p50: 0, p90: 0 };
      forecast = { byPin, fallbackUsed: fe.fallbackUsed };
    } catch {
      forecast = {
        ...fallbackDemand(
          req.history,
          req.pins.map((p) => p.pin),
          date,
          known,
        ),
        fallbackUsed: true,
      };
    }
    // The warehouse's expected arrivals (parcels arriving the day before) are blended with the AI forecast:
    // 60% expected, 40% AI, limited to between half and double the AI's number.
    const expectedRow = await this.db.m.ExpectedArrival.aggregate([
      { $match: { branchId: b._id, date: addDays(date, -1) } },
      { $group: { _id: null, n: { $sum: "$expectedCount" } } },
    ]);
    const expectedArrivals = expectedRow[0]?.n ?? null;
    const aiTotal = Object.values(forecast.byPin).reduce((t, f) => t + (f?.p50 ?? 0), 0);
    if (expectedArrivals && aiTotal > 0) {
      const f = Math.min(2, Math.max(0.5, (0.4 * aiTotal + 0.6 * expectedArrivals) / aiTotal));
      for (const pin of Object.keys(forecast.byPin))
        for (const k of ["p10", "p50", "p90"]) forecast.byPin[pin][k] = (forecast.byPin[pin][k] ?? 0) * f;
    }
    const zoneRows = zones.map((z) => {
      const ai = { p10: 0, p50: 0, p90: 0 };
      let knownUnits = 0;
      for (const pin of z.pins) {
        const f = forecast.byPin[pin];
        if (f) for (const k of ["p10", "p50", "p90"]) ai[k] += f[k] ?? 0;
        knownUnits += known.get(pin) ?? 0;
      }
      for (const k of ["p10", "p50", "p90"])
        ai[k] = Math.round(Math.max(ai[k], k === "p50" ? knownUnits : 0) * 10) / 10;
      const prev = previous?.zones?.find((x) => x.zone === z.code);
      return { zone: z.code, name: z.name, aiForecast: ai, managerForecast: prev?.managerForecast ?? null };
    });
    const demand = Object.fromEntries(zoneRows.map((r) => [r.zone, r.managerForecast ?? r.aiForecast.p50]));
    // 3: agent capacity per window, from the AI engine or the rule fallback, then shared between zones.
    const nodeFb = nodeFallbackCapacity(req);
    let env;
    if (forceFallback)
      env = this.fallbackEnvelope(
        req,
        nodeFb,
        "Rule based plan: capacity from the agents on shift, shared by expected demand.",
      );
    else {
      try {
        env = await this.sie.call("/slots/plan", req);
      } catch (e) {
        logger.warn({ err: e.message }, "SIE unreachable, Node fallback plan");
        env = this.fallbackEnvelope(
          req,
          nodeFb,
          "The AI engine was unreachable, so capacity comes from the agents on shift with the rule based formula.",
        );
      }
    }
    const windowTotals = {};
    for (const w of req.settings.windows) windowTotals[w] = 0;
    for (const c of env.decision.capacity) if (windowTotals[c.window] !== undefined) windowTotals[c.window] += c.units;
    // Guardrail: AI capacity may not exceed the branch limit (default 1.5x) of the rule based capacity in any window.
    const mult = req.settings.capacityMultiplierMax ?? 1.5;
    const guard = [];
    for (const w of Object.keys(windowTotals)) {
      const fbTotal = nodeFb.filter((c) => c.window === w).reduce((x, c) => x + c.units, 0);
      if (!env.fallbackUsed && windowTotals[w] > Math.max(fbTotal, 1) * mult) {
        guard.push(`${w}: ${windowTotals[w]} units is above ${mult}x the rule capacity ${fbTotal}`);
        windowTotals[w] = fbTotal;
      }
    }
    if (guard.length)
      await this.incidents.open({
        type: "ANOMALY",
        severity: "MEDIUM",
        branchId: b._id,
        note: `AI slot capacity capped by guardrails: ${guard.join("; ")}`,
        by: actor,
        isDemo: !!b.isDemo,
      });
    // 4: territories, keeping the manager's choices when the same agents are still on shift. Otherwise agents with a
    // quiet zone also cover a busy neighbouring zone, so the work and the agents match.
    const onShift = new Set(req.agents.map((a) => a.id));
    const kept = (previous?.territories ?? []).filter((t) => onShift.has(String(t.agentId)));
    const keptByManager = !!previous?.territoriesSetByManager && kept.length === req.agents.length && kept.length > 0;
    // Work per zone for placing agents: the forecast, or what customers already booked if that is more.
    const work = workByZone(demand, snap.reservedByZone);
    const territories = keptByManager
      ? kept.map((t) => ({ agentId: String(t.agentId), zones: t.zones }))
      : balanceTerritories(zones, req.agents, assignTerritories(zones, req.agents, work, req.pins), work, req.pins);
    // Capacity per zone and window, never more in a zone than its agents can really deliver (stops per day).
    const cells = capCellsToAgents(
      splitCapacity(windowTotals, zones, demand, snap.reservedByZone),
      zoneAgentUnits(
        zones.map((z) => z.code),
        territories,
        req.agents,
        work,
      ),
      snap.reservedByZone,
    );
    const zonePlan = this.zoneSummary(zones, zoneRows, cells, territories, req.agents, work);
    const plannedUnits = Object.values(demand).reduce((x, y) => x + y, 0);
    const capacityUnits = cells.reduce((x, c) => x + c.units, 0);
    const warnings = [...(env.decision.warnings ?? [])];
    if (!req.agents.length)
      warnings.push({
        code: "NO_AGENTS",
        message: "No agents are on shift for this day. Add shifts in Shifts and leave.",
      });
    if (plannedUnits > capacityUnits + 0.5)
      warnings.push({
        code: "OVER_DEMAND",
        message: `Expected demand of ${Math.round(plannedUnits)} units is above today's agent capacity of ${capacityUnits} units by ${Math.round(plannedUnits - capacityUnits)}.`,
      });
    for (const z of zonePlan)
      if (z.capacityUnits > z.agentCapacityUnits)
        warnings.push({
          code: "ZONE_OVER_AGENTS",
          zone: z.zone,
          message: `${z.name}: capacity ${z.capacityUnits} is above what its agents can deliver (${z.agentCapacityUnits}) by ${z.capacityUnits - z.agentCapacityUnits}.`,
        });
    // An open plan, or a draft or held plan that customers have already booked on (missed parcels can book drafts),
    // is updated in place so no booking is lost.
    let existingOpen = await this.db.m.SlotPlan.findOne({
      branchId: b._id,
      date,
      status: { $in: ["OPEN", "CLOSED"] },
    }).lean();
    if (!existingOpen) {
      const booked = await this.db.m.SlotPlan.findOne({ branchId: b._id, date, status: { $in: ["PROPOSED", "HELD"] } })
        .sort({ createdAt: -1 })
        .lean();
      if (booked && (await this.db.m.DeliverySlot.exists({ planId: booked._id, reservedUnits: { $gt: 0 } })))
        existingOpen = booked;
    }
    const publishAt =
      isDraft || ["OPEN", "CLOSED"].includes(existingOpen?.status) ? undefined : new Date(Date.now() + PLAN_HOLD_MS);
    const explanation = `${env.explanation} Forecast: ${Math.round(plannedUnits)} parcels across ${zones.length} zones${forecast.fallbackUsed ? " (same weekday average, AI forecast unavailable)" : " (AI-01)"}. ${territories.length} agents placed in zone territories.`;
    const decision = await this.decisions.record({
      capability: "AI-07",
      branchId: b._id,
      date,
      trigger,
      title: `${isDraft ? "Draft slot plan" : "Slot plan"} for ${formatDay(date)}`,
      request: req,
      envelope: { ...env, explanation },
      applied: !!existingOpen,
      undoUntil: publishAt ?? null,
      affected: [],
      isDemo: !!b.isDemo,
    });
    const summary = {
      forecastParcels: Math.round(zoneRows.reduce((x, r) => x + r.aiForecast.p50, 0)),
      managerForecastParcels: zoneRows.some((r) => r.managerForecast !== null) ? Math.round(plannedUnits) : null,
      receivedParcels: req.parcels.filter((p) => p.status !== "MANIFESTED").length,
      agentsRostered: req.agents.length,
      expectedAbsent: env.decision.expectedAbsent ?? 0,
      capacityUnits,
      utilisation: capacityUnits ? Math.round((plannedUnits / capacityUnits) * 1000) / 1000 : 0,
      agentMinutesAvailable: env.decision.agentMinutesAvailable,
      agentMinutesNeeded: env.decision.agentMinutesNeeded,
      expectedArrivals,
      aiOnlyForecastParcels: Math.round(aiTotal),
    };
    if (existingOpen) {
      // Re-run on an open plan updates capacities in place; reserved units are never reduced.
      await this.db.tx(async (s) => {
        for (const c of cells)
          await this.db.m.DeliverySlot.updateOne(
            { planId: existingOpen._id, window: c.window, zone: c.zone },
            [
              {
                $set: {
                  capacityUnits: { $max: [c.units, { $ifNull: ["$reservedUnits", 0] }] },
                  branchId: b._id,
                  date,
                  status: { $ifNull: ["$status", "OPEN"] },
                  reservedUnits: { $ifNull: ["$reservedUnits", 0] },
                  version: { $add: [{ $ifNull: ["$version", 0] }, 1] },
                },
              },
            ],
            { upsert: true, session: s },
          );
        await this.db.m.SlotPlan.updateOne(
          { _id: existingOpen._id },
          {
            $set: {
              decisionId: decision._id,
              summary,
              warnings,
              zones: zonePlan,
              territories,
              aiWindowTotals: windowTotals,
              // Zones the manager chose by hand stay theirs when the day is planned again with the same agents.
              territoriesSetByManager: keptByManager,
              // A booked draft that is now tomorrow's plan goes through the normal review hour.
              ...(existingOpen.status === "PROPOSED" && !isDraft ? { status: "HELD", publishAt } : {}),
            },
          },
          { session: s },
        );
      });
      await this.decisions.patch(decision._id, { affected: [{ kind: "slot_plan", id: String(existingOpen._id) }] });
      this.rt.emit(`branch:${b._id}`, "slot.updated", {
        type: "slot_plan",
        id: String(existingOpen._id),
        patch: { rerun: true },
      });
      return this.db.m.SlotPlan.findById(existingOpen._id).lean();
    }
    const plan = await this.db.tx(async (s) => {
      await this.db.m.SlotPlan.updateMany(
        { branchId: b._id, date, status: { $in: ["PROPOSED", "HELD"] } },
        { $set: { status: "DISCARDED" } },
        { session: s },
      );
      const [plan] = await this.db.m.SlotPlan.create(
        [
          {
            branchId: b._id,
            date,
            status: isDraft ? "PROPOSED" : "HELD",
            decisionId: decision._id,
            source: env.fallbackUsed && env.modelVersions?.["AI-07"] !== "cpsat-v1" ? "FALLBACK" : "AI",
            publishAt,
            summary,
            warnings,
            zones: zonePlan,
            territories,
            territoriesSetByManager: keptByManager,
            aiWindowTotals: windowTotals,
            isDemo: !!b.isDemo,
          },
        ],
        { session: s },
      );
      await this.db.m.DeliverySlot.insertMany(
        cells.map((c) => ({
          branchId: b._id,
          planId: plan._id,
          date,
          window: c.window,
          zone: c.zone,
          capacityUnits: c.units,
          reservedUnits: 0,
          status: "OPEN",
          isDemo: !!b.isDemo,
        })),
        { session: s },
      );
      await this.outbox.emit(
        {
          type: isDraft ? "slot_plan.proposed" : "slot_plan.held",
          aggregate: { kind: "slot_plan", id: String(plan._id) },
          branchId: b._id,
          actor,
          data: { date, decision: decision.code },
        },
        s,
      );
      return plan;
    });
    await this.decisions.patch(decision._id, {
      affected: [{ kind: "slot_plan", id: String(plan._id) }],
      before: { planId: String(plan._id) },
    });
    await this.notify.notifyBranch(b._id, {
      kind: "AI",
      title: isDraft
        ? `Draft plan for ${formatDay(date)} is ready to review`
        : `Plan for ${formatDay(date)} is ready. Check it and approve by ${istTime(plan.publishAt)}, or it publishes then.`,
      link: `/branch/plan?date=${date}`,
    });
    this.rt.emit([`branch:${b._id}`, "company"], "ai.decision", {
      type: "ai.decision",
      id: String(decision._id),
      patch: { capability: "AI-07", title: decision.title },
    });
    return plan.toObject();
  }
  /** Per zone: forecast, agents, planned capacity and what those agents can deliver. */
  zoneSummary(zones, zoneRows, cells, territories, agents, work) {
    // An agent who covers several zones spends their day where the work is (see zoneAgentUnits).
    const demand =
      work ??
      Object.fromEntries(zoneRows.map((r) => [r.zone, Math.max(0, r.managerForecast ?? r.aiForecast?.p50 ?? 0)]));
    const can = zoneAgentUnits(
      zoneRows.map((r) => r.zone),
      territories,
      agents,
      demand,
    );
    return zoneRows.map((r) => ({
      ...r,
      agents: territories.filter((t) => t.zones.includes(r.zone)).length,
      capacityUnits: cells.filter((c) => c.zone === r.zone).reduce((s, c) => s + c.units, 0),
      agentCapacityUnits: Math.round(can[r.zone] ?? 0),
    }));
  }
  fallbackEnvelope(req, capacity, explanation) {
    const units = req.parcels.reduce((s, p) => s + p.units, 0);
    const cap = capacity.reduce((s, c) => s + c.units, 0);
    return {
      decision: {
        capacity,
        forecastParcels: req.parcels.length,
        agentMinutesAvailable: req.agents.length * 570,
        agentMinutesNeeded: units * 10,
        utilisation: cap ? units / cap : 0,
        warnings: [],
        combineGroups: [],
      },
      modelVersions: { "AI-07": "fallback" },
      fallbackUsed: true,
      explanation,
      latencyMs: 0,
    };
  }
  /** Undo of a held plan: discard it and hold the rule based fallback plan instead (04 §3.3). */
  async undoPlan(d, by, s) {
    const planId = d.before?.planId;
    const plan = planId ? await this.db.m.SlotPlan.findById(planId).session(s) : null;
    if (!plan || !["HELD", "PROPOSED"].includes(plan.status))
      throw new AppError("CONFLICT", "The plan was already published. Edit capacities instead.");
    if (await this.db.m.DeliverySlot.exists({ planId: plan._id, reservedUnits: { $gt: 0 } }).session(s))
      throw new AppError("CONFLICT", "Customers have already booked on this plan. Edit capacities instead.");
    await this.db.m.SlotPlan.updateOne({ _id: plan._id }, { $set: { status: "DISCARDED" } }, { session: s });
    await this.db.m.DeliverySlot.deleteMany({ planId: plan._id }, { session: s });
    await this.outbox.emit(
      {
        type: "slot_plan.undone",
        aggregate: { kind: "slot_plan", id: String(plan._id) },
        branchId: plan.branchId,
        actor: by,
        data: { date: plan.date },
      },
      s,
    );
    const b = await this.db.m.Branch.findById(plan.branchId).lean();
    // The fallback plan is generated after the undo transaction commits.
    setImmediate(
      () =>
        void this.runPlan(b, plan.date, "USER", by, true).catch((e) =>
          logger.error({ err: e }, "fallback plan failed"),
        ),
    );
    return { restored: 1, note: "A rule based fallback plan is being held instead." };
  }
  async approve(by, planId) {
    const plan = await this.db.m.SlotPlan.findById(planId).lean();
    if (!plan) throw new AppError("NOT_FOUND", "Plan not found.");
    if (!["HELD", "PROPOSED"].includes(plan.status))
      throw new AppError("CONFLICT", "Only a held or proposed plan can be approved.");
    await this.db.m.SlotPlan.updateOne({ _id: plan._id }, { $set: { approvedBy: by.userId, approvedAt: new Date() } });
    if (plan.date > addDays(istDate(), 1)) {
      await this.audit.log(by, {
        action: "slotPlan.approve",
        object: { kind: "slot_plan", id: String(plan._id) },
        branchId: plan.branchId,
        after: { date: plan.date, draft: true },
      });
      return {
        published: false,
        approved: true,
        note: "Draft approved. Customers can choose windows for this day from the evening before.",
      };
    }
    await this.audit.log(by, {
      action: "slotPlan.approve",
      object: { kind: "slot_plan", id: String(plan._id) },
      branchId: plan.branchId,
      after: { date: plan.date },
    });
    return this.publish(plan._id, by);
  }
  /** slots.publish: plan OPEN, AWAITING_SLOT parcels invited (batches of 500, each its own transaction, plan flag last). */
  async publish(planId, actor = SYSTEM) {
    const plan = await this.db.m.SlotPlan.findOneAndUpdate(
      { _id: planId, status: { $in: ["HELD", "PROPOSED"] } },
      { $set: { status: "OPEN", publishedAt: new Date() } },
      { new: true },
    ).lean();
    if (!plan) return { published: false, invited: 0 };
    await this.db.m.AiDecision.updateOne(
      { _id: plan.decisionId },
      { $set: { applied: true, appliedAt: new Date(), undoUntil: new Date() } },
    );
    const invited = (await this.inviteForPlan(plan, actor)) + (await this.sendPendingOffers(plan));
    await this.outbox.emit({
      type: "slot_plan.published",
      aggregate: { kind: "slot_plan", id: String(plan._id) },
      branchId: plan.branchId,
      actor,
      data: { date: plan.date, invited },
    });
    await this.notify.notifyBranch(plan.branchId, {
      kind: "AI",
      title: `Slot plan for ${formatDay(plan.date)} is open. ${invited} customers invited.`,
      link: "/branch/plan",
    });
    return { published: true, invited };
  }
  async inviteForPlan(plan, actor) {
    const filter = {
      branchId: plan.branchId,
      status: "RECEIVED",
      $or: [{ earliestDate: { $lte: plan.date } }, { earliestDate: null }],
    };
    let invited = 0;
    for (;;) {
      const batch = await this.db.m.Parcel.find(filter).limit(500).lean();
      if (!batch.length) break;
      await this.db.tx(async (s) => {
        for (const p of batch) {
          await this.state.transition(
            {
              parcelId: p._id,
              to: "AWAITING_SLOT",
              actor,
              decisionId: plan.decisionId ?? undefined,
              expectFrom: "RECEIVED",
            },
            s,
          );
          await this.sendInvite(p, s, plan.decisionId ?? undefined, true);
          invited++;
        }
      });
      if (batch.length < 500) break;
    }
    // Return pickup invitations too.
    const returns = await this.db.m.ReturnRequest.find({ branchId: plan.branchId, status: "REQUESTED" }).lean();
    for (const r of returns) {
      await this.state.transitionReturn({ returnId: r._id, to: "AWAITING_SLOT", actor });
      const c = await this.db.m.Customer.findById(r.customerId).lean();
      const partner = await this.db.m.Partner.findById(r.partnerId).select("name").lean();
      if (c)
        await this.notify.email(
          c.email,
          "return_pickup_invite",
          {
            partnerName: partner?.name,
            returnCode: r.code,
            link: `${guestLink(r.originalParcelId, c._id, c.tokenVersion ?? 0)}?return=${r._id}`,
          },
          { sendAfter: new Date(Date.now() + HOLD_MS), decisionId: plan.decisionId ?? undefined, isDemo: !!r.isDemo },
        );
    }
    return invited;
  }
  async sendInvite(p, session, decisionId, held = false) {
    const c = await this.db.m.Customer.findById(p.customerId)
      .session(session ?? null)
      .lean();
    if (!c || c.status === "DELETED") return;
    const [partner, branch] = await Promise.all([
      this.db.m.Partner.findById(p.partnerId).select("name").lean(),
      this.db.m.Branch.findById(p.branchId).select("city").lean(),
    ]);
    await this.notify.email(
      c.email,
      "slot_invite",
      {
        firstName: c.name?.split(" ")[0],
        partnerName: partner?.name,
        parcelCode: p.code,
        city: branch?.city,
        earliestDate: p.earliestDate,
        link: guestLink(p._id, c._id, c.tokenVersion ?? 0),
      },
      {
        session,
        decisionId,
        parcelId: p._id,
        sendAfter: held ? new Date(Date.now() + HOLD_MS) : new Date(),
        isDemo: !!p.isDemo,
      },
    );
  }
  /** True when the customer would see at least one window they can book right now. */
  async hasBookableDay(parcel) {
    const o = await this.slotOptions(parcel);
    return o.days.some((d) => d.windows.some((w) => w.state !== "FULL"));
  }
  /**
   * Sends a "choose a new window" email only if the customer can book something now. Otherwise the email waits on the
   * parcel (invitePending) and goes out when the next plan publishes, so nobody gets a link with no days to choose.
   * Returns true when sent now. `parcel` must already carry its new earliestDate (and missed, if any).
   */
  async offerOrDefer(parcel, template, data, opts = {}) {
    if (parcel.missed?.reason)
      await this.ensureChoiceDays(parcel).catch((e) =>
        logger.warn({ err: e.message }, "draft plan for a missed parcel failed"),
      );
    if (await this.hasBookableDay(parcel)) {
      const c = await this.db.m.Customer.findById(parcel.customerId)
        .session(opts.session ?? null)
        .lean();
      if (c && c.status !== "DELETED")
        await this.notify.email(
          c.email,
          template,
          { ...data, link: guestLink(parcel._id, c._id, c.tokenVersion ?? 0) },
          { session: opts.session, parcelId: parcel._id, isDemo: !!parcel.isDemo },
        );
      return true;
    }
    await this.db.m.Parcel.updateOne(
      { _id: parcel._id },
      { $set: { invitePending: { template, data, at: new Date() } } },
      { session: opts.session },
    );
    return false;
  }
  /**
   * A missed parcel's customer chooses from the next days (3 after a miss). Days after tomorrow that have no plan yet
   * get an AI draft plan now, so there is always something to choose; tomorrow's plan is made at 18:00 as usual.
   */
  async ensureChoiceDays(parcel) {
    const tomorrow = addDays(istDate(), 1);
    const start = [parcel.earliestDate ?? tomorrow, tomorrow].sort().reverse()[0];
    const b = await this.db.m.Branch.findById(parcel.branchId).lean();
    for (let i = 0; i < 3; i++) {
      const d = addDays(start, i);
      if (d <= tomorrow) continue;
      if (await this.db.m.SlotPlan.exists({ branchId: b._id, date: d, status: { $ne: "DISCARDED" } })) continue;
      await this.runPlan(b, d, "EVENT", SYSTEM);
    }
  }
  /** After a plan publishes: emails that were waiting for a bookable day go out now. */
  async sendPendingOffers(plan) {
    const waiting = await this.db.m.Parcel.find({
      branchId: plan.branchId,
      status: "AWAITING_SLOT",
      invitePending: { $exists: true },
      $or: [{ earliestDate: { $lte: plan.date } }, { earliestDate: null }],
    }).lean();
    let sent = 0;
    for (const p of waiting) {
      const { template, data } = p.invitePending;
      if (!(await this.hasBookableDay(p))) continue;
      await this.db.m.Parcel.updateOne({ _id: p._id }, { $unset: { invitePending: 1 } });
      await this.offerOrDefer(p, template, data ?? {});
      sent++;
    }
    return sent;
  }
  async incrementalOffer(parcelId) {
    const p = await this.db.m.Parcel.findById(parcelId).lean();
    if (!p || p.status !== "RECEIVED" || !p.earliestDate) return;
    if (S.istMinutes() >= 22 * 60) return;
    const plan = await this.db.m.SlotPlan.findOne({
      branchId: p.branchId,
      date: p.earliestDate,
      status: "OPEN",
    }).lean();
    if (!plan) return;
    await this.db.tx(async (s) => {
      await this.state.transition(
        { parcelId: p._id, to: "AWAITING_SLOT", actor: SYSTEM, expectFrom: "RECEIVED", data: { incremental: true } },
        s,
      );
      await this.sendInvite(p, s);
    });
  }
  /** Publishes HELD plans whose hold expired (every minute). */
  /** Every minute: plans whose approval hour ended are published (also drafts that have become tomorrow's plan). */
  async publishDue() {
    const due = await this.db.m.SlotPlan.find({ status: "HELD", publishAt: { $lte: new Date() } }).lean();
    let n = 0;
    for (const p of due) if ((await this.publish(p._id)).published) n++;
    return n;
  }
  /* ------------------------------------------------------------------ slots & reservations */
  /**
   * Manager edit of one zone and window: capacity can go up as far as the manager decides (a warning says when it is
   * above what the zone's agents can deliver), never below what customers already booked. Blocking closes the window.
   */
  async patchSlot(by, slotId, body) {
    const slot = await this.db.m.DeliverySlot.findById(slotId).lean();
    if (!slot) throw new AppError("NOT_FOUND", "Slot not found.");
    const set = {};
    if (body.capacityUnits !== undefined) {
      if (body.capacityUnits < (slot.reservedUnits ?? 0))
        throw new AppError(
          "VALIDATION_FAILED",
          `Capacity cannot go below the ${slot.reservedUnits} units already booked.`,
        );
      set.capacityUnits = body.capacityUnits;
    }
    if (body.status) set.status = body.status;
    const updated = await this.db.m.DeliverySlot.findOneAndUpdate(
      { _id: slot._id, version: slot.version },
      { $set: set, $inc: { version: 1 } },
      { new: true },
    ).lean();
    if (!updated) throw new AppError("CONFLICT", "The slot changed. Refresh and try again.");
    const warning = await this.refreshPlanTotals(slot.planId, by);
    await this.audit.log(by, {
      action: body.status ? "slot.block" : "slot.capacity.adjust",
      object: { kind: "slot", id: String(slot._id), code: `${slot.date} ${slot.window} ${slot.zone}` },
      branchId: slot.branchId,
      before: { capacityUnits: slot.capacityUnits, status: slot.status },
      after: set,
      reason: body.reason,
    });
    this.rt.emit(`branch:${slot.branchId}`, "slot.updated", { type: "slot", id: String(slot._id), patch: set });
    return { ...updated, warning: warning?.find((w) => w.zone === slot.zone)?.message ?? null };
  }
  /** Recomputes zone capacity totals and warnings after an edit; returns the zone warnings. */
  async refreshPlanTotals(planId, by) {
    const plan = await this.db.m.SlotPlan.findById(planId).lean();
    if (!plan) return [];
    const slots = await this.db.m.DeliverySlot.find({ planId }).lean();
    const zones = (plan.zones ?? []).map((z) => ({
      ...z,
      capacityUnits: slots
        .filter((x) => x.zone === z.zone && x.status !== "BLOCKED")
        .reduce((t, x) => t + (x.capacityUnits ?? 0), 0),
    }));
    const zoneWarnings = zones
      .filter((z) => z.capacityUnits > (z.agentCapacityUnits ?? Infinity))
      .map((z) => ({
        code: "ZONE_OVER_AGENTS",
        zone: z.zone,
        message: `${z.name}: capacity ${z.capacityUnits} is above what its agents can deliver (${z.agentCapacityUnits}) by ${z.capacityUnits - z.agentCapacityUnits}.`,
      }));
    const warnings = [...(plan.warnings ?? []).filter((w) => w.code !== "ZONE_OVER_AGENTS"), ...zoneWarnings];
    const capacityUnits = zones.reduce((t, z) => t + z.capacityUnits, 0);
    await this.db.m.SlotPlan.updateOne(
      { _id: planId },
      {
        $set: {
          zones,
          warnings,
          "summary.capacityUnits": capacityUnits,
          lastEditedBy: by?.userId,
          lastEditedAt: new Date(),
        },
      },
    );
    return zoneWarnings;
  }
  /** Manager forecast for a zone (null goes back to the AI number); capacity is shared again by the new demand. */
  async setZoneForecast(by, planId, zone, managerForecast) {
    const plan = await this.db.m.SlotPlan.findById(planId).lean();
    if (!plan || !["HELD", "PROPOSED", "OPEN"].includes(plan.status))
      throw new AppError("CONFLICT", "This plan can no longer be edited.");
    if (!(plan.zones ?? []).some((z) => z.zone === zone))
      throw new AppError("NOT_FOUND", "Zone not found in this plan.");
    const zones = plan.zones.map((z) => (z.zone === zone ? { ...z, managerForecast } : z));
    const demand = Object.fromEntries(zones.map((z) => [z.zone, z.managerForecast ?? z.aiForecast?.p50 ?? 0]));
    // Agents follow the work: unless the manager chose agent zones by hand, the zones are planned again for the new
    // numbers, so a busier zone gets more agents instead of only a warning.
    const b = await this.db.m.Branch.findById(plan.branchId).lean();
    const agents = await this.snapshot.agents(b._id, plan.date);
    const bz = zonesOfBranch(b);
    const slots = await this.db.m.DeliverySlot.find({ planId }).lean();
    const work = workByZone(demand, new Map(slots.map((x) => [`${x.window}:${x.zone}`, x.reservedUnits ?? 0])));
    const territories = plan.territoriesSetByManager
      ? (plan.territories ?? []).map((t) => ({ agentId: String(t.agentId), zones: t.zones }))
      : balanceTerritories(bz, agents, assignTerritories(bz, agents, work), work);
    // Share the AI's capacity per window again (as planned, before any zone limit), then keep each zone within what
    // its agents can deliver.
    const windowTotals = { ...(plan.aiWindowTotals ?? {}) };
    if (!Object.keys(windowTotals).length)
      for (const x of slots) windowTotals[x.window] = (windowTotals[x.window] ?? 0) + (x.capacityUnits ?? 0);
    const reserved = new Map(slots.map((x) => [`${x.window}:${x.zone}`, x.reservedUnits ?? 0]));
    const cells = capCellsToAgents(
      splitCapacity(
        windowTotals,
        zones.map((z) => ({ code: z.zone })),
        demand,
        reserved,
      ),
      zoneAgentUnits(
        zones.map((z) => z.zone),
        territories,
        agents,
        work,
      ),
      reserved,
    );
    await this.db.tx(async (s) => {
      for (const c of cells)
        await this.db.m.DeliverySlot.updateOne(
          { planId, window: c.window, zone: c.zone },
          { $set: { capacityUnits: c.units }, $inc: { version: 1 } },
          { session: s },
        );
      const planned = Object.values(demand).reduce((x, y) => x + y, 0);
      const summary = this.zoneSummary(
        zonesOfBranch(b),
        zones.map(({ zone: z, name, aiForecast, managerForecast: mf }) => ({
          zone: z,
          name,
          aiForecast,
          managerForecast: mf,
        })),
        cells,
        territories,
        agents,
        work,
      );
      await this.db.m.SlotPlan.updateOne(
        { _id: planId },
        {
          $set: {
            zones: summary,
            territories: territories.map((t) => ({ agentId: new Types.ObjectId(String(t.agentId)), zones: t.zones })),
            "summary.managerForecastParcels": zones.some((z) => z.managerForecast !== null)
              ? Math.round(planned)
              : null,
          },
        },
        { session: s },
      );
    });
    await this.refreshPlanTotals(planId, by);
    await this.audit.log(by, {
      action: "slotPlan.forecast",
      object: { kind: "slot_plan", id: String(planId), code: zone },
      branchId: plan.branchId,
      after: { managerForecast },
    });
    this.rt.emit(`branch:${plan.branchId}`, "slot.updated", { type: "slot_plan", id: String(planId), patch: { zone } });
    return this.db.m.SlotPlan.findById(planId).lean();
  }
  /** Manager choice of which agents cover which zones that day. Every agent on shift needs at least one zone. */
  async setTerritories(by, planId, territories) {
    const plan = await this.db.m.SlotPlan.findById(planId).lean();
    if (!plan || !["HELD", "PROPOSED", "OPEN"].includes(plan.status))
      throw new AppError("CONFLICT", "This plan can no longer be edited.");
    const b = await this.db.m.Branch.findById(plan.branchId).lean();
    const codes = new Set(zonesOfBranch(b).map((z) => z.code));
    const agents = await this.snapshot.agents(b._id, plan.date);
    const onShift = new Set(agents.map((a) => a.id));
    for (const t of territories) {
      if (!onShift.has(String(t.agentId)))
        throw new AppError("VALIDATION_FAILED", "Every agent must be on shift that day.");
      if (!t.zones.length || t.zones.some((z) => !codes.has(z)))
        throw new AppError("VALIDATION_FAILED", "Choose at least one zone of this branch for each agent.");
    }
    const zoneRows = (plan.zones ?? []).map(({ zone, name, aiForecast, managerForecast }) => ({
      zone,
      name,
      aiForecast,
      managerForecast,
    }));
    const slots = await this.db.m.DeliverySlot.find({ planId }).lean();
    const cells = slots.map((x) => ({ window: x.window, zone: x.zone, units: x.capacityUnits ?? 0 }));
    const work = workByZone(
      Object.fromEntries(zoneRows.map((r) => [r.zone, r.managerForecast ?? r.aiForecast?.p50 ?? 0])),
      new Map(slots.map((x) => [`${x.window}:${x.zone}`, x.reservedUnits ?? 0])),
    );
    const zones = this.zoneSummary(zonesOfBranch(b), zoneRows, cells, territories, agents, work);
    await this.db.m.SlotPlan.updateOne(
      { _id: planId },
      {
        $set: {
          territories,
          zones,
          territoriesSetByManager: true,
          lastEditedBy: by.userId,
          lastEditedAt: new Date(),
        },
      },
    );
    await this.refreshPlanTotals(planId, by);
    await this.audit.log(by, {
      action: "slotPlan.territories",
      object: { kind: "slot_plan", id: String(planId) },
      branchId: plan.branchId,
      after: { territories },
    });
    this.rt.emit(`branch:${plan.branchId}`, "slot.updated", {
      type: "slot_plan",
      id: String(planId),
      patch: { territories: true },
    });
    return this.db.m.SlotPlan.findById(planId).lean();
  }
  async zoneOf(parcel) {
    const b = await this.db.m.Branch.findById(parcel.branchId).select("code zones pinCodes").lean();
    return zoneOfPin(zonesOfBranch(b), parcel.pin);
  }
  /** Days and windows a parcel may book (BR-03, BR-07, BR-22); "Available" or "Few left", never counts. */
  async slotOptions(parcel, forReschedule = false) {
    const partner = await this.db.m.Partner.findById(parcel.partnerId).select("sla").lean();
    const grace = partner?.sla?.graceDays ?? 2;
    const tomorrow = addDays(istDate(), 1);
    const earliest = [parcel.earliestDate ?? tomorrow, tomorrow].sort().reverse()[0];
    // Customers choose from 2 days; after a missed delivery they get 1 extra day (3 misses return it to the seller).
    const missed = (parcel.attemptCount ?? 0) > 0 || !!parcel.lastFailureReason || !!parcel.missed?.reason;
    const maxDays = missed ? 3 : 2;
    const sla = addDays(parcel.promisedBy ?? addDays(earliest, 2), grace);
    const latest = [sla, addDays(earliest, maxDays - 1)].sort().reverse()[0];
    const units = await this.unitsFor(parcel);
    const branch = await this.db.m.Branch.findById(parcel.branchId).lean();
    const cust = await this.db.m.Customer.findById(parcel.customerId).select("preferences").lean();
    const prefs = cust?.preferences?.windows ?? [];
    const days = [];
    for (let d = earliest; d <= latest && days.length < maxDays; d = addDays(d, 1)) {
      if ((cust?.preferences?.avoidDays ?? []).includes(S.weekday(d))) continue;
      // Missed parcels may also book a day whose plan is still a draft or in review, so the customer always has the
      // next days to choose from.
      let plan = await this.db.m.SlotPlan.findOne({
        branchId: parcel.branchId,
        date: d,
        status: { $in: parcel.missed?.reason ? ["OPEN", "CLOSED", "HELD", "PROPOSED"] : ["OPEN", "CLOSED"] },
      })
        .sort({ createdAt: -1 })
        .lean();
      if (!plan) continue;
      // Choosing for tomorrow closes at 22:15, except for missed parcels: the manager assigns those by hand, so a
      // customer told late in the evening can still book tomorrow.
      if (plan.status === "CLOSED" && !forReschedule && !parcel.missed?.reason) continue;
      const slots = await this.db.m.DeliverySlot.find({
        planId: plan._id,
        zone: zoneOfPin(zonesOfBranch(branch), parcel.pin),
      }).lean();
      const windows = [];
      for (const w of branch?.slotSettings?.windowsEnabled ?? WINDOW_IDS) {
        const s = slots.find((x) => x.window === w);
        if (!s) continue;
        const free = (s.capacityUnits ?? 0) - (s.reservedUnits ?? 0);
        const closed = windowClosedForBooking(new Date(), d, w) || s.status !== "OPEN";
        const state =
          closed || free < units
            ? "FULL"
            : free - units <= (s.capacityUnits ?? 0) * FEW_LEFT_RATIO
              ? "FEW_LEFT"
              : "AVAILABLE";
        windows.push({
          window: w,
          label: WINDOWS[w].label,
          state,
          ...(state !== "FULL" ? { slotId: String(s._id) } : {}),
          recommended: false,
        });
      }
      const open = windows.filter((w) => w.state !== "FULL");
      const rec = open.find((w) => prefs.includes(w.window)) ?? open.find((w) => w.window === "W3") ?? open[0];
      if (rec) rec.recommended = true;
      days.push({ date: d, label: formatDay(d), windows });
    }
    return {
      parcel: parcel.code,
      units,
      earliestDate: earliest,
      latestDate: latest,
      days,
      rescheduleCount: parcel.rescheduleCount ?? 0,
      maxReschedules: MAX_RESCHEDULES,
    };
  }
  async unitsFor(parcel) {
    if (!parcel.combineGroupId) return parcel.units ?? 1;
    const group = await this.db.m.Parcel.find({
      combineGroupId: parcel.combineGroupId,
      status: { $in: ["AWAITING_SLOT", "SCHEDULED", "RECEIVED"] },
    })
      .select("units")
      .lean();
    return group.reduce((s, p) => s + (p.units ?? 1), 0) || (parcel.units ?? 1);
  }
  async alternatives(parcel) {
    const opts = await this.slotOptions(parcel, true);
    return opts.days
      .flatMap((d) => d.windows.filter((w) => w.state !== "FULL").map((w) => ({ date: d.date, ...w })))
      .slice(0, 6);
  }
  /**
   * Atomic reservation (05 §Slot reservation): conditional $inc inside a transaction with the reservation insert and the
   * parcel transition. A failed condition returns SLOT_FULL with alternatives.
   */
  async reserve(actor, parcelIdOrDoc, input, source, opts = {}) {
    const parcel =
      typeof parcelIdOrDoc === "string" || parcelIdOrDoc instanceof Types.ObjectId
        ? await this.db.m.Parcel.findById(parcelIdOrDoc).lean()
        : parcelIdOrDoc;
    if (!parcel) throw new AppError("NOT_FOUND", "Parcel not found.");
    if (parcel.status === "SCHEDULED")
      return this.reschedule(actor, parcel, input, source === "AUTO" ? "MANAGER" : source, opts);
    if (parcel.status !== "AWAITING_SLOT")
      throw new AppError(
        "CONFLICT",
        `Parcel ${parcel.code} cannot be scheduled while ${S.PARCEL_STATUS_LABEL[parcel.status].toLowerCase()}.`,
      );
    if ((source === "SUPPORT" || source === "MANAGER") && !input.reason)
      throw new AppError("VALIDATION_FAILED", "A reason is required when booking on behalf of the customer.", {
        fieldErrors: { reason: ["Required"] },
      });
    const partner = await this.db.m.Partner.findById(parcel.partnerId).select("sla").lean();
    const latest = addDays(parcel.promisedBy ?? input.date, partner?.sla?.graceDays ?? 2);
    const earliest = parcel.earliestDate ?? addDays(istDate(), 1);
    if (input.date < earliest || input.date > latest)
      throw new AppError("VALIDATION_FAILED", `Choose a date between ${formatDay(earliest)} and ${formatDay(latest)}.`);
    if (source !== "AUTO" && windowClosedForBooking(new Date(), input.date, input.window))
      throw new AppError("SLOT_FULL", "That window is closed for booking.", {
        alternatives: await this.alternatives(parcel),
      });
    const plan = await this.db.m.SlotPlan.findOne({
      branchId: parcel.branchId,
      date: input.date,
      status: {
        $in: parcel.missed?.reason
          ? ["OPEN", "CLOSED", "HELD", "PROPOSED"]
          : source === "AUTO"
            ? ["OPEN", "CLOSED"]
            : ["OPEN"],
      },
    })
      .sort({ createdAt: -1 })
      .lean();
    if (!plan)
      throw new AppError("SLOT_FULL", "No windows are open for that date yet.", {
        alternatives: await this.alternatives(parcel),
      });
    const units = await this.unitsFor(parcel);
    const group = parcel.combineGroupId
      ? await this.db.m.Parcel.find({ combineGroupId: parcel.combineGroupId, status: "AWAITING_SLOT" })
          .select("_id")
          .lean()
      : [{ _id: parcel._id }];
    try {
      const res = await this.db.tx(async (s) => {
        const slot = await this.db.m.DeliverySlot.findOneAndUpdate(
          {
            planId: plan._id,
            window: input.window,
            zone: await this.zoneOf(parcel),
            status: "OPEN",
            $expr: { $lte: [{ $add: ["$reservedUnits", units] }, "$capacityUnits"] },
          },
          { $inc: { reservedUnits: units, version: 1 } },
          { new: true, session: s },
        );
        if (!slot) throw new AppError("SLOT_FULL", "That window just filled up.");
        const [r] = await this.db.m.SlotReservation.create(
          [
            {
              slotId: slot._id,
              parcelId: parcel._id,
              parcelIds: group.map((g) => g._id),
              customerId: parcel.customerId,
              units,
              status: "ACTIVE",
              source,
              decisionId: opts.decisionId,
              date: input.date,
              window: input.window,
              isDemo: !!parcel.isDemo,
            },
          ],
          { session: s },
        );
        for (const g of group) {
          await this.state.transition(
            {
              parcelId: g._id,
              to: "SCHEDULED",
              actor,
              decisionId: opts.decisionId,
              reason: input.reason,
              set: { deliveryDate: input.date, window: input.window, reservationId: r._id, windowSource: source },
              data: { date: input.date, window: input.window, source },
              expectFrom: "AWAITING_SLOT",
            },
            s,
          );
        }
        if (opts.email !== false) {
          const c = await this.db.m.Customer.findById(parcel.customerId).session(s).lean();
          if (c && c.status !== "DELETED") {
            const link = guestLink(parcel._id, c._id, c.tokenVersion ?? 0);
            if (source === "AUTO")
              await this.notify.email(
                c.email,
                "slot_auto_assigned",
                {
                  parcelCode: parcel.code,
                  date: input.date,
                  window: input.window,
                  changeUntil: addDays(input.date, -1),
                  link,
                },
                {
                  session: s,
                  decisionId: opts.decisionId,
                  parcelId: parcel._id,
                  sendAfter: new Date(Date.now() + HOLD_MS),
                  isDemo: !!parcel.isDemo,
                },
              );
            else if (source === "CUSTOMER")
              await this.notify.email(
                c.email,
                "slot_confirmed",
                { parcelCode: parcel.code, date: input.date, window: input.window, link },
                { session: s, parcelId: parcel._id, isDemo: !!parcel.isDemo },
              );
            else
              await this.notify.email(
                c.email,
                "slot_changed_by_ops",
                { parcelCode: parcel.code, date: input.date, window: input.window, reason: input.reason, link },
                { session: s, parcelId: parcel._id, isDemo: !!parcel.isDemo },
              );
          }
        }
        return { reservation: r, slot };
      }, opts.session);
      this.rt.emit(`branch:${parcel.branchId}`, "slot.updated", {
        type: "slot",
        id: String(res.slot._id),
        patch: { reservedUnits: res.slot.reservedUnits },
      });
      this.rt.emit(`customer:${parcel.customerId}`, "parcel.updated", {
        type: "parcel",
        id: String(parcel._id),
        patch: { status: "SCHEDULED", deliveryDate: input.date, window: input.window },
      });
      return {
        reservationId: String(res.reservation._id),
        status: "SCHEDULED",
        date: input.date,
        window: input.window,
        message: `Your delivery is booked for ${formatDay(input.date)}, ${WINDOWS[input.window].label}.`,
      };
    } catch (e) {
      if (e instanceof AppError && e.code === "SLOT_FULL")
        throw new AppError("SLOT_FULL", "That window just filled up.", {
          alternatives: await this.alternatives(parcel),
        });
      throw e;
    }
  }
  /** BR-04: at most 2 customer reschedules, until 20:00 the day before; release and reserve in one transaction. */
  async reschedule(actor, parcel, input, source, opts = {}) {
    if (parcel.status !== "SCHEDULED") throw new AppError("CONFLICT", "Only a scheduled parcel can be rescheduled.");
    if (source === "CUSTOMER") {
      const closed = S.customerChangeClosed(parcel);
      if (closed) throw new AppError("CONFLICT", closed);
    }
    if (source !== "CUSTOMER" && !input.reason)
      throw new AppError("VALIDATION_FAILED", "A reason is required.", { fieldErrors: { reason: ["Required"] } });
    return this.db.tx(async (s) => {
      if (parcel.reservationId) {
        const old = await this.db.m.SlotReservation.findOneAndUpdate(
          { _id: parcel.reservationId, status: "ACTIVE" },
          { $set: { status: "RELEASED", releasedReason: "RESCHEDULE" } },
          { session: s, new: true },
        );
        if (old)
          await this.db.m.DeliverySlot.updateOne(
            { _id: old.slotId },
            { $inc: { reservedUnits: -(old.units ?? 0), version: 1 } },
            { session: s },
          );
        for (const pid of old?.parcelIds ?? [parcel._id]) {
          const pp = await this.db.m.Parcel.findById(pid).session(s).lean();
          if (pp?.status === "SCHEDULED")
            await this.state.transition(
              {
                parcelId: pid,
                to: "AWAITING_SLOT",
                actor,
                reason: input.reason ?? "Customer reschedule",
                inc: source === "CUSTOMER" ? { rescheduleCount: 1 } : undefined,
                unset: ["reservationId"],
              },
              s,
            );
        }
      }
      const fresh = await this.db.m.Parcel.findById(parcel._id).session(s).lean();
      return this.reserve(actor, fresh, input, source, { session: s });
    }, opts.session);
  }
  /** Combined delivery opt in (BR-16, D-04): only parcels already ready for the same date. */
  async combine(actor, parcel, withIds) {
    const others = await this.db.m.Parcel.find({
      $or: [
        { _id: { $in: withIds.filter((x) => /^[a-f0-9]{24}$/i.test(x)) } },
        { code: { $in: withIds.map((x) => x.toUpperCase()) } },
      ],
    }).lean();
    if (!others.length) throw new AppError("NOT_FOUND", "Parcels not found.");
    const all = [parcel, ...others.filter((o) => String(o._id) !== String(parcel._id))];
    if (all.some((p) => String(p.customerId) !== String(parcel.customerId)))
      throw new AppError("FORBIDDEN", "You can only combine your own parcels.");
    if (all.some((p) => p.status !== "AWAITING_SLOT"))
      throw new AppError("CONFLICT", "Only parcels still waiting for a window can be combined.");
    if (new Set(all.map((p) => p.earliestDate)).size > 1)
      throw new AppError("CONFLICT", "Parcels are ready on different dates; combining would delay one of them.");
    const groupId = `CMB-${String(parcel._id).slice(-6).toUpperCase()}-${(parcel.earliestDate ?? "").replace(/-/g, "")}`;
    await this.db.m.Parcel.updateMany(
      { _id: { $in: all.map((p) => p._id) } },
      { $set: { combineGroupId: groupId, combineOptIn: true } },
    );
    for (const p of all)
      await this.state.note(p._id, "parcel.combined", actor, { groupId, parcels: all.map((x) => x.code) });
    return {
      combineGroupId: groupId,
      parcels: all.map((p) => p.code),
      units: all.reduce((s, p) => s + (p.units ?? 1), 0),
    };
  }
  /* ------------------------------------------------------------------ 22:00 auto assign & 22:15 close */
  async autoAssign(b, date, actor = SYSTEM) {
    const plan = await this.db.m.SlotPlan.findOne({
      branchId: b._id,
      date,
      status: { $in: ["OPEN", "CLOSED"] },
    }).lean();
    if (!plan) return { assigned: 0, decision: null };
    const parcels = await this.snapshot.parcelsFor({
      branchId: b._id,
      status: "AWAITING_SLOT",
      $or: [{ earliestDate: { $lte: date } }, { earliestDate: null }],
    });
    if (!parcels.length) return { assigned: 0, decision: null };
    const slots = await this.db.m.DeliverySlot.find({ planId: plan._id, status: "OPEN" }).lean();
    const zones = zonesOfBranch(b);
    const req = {
      date,
      slots: slots.map((s) => ({
        window: s.window,
        slotKey: s.zone,
        capacityUnits: s.capacityUnits,
        reservedUnits: s.reservedUnits,
      })),
      parcels: parcels.map((p) => ({ ...p.snap, slotKey: zoneOfPin(zones, p.snap.pin), chosen: false })),
    };
    let env;
    try {
      env = await this.sie.call("/slots/auto-assign", req);
    } catch {
      const free = new Map(
        slots.map((s) => [`${s.window}:${s.zone}`, (s.capacityUnits ?? 0) - (s.reservedUnits ?? 0)]),
      );
      env = {
        decision: {
          assignments: parcels.map((p) => {
            const order = [...p.snap.prefWindows, "W3", "W2", "W4", "W1"];
            const z = zoneOfPin(zones, p.snap.pin);
            const w = order.find((x) => (free.get(`${x}:${z}`) ?? 0) >= p.snap.units) ?? null;
            if (w) free.set(`${w}:${z}`, (free.get(`${w}:${z}`) ?? 0) - p.snap.units);
            return { parcelId: p.snap.id, window: w };
          }),
        },
        modelVersions: { "AI-04": "fallback" },
        fallbackUsed: true,
        explanation: "Windows picked by preference, then afternoon first, because the AI engine was unreachable.",
        latencyMs: 0,
      };
    }
    const decision = await this.decisions.record({
      capability: "AI-04",
      branchId: b._id,
      date,
      trigger: "SCHEDULE",
      title: `22:00 window assignment for ${formatDay(date)}`,
      request: req,
      envelope: env,
      applied: true,
      undoUntil: new Date(Date.now() + HOLD_MS),
      undoKind: "AUTO_ASSIGN",
      isDemo: !!b.isDemo,
    });
    let assigned = 0;
    const affected = [];
    for (const a of env.decision.assignments) {
      if (!a.window) continue;
      try {
        await this.reserve(actor, a.parcelId, { date, window: a.window }, "AUTO", { decisionId: decision._id });
        affected.push({ kind: "parcel", id: a.parcelId });
        assigned++;
      } catch (e) {
        logger.warn({ parcel: a.parcelId, err: e.message }, "auto assign skipped");
      }
    }
    await this.decisions.patch(decision._id, { affected });
    await this.notify.notifyBranch(b._id, {
      kind: "AI",
      title: `22:00 job picked windows for ${assigned} parcels. Emails go out in 15 minutes.`,
      link: "/branch/plan",
    });
    return { assigned, decision: decision.code };
  }
  /** Undo of auto assignment: release reservations, parcels back to AWAITING_SLOT, held emails cancelled. */
  async undoAutoAssign(d, by, s) {
    const ids = (d.affected ?? []).filter((a) => a.kind === "parcel").map((a) => a.id);
    let restored = 0;
    for (const id of ids) {
      const p = await this.db.m.Parcel.findById(id).session(s).lean();
      if (!p || p.status !== "SCHEDULED" || p.windowSource !== "AUTO") continue;
      const r = await this.db.m.SlotReservation.findOneAndUpdate(
        { _id: p.reservationId, status: "ACTIVE", decisionId: d._id },
        { $set: { status: "RELEASED", releasedReason: "UNDO" } },
        { session: s },
      );
      if (!r) continue;
      await this.db.m.DeliverySlot.updateOne(
        { _id: r.slotId },
        { $inc: { reservedUnits: -(r.units ?? 0), version: 1 } },
        { session: s },
      );
      await this.state.transition(
        {
          parcelId: p._id,
          to: "AWAITING_SLOT",
          actor: by,
          reason: "AI decision undone",
          unset: ["reservationId", "deliveryDate", "window", "windowSource"],
        },
        s,
      );
      restored++;
    }
    return { restored };
  }
  /** Undo of a single parcel inside an auto assignment decision (journey 4: manager undoes one). */
  async undoOne(by, decisionId, parcelId) {
    const d = await this.db.m.AiDecision.findById(decisionId).lean();
    if (!d || !d.undoUntil || d.undoUntil.getTime() < Date.now() || d.undoneAt)
      throw new AppError("CONFLICT", "The undo window for this decision has closed.");
    const p = await this.db.m.Parcel.findById(parcelId).lean();
    if (!p || p.status !== "SCHEDULED")
      throw new AppError("CONFLICT", "The parcel is no longer scheduled by this decision.");
    await this.db.tx(async (s) => {
      const r = await this.db.m.SlotReservation.findOneAndUpdate(
        { _id: p.reservationId, status: "ACTIVE", decisionId: d._id },
        { $set: { status: "RELEASED", releasedReason: "UNDO" } },
        { session: s },
      );
      if (!r) throw new AppError("CONFLICT", "This parcel was not booked by that decision.");
      await this.db.m.DeliverySlot.updateOne(
        { _id: r.slotId },
        { $inc: { reservedUnits: -(r.units ?? 0), version: 1 } },
        { session: s },
      );
      await this.state.transition(
        {
          parcelId: p._id,
          to: "AWAITING_SLOT",
          actor: by,
          reason: "AI decision undone",
          unset: ["reservationId", "deliveryDate", "window", "windowSource"],
        },
        s,
      );
      await this.db.m.EmailOutbox.updateMany(
        { causedByDecisionId: d._id, parcelId: p._id, status: "QUEUED" },
        { $set: { status: "CANCELLED" } },
        { session: s },
      );
      await this.db.m.AiDecision.updateOne({ _id: d._id }, { $pull: { affected: { id: parcelId } } }, { session: s });
      await this.audit.log(
        by,
        {
          action: "aiDecision.undo.one",
          object: { kind: "parcel", id: String(p._id), code: p.code },
          branchId: p.branchId,
          before: { status: "SCHEDULED", window: p.window },
          after: { status: "AWAITING_SLOT" },
        },
        s,
      );
    });
    return { undone: p.code, emailCancelled: true };
  }
  async close(b, date) {
    const r = await this.db.m.SlotPlan.updateMany(
      { branchId: b._id, date, status: "OPEN" },
      { $set: { status: "CLOSED" } },
    );
    return { closed: r.modifiedCount };
  }
  /** Everything /branch/plan shows: the plan, its zone and window cells, zones, agents on shift and the AI decision. */
  async planView(b, date) {
    const zones = zonesOfBranch(b).map((z) => ({
      ...z,
      localities: z.pins.map((pin) => ({ pin, locality: S.pinInfo(pin)?.locality ?? pin })),
    }));
    const agents = (await this.snapshot.agents(b._id, date)).map((a) => ({
      id: a.id,
      name: a.name,
      vehicle: a.vehicle,
      shift: a.shift,
      capacityUnits: a.capacityUnits,
      maxStops: a.maxStops,
    }));
    const plan = await this.currentPlan(b._id, date);
    if (!plan) return { plan: null, slots: [], decision: null, zones, agents };
    const [slots, decision] = await Promise.all([
      this.db.m.DeliverySlot.find({ planId: plan._id }).lean(),
      plan.decisionId
        ? this.db.m.AiDecision.findById(plan.decisionId)
            .select("code explanation modelVersions fallbackUsed undoUntil undoneAt applied createdAt latencyMs")
            .lean()
        : null,
    ]);
    const names = new Map(agents.map((a) => [a.id, a.name]));
    const territories = (plan.territories ?? []).map((t) => ({
      agentId: String(t.agentId),
      name: names.get(String(t.agentId)) ?? "Agent",
      zones: t.zones,
    }));
    return {
      plan: { ...plan, territories },
      slots,
      decision,
      zones,
      agents,
      editable: ["HELD", "PROPOSED", "OPEN"].includes(plan.status),
      isDraft: date > addDays(istDate(), 1),
      limits: b.slotLimits,
      settings: b.slotSettings,
    };
  }
  /** The next 7 days: plan status, agents on shift, expected parcels and capacity. */
  async weekView(b) {
    const out = [];
    for (let i = 1; i <= 7; i++) {
      const date = addDays(istDate(), i);
      const [plan, shifts] = await Promise.all([
        this.currentPlan(b._id, date),
        this.db.m.Shift.countDocuments({ branchId: b._id, date, status: "ROSTERED" }),
      ]);
      out.push({
        date,
        label: formatDay(date),
        status: plan?.status ?? "NONE",
        agentsRostered: shifts,
        forecastParcels: plan?.summary?.managerForecastParcels ?? plan?.summary?.forecastParcels ?? null,
        capacityUnits: plan?.summary?.capacityUnits ?? null,
        publishAt: plan?.publishAt ?? null,
        approvedAt: plan?.approvedAt ?? null,
      });
    }
    return out;
  }
}
