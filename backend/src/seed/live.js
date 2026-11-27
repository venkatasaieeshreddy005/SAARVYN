import * as S from "@saarvyn/shared";
import { addDays, istDate, istMinutes, istToUtc, zoneOfPin, zonesOfBranch } from "@saarvyn/shared";
import { DB, LocalDiskStorage } from "../common/core.js";
import { SYSTEM } from "../common/principal.js";
import { geo } from "../db/schemas.js";
import { SieClient } from "../modules/ai/sie.client.js";
import { DispatchService } from "../modules/dispatch/dispatch.service.js";
import { InsightsService } from "../modules/analytics/analytics.js";
import { LedgerService } from "../modules/finance/ledger.service.js";
import { IncidentsCore } from "../modules/parcels/parcels.js";
import { OtpService } from "../modules/parcels/otp.service.js";
import { ParcelStateService } from "../modules/parcels/state.service.js";
import { ReturnsService } from "../modules/returns/returns.js";
import { SupportService } from "../modules/incidents/incidents.js";
import { SchedulingService } from "../modules/scheduling/scheduling.service.js";
import { dataDir, seedTodayPlan } from "./seed.js";
/** Deterministic pseudo random from a string, so the seed is repeatable for a given anchor. */
function rand(key) {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}
export async function seedLive(app, opts = {}) {
  const log = opts.log ?? (() => undefined);
  const now = opts.now ?? new Date();
  const today = istDate(now);
  const tomorrow = addDays(today, 1);
  const db = app.get(DB);
  const dispatch = app.get(DispatchService);
  const scheduling = app.get(SchedulingService);
  const state = app.get(ParcelStateService);
  const otp = app.get(OtpService);
  const ledger = app.get(LedgerService);
  const incidents = app.get(IncidentsCore);
  const returns = app.get(ReturnsService);
  const support = app.get(SupportService);
  const mins = istMinutes(now);
  const branches = await db.m.Branch.find({ status: "ACTIVE", isDemo: true }).lean();
  for (const b of branches) {
    await seedTodayPlan(db, b._id, today);
    // Check ins happen shortly before each shift starts.
    const shifts = await db.m.Shift.find({ branchId: b._id, date: today, status: "ROSTERED" }).lean();
    for (const s of shifts) {
      // Agents arrive 20 to 2 minutes before their own shift start (an 11:30 shift checks in about 11:10).
      const [sh, sm] = (s.start ?? "08:30").split(":").map(Number);
      const checkInMin = sh * 60 + sm - 20 + Math.floor(rand(`${s.agentId}${today}`) * 18);
      if (mins >= checkInMin) {
        const e = await db.m.Employee.findById(s.agentId).lean();
        await db.m.Attendance.updateOne(
          { agentId: s.agentId, date: today },
          {
            $set: {
              branchId: b._id,
              status: "PRESENT",
              checkInAt: istToUtc(today, S.istTime(new Date(istToUtc(today, "00:00").getTime() + checkInMin * 60_000))),
              checkInLocation: e?.homeBase,
              isDemo: true,
            },
          },
          { upsert: true },
        );
      }
    }
    const res = await dispatch.run(b, today, mins >= 8 * 60 + 45 ? "FINAL" : "PROVISIONAL", "SCHEDULE", SYSTEM);
    log(`${b.code}: dispatch ${res.assigned ?? 0} parcels (${res.fallbackUsed ? "fallback" : "optimiser"})`);
    // One agent per branch is still waiting at the warehouse, so the shift start code flow can be tried any time:
    // their parcels are assigned and routed, but their shift has not started and nothing is handed over yet.
    const waiting = await waitingAgent(db, b, today);
    if (waiting) await db.m.Attendance.deleteOne({ agentId: waiting._id, date: today });
    await progressDay({ db, state, otp, ledger, incidents }, b._id, today, now);
  }
  // Tomorrow: after 18:15 the AI plan is open with about 60% chosen; earlier a provisional rule based plan lets visitors choose.
  for (const b of branches) {
    if (mins >= 18 * 60 + 15) {
      const plan = await scheduling.runPlan(b, tomorrow, "SCHEDULE", SYSTEM);
      if (plan) await scheduling.publish(plan._id);
    } else {
      await ensureTomorrowPlan(db, scheduling, b, tomorrow);
    }
    await bookDemoTomorrow(db, b._id, tomorrow);
    if (mins >= 18 * 60 + 15) {
      const awaiting = await db.m.Parcel.find({
        branchId: b._id,
        status: "AWAITING_SLOT",
        customerId: { $nin: await demoCustomerIds(db) },
      })
        .limit(400)
        .lean();
      let n = 0;
      for (const p of awaiting) {
        if (rand(`choose${p.code}`) > 0.6) continue;
        const opts = await scheduling.slotOptions(p).catch(() => null);
        const w = opts?.days.find((d) => d.date === tomorrow)?.windows.filter((x) => x.state !== "FULL") ?? [];
        if (!w.length) continue;
        const pick = w.find((x) => x.recommended) ?? w[Math.floor(rand(p.code) * w.length)];
        await scheduling
          .reserve(
            { kind: "SYSTEM", name: "Simulated customer", simulated: true },
            p,
            { date: tomorrow, window: pick.window },
            "CUSTOMER",
            { email: false },
          )
          .then(() => n++)
          .catch(() => undefined);
      }
      log(`${b.code}: ${n} simulated customers chose windows for tomorrow`);
    }
  }
  await openItems(db, app, today);
  // Kavya has one return pickup to schedule.
  const kavya = await db.m.Customer.findOne({ email: "kavya.rao@saarvyn.test" }).lean();
  const kParcel = kavya
    ? await db.m.Parcel.findOne({ customerId: kavya._id, status: "DELIVERED" }).sort({ deliveredAt: -1 }).lean()
    : null;
  if (kParcel) {
    const partnerP = {
      kind: "PARTNER_KEY",
      partnerId: String(kParcel.partnerId),
      name: "Simulated partner",
      role: "PARTNER_USER",
    };
    await returns.create(partnerP, kParcel.partnerId, {
      partnerReturnId: `DEMO-RET-${kParcel.code.slice(-6)}`,
      parcelIdOrTracking: String(kParcel._id),
      reason: "Size does not fit",
      withExchange: false,
    });
  }
  // Four support tickets.
  const custs = await db.m.Customer.find({ isDemo: true, status: "UNCLAIMED" }).limit(4).lean();
  const topics = [
    [
      "Delivery still not arrived",
      "My parcel was supposed to come today in the morning window and it is still not here. When will it arrive?",
    ],
    ["OTP not received", "The agent is at my door but I did not get the OTP email. Please help urgently."],
    ["Parcel damaged", "The box was crushed and the item inside is broken. What should I do?"],
    ["Change address", "Can you deliver to my office address instead? It is in the same area."],
  ];
  for (let i = 0; i < custs.length; i++) {
    const p = await db.m.Parcel.findOne({ customerId: custs[i]._id }).sort({ createdAt: -1 }).lean();
    const u = {
      kind: "USER",
      role: "CUSTOMER",
      customerId: String(custs[i]._id),
      name: custs[i].name ?? "Customer",
    };
    await support.create(u, { subject: topics[i][0], message: topics[i][1], parcelId: p ? String(p._id) : undefined });
  }
  await db.m.SupportTicket.updateMany({}, { $set: { isDemo: true } });
  // Two undoable AI decisions per branch: the dispatch decision (until out for delivery) and a 22:00 style auto assignment.
  for (const b of branches) {
    const candidates = await db.m.Parcel.find({
      branchId: b._id,
      status: "AWAITING_SLOT",
      customerId: { $nin: await demoCustomerIds(db) },
    })
      .limit(4)
      .lean();
    if (candidates.length) await scheduling.autoAssign(b, tomorrow).catch(() => undefined);
  }
  // Agent positions along their routes.
  const routes = await db.m.Route.find({ date: today, isDemo: true }).lean();
  for (const r of routes) {
    const last = [...r.stops].reverse().find((s) => s.status === "DONE" || s.status === "FAILED") ?? r.stops[0];
    if (!last?.location || mins < 8 * 60 + 50 || mins > 21 * 60) continue;
    await db.m.AgentLocation.create({
      agentId: r.agentId,
      branchId: r.branchId,
      at: new Date(now.getTime() - 60_000),
      location: last.location,
      speedKmh: 18,
      accuracyM: 12,
    });
  }
  // Partner handover queue: the latest returned to origin parcels and return pickups wait at the hub.
  for (const b of branches) {
    const rto = await db.m.Parcel.find({ branchId: b._id, status: "RTO_HANDED_OVER", isDemo: true })
      .sort({ closedAt: -1 })
      .limit(3)
      .lean();
    for (const p of rto) {
      await db.m.Parcel.updateOne(
        { _id: p._id },
        { $set: { status: "RTO_PENDING", updatedAt: istToUtc(addDays(today, -1), "19:00") }, $unset: { closedAt: "" } },
      );
      await db.m.ParcelEvent.deleteMany({ parcelId: p._id, to: "RTO_HANDED_OVER" });
      await db.m.CustodyEvent.deleteMany({ parcelId: p._id, kind: "PARTNER_HANDOVER" });
    }
    const rets = await db.m.ReturnRequest.find({ branchId: b._id, status: "HANDED_TO_PARTNER", isDemo: true })
      .sort({ handedOverAt: -1 })
      .limit(2)
      .lean();
    for (const r of rets) {
      await db.m.ReturnRequest.updateOne(
        { _id: r._id },
        {
          $set: { status: "RECEIVED_AT_HUB", receivedAt: istToUtc(addDays(today, -1), "21:10") },
          $unset: { handedOverAt: "" },
        },
      );
    }
  }
  // Audit history: the human actions of the last week, so the audit centre is not empty on first look.
  const people = await db.m.User.find({
    isDemo: true,
    role: { $in: ["SUPER_ADMIN", "OPS_ADMIN", "BRANCH_MANAGER", "WAREHOUSE_OPERATOR", "SUPPORT_EXECUTIVE"] },
  }).lean();
  const sample = await db.m.Parcel.find({ isDemo: true, status: "DELIVERED" })
    .sort({ deliveredAt: -1 })
    .limit(60)
    .lean();
  const audits = [];
  const actions = [
    {
      role: "BRANCH_MANAGER",
      action: "slot.adjust",
      kind: "delivery_slot",
      reason: "Extra agent rostered for the evening",
      before: { capacityUnits: 12 },
      after: { capacityUnits: 15 },
    },
    {
      role: "BRANCH_MANAGER",
      action: "assignment.reassign",
      kind: "parcel",
      reason: "Local knowledge: gated community entry from the back road",
      before: { agent: "SAR-HYD-A002" },
      after: { agent: "SAR-HYD-A004" },
    },
    {
      role: "BRANCH_MANAGER",
      action: "leave.decide",
      kind: "leave_request",
      before: { status: "PENDING" },
      after: { status: "APPROVED" },
    },
    {
      role: "WAREHOUSE_OPERATOR",
      action: "parcel.receive",
      kind: "parcel",
      reason: "Label torn",
      flags: ["MANUAL_ENTRY"],
      after: { status: "RECEIVED" },
    },
    {
      role: "WAREHOUSE_OPERATOR",
      action: "parcel.correct",
      kind: "parcel",
      reason: "Weight check at receiving",
      before: { weightGrams: 900, class: "S" },
      after: { weightGrams: 2600, class: "M" },
    },
    {
      role: "SUPPORT_EXECUTIVE",
      action: "customer.contact.reveal",
      kind: "customer",
      reason: "Customer asked for a call back about a late parcel",
    },
    {
      role: "SUPPORT_EXECUTIVE",
      action: "parcel.reschedule",
      kind: "parcel",
      reason: "Customer travelling",
      before: { window: "W2" },
      after: { window: "W4" },
    },
    {
      role: "SUPER_ADMIN",
      action: "settings.update",
      kind: "settings",
      before: { "cutoffs.selectionCloseAt": "21:30" },
      after: { "cutoffs.selectionCloseAt": "22:00" },
    },
    {
      role: "OPS_ADMIN",
      action: "partner.update",
      kind: "partner",
      before: { "sla.graceDays": 1 },
      after: { "sla.graceDays": 2 },
    },
  ];
  for (let d = 7; d >= 1; d--) {
    const date = addDays(today, -d);
    for (let i = 0; i < actions.length; i++) {
      if (rand(`audit${date}${i}`) > 0.7) continue;
      const a = actions[i];
      const u = people.filter((x) => x.role === a.role)[
        Math.floor(rand(`u${date}${i}`) * 2) % Math.max(1, people.filter((x) => x.role === a.role).length)
      ];
      if (!u) continue;
      const p = sample[(d * 7 + i) % Math.max(1, sample.length)];
      const at = istToUtc(
        date,
        `${String(9 + Math.floor(rand(`h${date}${i}`) * 10)).padStart(2, "0")}:${String(Math.floor(rand(`m${date}${i}`) * 60)).padStart(2, "0")}`,
      );
      audits.push({
        at,
        actor: { userId: u._id, name: u.name, role: u.role, viaViewAs: false, kind: "USER" },
        action: a.action,
        object:
          a.kind === "parcel" && p
            ? { kind: "parcel", id: String(p._id), code: p.code }
            : { kind: a.kind, id: String(u._id) },
        branchId: a.kind === "parcel" && p ? p.branchId : u.branchId,
        before: a.before,
        after: a.after,
        reason: a.reason,
        flags: a.flags ?? [],
        category: "GENERAL",
      });
    }
  }
  if (audits.length) await db.m.AuditLog.collection.insertMany(audits);
  // AI-25 daily reports for the last 7 days (the nightly job writes them from now on).
  const insights = app.get(InsightsService);
  for (const b of branches) {
    for (let d = 7; d >= 1; d--) await insights.dailyReport(b, addDays(today, -d)).catch(() => undefined);
  }
  await db.m.Report.updateMany({}, { $set: { isDemo: true } });
  log(`Seeded ${audits.length} audit entries and daily reports.`);
  // Train or load models in the AI engine (non blocking).
  if (opts.trainModels !== false) {
    const sie = app.get(SieClient);
    try {
      const m = await sie.get("/models");
      const missing = Object.entries(m.champions)
        .filter(([, v]) => !v)
        .map(([k]) => k);
      if (missing.length) {
        log(`Training ${missing.length} models in SIE (runs in the background)…`);
        void sie.call("/train", { capabilities: missing, dataUri: dataDir() }).catch(() => undefined);
      }
    } catch {
      log("SIE not reachable: models will train on the next nightly run; fallbacks are used meanwhile.");
    }
  }
  const storage = app.get(LocalDiskStorage);
  void storage;
  log("Live state ready.");
}
async function demoCustomerIds(db) {
  return (await db.m.Customer.find({ isDemo: true, status: "ACTIVE" }).select("_id").lean()).map((c) => c._id);
}
/** The demo agent left waiting at the warehouse: agent 3 of the branch (agent 1 on Sundays, agent 3's rest day). */
async function waitingAgent(db, b, date) {
  const city = String(b.code).split("-")[0];
  const n = S.weekday(date) === 0 ? "A001" : "A003";
  const e = await db.m.Employee.findOne({ code: `SAR-${city}-${n}` }).lean();
  if (!e) return null;
  const onShift = await db.m.Shift.exists({ agentId: e._id, date, status: "ROSTERED" });
  return onShift ? e : null;
}
async function ensureTomorrowPlan(db, scheduling, b, date) {
  const exists = await db.m.SlotPlan.findOne({
    branchId: b._id,
    date,
    status: { $in: ["OPEN", "CLOSED", "HELD", "PROPOSED"] },
  }).lean();
  if (exists) return;
  // The demo always has tomorrow's plan ready and open, so visitors can choose windows at any time of day.
  const branch = await db.m.Branch.findById(b._id).lean();
  const plan = await scheduling.runPlan(branch, date, "SCHEDULE", SYSTEM);
  if (plan?._id) await scheduling.publish(plan._id, SYSTEM);
}
/** Demo customers' "scheduled tomorrow" parcels hold a real reservation. */
async function bookDemoTomorrow(db, branchId, date) {
  const plan = await db.m.SlotPlan.findOne({ branchId, date, status: { $in: ["OPEN", "CLOSED", "HELD"] } })
    .sort({ createdAt: -1 })
    .lean();
  if (!plan) return;
  const parcels = await db.m.Parcel.find({
    branchId,
    deliveryDate: date,
    status: "SCHEDULED",
    reservationId: null,
  }).lean();
  const branch = await db.m.Branch.findById(branchId).select("code zones pinCodes").lean();
  const zones = zonesOfBranch(branch);
  for (const p of parcels) {
    let slot = await db.m.DeliverySlot.findOneAndUpdate(
      { planId: plan._id, window: p.window, zone: zoneOfPin(zones, p.pin) },
      { $inc: { reservedUnits: p.units ?? 1 } },
      { new: true },
    );
    if (!slot)
      slot = (
        await db.m.DeliverySlot.create([
          {
            branchId,
            planId: plan._id,
            date,
            window: p.window,
            zone: zoneOfPin(zones, p.pin),
            capacityUnits: 10,
            reservedUnits: p.units ?? 1,
            status: "OPEN",
            isDemo: true,
          },
        ])
      )[0];
    if ((slot.capacityUnits ?? 0) < (slot.reservedUnits ?? 0))
      await db.m.DeliverySlot.updateOne({ _id: slot._id }, { $set: { capacityUnits: slot.reservedUnits } });
    const [r] = await db.m.SlotReservation.create([
      {
        slotId: slot._id,
        parcelId: p._id,
        parcelIds: [p._id],
        customerId: p.customerId,
        units: p.units ?? 1,
        status: "ACTIVE",
        source: "CUSTOMER",
        date,
        window: p.window,
        isDemo: true,
      },
    ]);
    await db.m.Parcel.updateOne({ _id: p._id }, { $set: { reservationId: r._id } });
  }
}
/** Places today's parcels in the states they would have at time T (11 §6). */
async function progressDay(svc, branchId, today, now) {
  const { db, state, otp, ledger } = svc;
  const mins = istMinutes(now);
  const demoCust = new Set((await demoCustomerIds(db)).map(String));
  const routes = await db.m.Route.find({ branchId, date: today }).lean();
  for (const r of routes) {
    const agent = await db.m.Employee.findById(r.agentId).lean();
    if (!agent) continue;
    const agentP = {
      kind: "USER",
      role: "DELIVERY_AGENT",
      employeeId: String(agent._id),
      userId: String(agent.userId),
      name: agent.name,
      simulated: true,
    };
    const parcelIds = r.stops.flatMap((s) => s.parcelIds ?? []);
    const parcels = await db.m.Parcel.find({ _id: { $in: parcelIds } }).lean();
    if (
      agent.code ===
      (await waitingAgent(db, { _id: agent.branchId, code: agent.code.split("-")[1] + "-001" }, today))?.code
    )
      continue;
    const handoverAll = mins >= 8 * 60 + 50;
    for (const p of parcels) {
      if (p.status !== "ASSIGNED") continue;
      if (!handoverAll && !demoCust.has(String(p.customerId))) continue;
      await db.tx(async (s) => {
        await db.m.CustodyEvent.create(
          [
            {
              parcelId: p._id,
              kind: "HANDOVER_OUT",
              fromHolder: { type: "WAREHOUSE", id: String(p.warehouseId) },
              toHolder: { type: "AGENT", id: String(agent._id) },
              manual: false,
              pendingConfirmation: false,
              at: istToUtc(today, "08:52"),
            },
          ],
          { session: s },
        );
        await state.transition(
          { parcelId: p._id, to: "OUT_FOR_DELIVERY", actor: { ...SYSTEM, simulated: true }, silent: true },
          s,
        );
        await otp.issue(p._id, s, {
          email: demoCust.has(String(p.customerId)),
          agentFirstName: agent.name.split(" ")[0],
        });
      });
    }
    if (!handoverAll) continue;
    for (const st of r.stops) {
      if (!st.etaEnd || st.etaEnd.getTime() > now.getTime()) continue;
      const ps = await db.m.Parcel.find({ _id: { $in: st.parcelIds ?? [] }, status: "OUT_FOR_DELIVERY" }).lean();
      if (!ps.length || ps.some((p) => demoCust.has(String(p.customerId)))) continue;
      const fail = rand(`${ps[0].code}fail`) < 0.065;
      const arrived = st.etaStart ?? new Date(st.etaEnd.getTime() - 10 * 60_000);
      const finished = new Date(arrived.getTime() + (st.serviceMinutes ?? 6) * 60_000);
      const [a] = await db.m.DeliveryAttempt.create([
        {
          kind: "DELIVERY",
          parcelIds: ps.map((p) => p._id),
          agentId: agent._id,
          branchId,
          routeId: r._id,
          stopSeq: st.seq,
          arrivedAt: arrived,
          arrivedLocation: st.location,
          finishedAt: finished,
          outcome: fail ? "FAILED" : "DELIVERED",
          failureReason: fail ? "CUSTOMER_UNAVAILABLE" : undefined,
          receiver: fail ? undefined : { type: "CUSTOMER", name: "Customer" },
          otpVerifiedAt: fail ? undefined : finished,
          distanceMeters: 35,
          serviceMinutes: st.serviceMinutes,
          attemptNo: (ps[0].attemptCount ?? 0) + 1,
          window: st.window,
          scannedParcelIds: ps.map((p) => p._id),
          isDemo: true,
        },
      ]);
      await db.tx(async (s) => {
        for (const p of ps) {
          if (fail) {
            await state.transition(
              {
                parcelId: p._id,
                to: "ATTEMPT_FAILED",
                actor: agentP,
                reason: "CUSTOMER_UNAVAILABLE",
                set: { lastFailureReason: "CUSTOMER_UNAVAILABLE" },
                inc: { attemptCount: 1 },
              },
              s,
            );
          } else {
            const onTime = p.deliveryDate && p.window ? S.isInsideWindow(finished, p.deliveryDate, p.window) : true;
            await state.transition(
              {
                parcelId: p._id,
                to: "DELIVERED",
                actor: agentP,
                set: { deliveredAt: finished, onTime },
                unset: ["otp"],
                inc: { attemptCount: 1 },
              },
              s,
            );
            await db.m.CustodyEvent.create(
              [
                {
                  parcelId: p._id,
                  kind: "DELIVERED",
                  fromHolder: { type: "AGENT", id: String(agent._id) },
                  toHolder: { type: "CUSTOMER", id: String(p.customerId) },
                  at: finished,
                  location: st.location,
                },
              ],
              { session: s },
            );
            if ((p.codAmountPaise ?? 0) > 0)
              await db.m.CodCollection.create(
                [
                  {
                    parcelId: p._id,
                    attemptId: a._id,
                    agentId: agent._id,
                    branchId,
                    partnerId: p.partnerId,
                    amountPaise: p.codAmountPaise,
                    mode: rand(p.code) < 0.6 ? "CASH" : "UPI_SIMULATED",
                    upiRef: rand(p.code) < 0.6 ? undefined : `UPI${p.code.slice(-6)}`,
                    collectedAt: finished,
                    date: today,
                    isDemo: true,
                  },
                ],
                { session: s },
              );
            await ledger.onDelivered(p, agent._id, finished, s);
            if (!onTime) await ledger.onLate(p, finished, undefined, s);
            await db.m.Assignment.updateOne(
              { parcelId: p._id, status: "ACTIVE" },
              { $set: { status: "COMPLETED" } },
              { session: s },
            );
          }
        }
      });
      await db.m.Route.updateOne(
        { _id: r._id, "stops.seq": st.seq },
        {
          $set: {
            "stops.$.status": fail ? "FAILED" : "DONE",
            "stops.$.arrivedAt": arrived,
            "stops.$.doneAt": finished,
          },
        },
      );
    }
  }
  await db.m.Parcel.updateMany({ branchId, deliveryDate: today }, { $set: { isDemo: true } });
  void geo;
}
async function openItems(db, app, today) {
  const incidents = app.get(IncidentsCore);
  const branches = await db.m.Branch.find({ status: "ACTIVE", isDemo: true }).lean();
  for (const b of branches) {
    const received = await db.m.Parcel.findOne({ branchId: b._id, status: "RECEIVED" }).lean();
    const agent = await db.m.Employee.findOne({ branchId: b._id, role: "DELIVERY_AGENT" }).lean();
    const items = [
      {
        type: "DAMAGED_AT_INTAKE",
        severity: "MEDIUM",
        note: "Outer carton torn on one side; contents look fine.",
        parcelId: received?._id,
      },
      {
        type: "COD_MISMATCH",
        severity: "MEDIUM",
        note: `Yesterday's deposit was short by ₹50 for ${agent?.name}.`,
        agentId: agent?._id,
      },
      {
        type: "SLA_BREACH",
        severity: "HIGH",
        note: "Three W1 stops in one PIN code missed their window this morning.",
      },
    ];
    for (const i of items) await incidents.open({ ...i, branchId: b._id, by: SYSTEM, isDemo: true });
  }
  await db.m.Incident.updateMany({ createdAt: { $gte: istToUtc(today, "00:00") } }, { $set: { isDemo: true } });
}
