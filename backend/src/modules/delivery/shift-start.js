/**
 * Shift start at the warehouse, the working window and the end of shift.
 *
 * 1. The warehouse operator sends a 6 digit start code to an agent who is at the warehouse (it goes to the agent's
 *    email; in the demo that is Mailpit).
 * 2. The agent enters it on their Today page. That marks attendance (present or late), hands over every parcel
 *    assigned to them for today (out for delivery, with an "out for delivery" email to each customer) and orders their
 *    route again with the optimiser.
 * 3. Once started, the agent may keep delivering after their shift time (no time limit): planning still uses the
 *    shift, but nothing at the door is blocked by the clock.
 * 4. When the agent presses End shift, or at 23:00 for anyone still out, parcels not delivered go back to slot choice:
 *    the customer gets an apology and a link to choose a new window from the next day. They are marked as missed, so
 *    the manager assigns them by hand on Dispatch (the AI then orders that agent's route). Not a customer miss.
 */
import { addDays, istDate, istToUtc, maskEmail } from "@saarvyn/shared";
import { AuditService, DB } from "../../common/core.js";
import { codeHash, decrypt, encrypt, randomDigits } from "../../common/crypto.js";
import { AppError, forbidden } from "../../common/errors.js";
import { logger } from "../../common/logger.js";
import { SYSTEM } from "../../common/principal.js";
import { DispatchService } from "../dispatch/dispatch.service.js";
import { SchedulingService } from "../scheduling/scheduling.service.js";
import { NotificationsService, guestLink } from "../notifications/notifications.service.js";
import { ParcelStateService } from "../parcels/state.service.js";
import { RealtimeService } from "../realtime/realtime.js";

export const SHIFT_BUFFER_MIN = 60;
/** The day closes at 23:00 India time: no start codes after it, and parcels still out go back to slot choice. */
export const DAY_CLOSE = "23:00";
const CODE_TTL_MIN = 15;
const CODE_MAX_TRIES = 5;

/** Start and end of a shift in UTC milliseconds, widened by the buffer. */
export function shiftWindow(shift, bufferMin = SHIFT_BUFFER_MIN) {
  const start = istToUtc(shift.date, shift.start ?? "08:30").getTime();
  const end = istToUtc(shift.date, shift.end ?? "18:00").getTime();
  return { start, end, from: start - bufferMin * 60_000, to: end + bufferMin * 60_000 };
}

export class ShiftStartService {
  static {
    this.inject = [
      DB,
      NotificationsService,
      ParcelStateService,
      DispatchService,
      RealtimeService,
      AuditService,
      SchedulingService,
    ];
  }
  constructor(db, notify, state, dispatch, rt, audit, scheduling) {
    this.scheduling = scheduling;
    this.db = db;
    this.notify = notify;
    this.state = state;
    this.dispatch = dispatch;
    this.rt = rt;
    this.audit = audit;
  }

  async todayShift(agentId) {
    return this.db.m.Shift.findOne({ agentId, date: istDate(), status: "ROSTERED" }).lean();
  }

  /**
   * Throws unless the agent has started today's shift with the warehouse code and not ended it. There is no clock
   * limit: an agent may finish their stops after their shift time (simulated agents are exempt).
   */
  async assertInShift(p) {
    if (p.simulated) return;
    const att = await this.db.m.Attendance.findOne({ agentId: p.employeeId, date: istDate() }).lean();
    if (!att?.checkInAt)
      throw new AppError("CONFLICT", "Start your shift first: ask the warehouse operator for your start code.");
    if (att.checkOutAt)
      throw new AppError("CONFLICT", "You ended your shift today. Parcels not delivered were moved to a new day.");
  }

  /** True once the day has closed (23:00 India time). */
  dayClosed(now = Date.now()) {
    return now >= istToUtc(istDate(), DAY_CLOSE).getTime();
  }

  /** Warehouse board: today's rostered agents with attendance, code and parcel counts. */
  async board(by) {
    const branchId = by.actingBranchId ?? by.branchId;
    if (!branchId) throw forbidden();
    const date = istDate();
    const shifts = await this.db.m.Shift.find({ branchId, date, status: "ROSTERED" }).lean();
    const ids = shifts.map((s) => s.agentId);
    const [emps, att, asg] = await Promise.all([
      this.db.m.Employee.find({ _id: { $in: ids } })
        .select("name code vehicle email")
        .lean(),
      this.db.m.Attendance.find({ agentId: { $in: ids }, date }).lean(),
      this.db.m.Assignment.find({ agentId: { $in: ids }, date, status: "ACTIVE" })
        .select("agentId parcelId")
        .lean(),
    ]);
    const parcels = await this.db.m.Parcel.find({ _id: { $in: asg.map((a) => a.parcelId) } })
      .select("status")
      .lean();
    const statusOf = new Map(parcels.map((x) => [String(x._id), x.status]));
    const closed = this.dayClosed();
    return {
      date,
      bufferMinutes: SHIFT_BUFFER_MIN,
      dayClose: DAY_CLOSE,
      agents: shifts
        .map((s) => {
          const e = emps.find((x) => String(x._id) === String(s.agentId));
          const a = att.find((x) => String(x.agentId) === String(s.agentId));
          const mine = asg.filter((x) => String(x.agentId) === String(s.agentId));
          return {
            agentId: String(s.agentId),
            name: e?.name ?? "Agent",
            code: e?.code,
            vehicle: e?.vehicle?.type ?? "BIKE",
            shift: `${s.start} to ${s.end}`,
            email: e?.email ? maskEmail(e.email) : null,
            attendance: a?.status ?? "NOT_CHECKED_IN",
            started: !!a?.checkInAt && !a?.checkOutAt,
            codeSentAt: s.startCode?.sentAt ?? null,
            codeActive: !!s.startCode?.hash && !s.startCode?.verifiedAt && s.startCode.expiresAt > new Date(),
            toHandOver: mine.filter((x) => statusOf.get(String(x.parcelId)) === "ASSIGNED").length,
            outForDelivery: mine.filter((x) => statusOf.get(String(x.parcelId)) === "OUT_FOR_DELIVERY").length,
            ended: !!a?.checkOutAt,
            codeRequestedAt: s.codeRequestedAt ?? null,
            canStartNow: !closed && !s.closedAt && !a?.checkInAt,
          };
        })
        .sort((x, y) => x.name.localeCompare(y.name)),
    };
  }

  /** The operator, having seen the agent at the warehouse, sends them a start code by email. */
  async sendCode(by, agentId) {
    const e = await this.db.m.Employee.findById(agentId).lean();
    if (!e || e.role !== "DELIVERY_AGENT") throw new AppError("NOT_FOUND", "Agent not found.");
    const branchId = by.actingBranchId ?? by.branchId;
    if (branchId && String(e.branchId) !== String(branchId)) throw forbidden("That agent is in another branch.");
    const shift = await this.todayShift(e._id);
    if (!shift) throw new AppError("CONFLICT", `${e.name} has no shift today.`);
    if (shift.closedAt || this.dayClosed())
      throw new AppError("CONFLICT", `Today's shifts are closed (after ${DAY_CLOSE}).`);
    const att = await this.db.m.Attendance.findOne({ agentId: e._id, date: istDate() }).lean();
    if (att?.checkInAt && !att.checkOutAt) throw new AppError("CONFLICT", `${e.name} has already started today.`);
    if (att?.checkOutAt) throw new AppError("CONFLICT", `${e.name} has already ended today's shift.`);
    const code = randomDigits(6);
    await this.db.m.Shift.updateOne(
      { _id: shift._id },
      {
        $set: {
          startCode: {
            hash: codeHash(code, String(shift._id)),
            enc: encrypt(code),
            expiresAt: new Date(Date.now() + CODE_TTL_MIN * 60_000),
            tries: 0,
            sentBy: by.userId,
            sentAt: new Date(),
          },
        },
        $unset: { codeRequestedAt: 1 },
      },
    );
    const user = e.userId ? await this.db.m.User.findById(e.userId).select("email").lean() : null;
    const to = e.email ?? user?.email;
    if (!to) throw new AppError("CONFLICT", `${e.name} has no email address on file.`);
    const b = await this.db.m.Branch.findById(e.branchId).select("code").lean();
    await this.notify.email(
      to,
      "shift_start_code",
      { code, operatorName: by.name, branchCode: b?.code },
      { isDemo: !!e.isDemo },
    );
    await this.audit.log(by, {
      action: "shift.startCode.send",
      object: { kind: "employee", id: String(e._id), code: e.code },
      branchId: e.branchId,
    });
    this.rt.emit(`agent:${e._id}`, "shift.code", { type: "shift", id: String(e._id), patch: { codeSent: true } });
    return { sentTo: maskEmail(to), expiresInMinutes: CODE_TTL_MIN };
  }

  /** Checks the agent's start code; throws on a wrong or expired code. Returns the shift. */
  async checkCode(p, code) {
    const shift = await this.todayShift(p.employeeId);
    if (!shift) throw new AppError("CONFLICT", "You have no shift today.");
    if (shift.closedAt || this.dayClosed())
      throw new AppError("CONFLICT", `Today's shifts are closed (after ${DAY_CLOSE}).`);
    const sc = shift.startCode;
    if (!sc?.hash || sc.verifiedAt)
      throw new AppError("CONFLICT", "Ask the warehouse operator to send you a start code first.");
    if (sc.expiresAt < new Date())
      throw new AppError("OTP_INVALID", "This code has expired. Ask the warehouse for a new one.");
    if ((sc.tries ?? 0) >= CODE_MAX_TRIES)
      throw new AppError("OTP_LOCKED", "Too many wrong codes. Ask the warehouse for a new one.");
    if (!code || codeHash(String(code), String(shift._id)) !== sc.hash) {
      await this.db.m.Shift.updateOne({ _id: shift._id }, { $inc: { "startCode.tries": 1 } });
      throw new AppError("OTP_INVALID", "That code did not match. Check the latest email from the warehouse.");
    }
    return shift;
  }

  /** Marks the start code used, once the shift has really started. */
  async consumeCode(shift) {
    await this.db.m.Shift.updateOne({ _id: shift._id }, { $set: { "startCode.verifiedAt": new Date() } });
  }

  /** Demo test hook: the current start code of an agent (never exposed outside demo mode). */
  async demoCode(agentId) {
    const shift = await this.todayShift(agentId);
    try {
      return shift?.startCode?.enc && !shift.startCode.verifiedAt ? decrypt(shift.startCode.enc) : null;
    } catch {
      return null;
    }
  }

  /**
   * After a verified start: every parcel assigned to the agent for today goes out for delivery (with an "out for
   * delivery" email; the delivery code itself is sent at the door), and the route is ordered again.
   */
  async handOverAll(p) {
    const e = await this.db.m.Employee.findById(p.employeeId).lean();
    const date = istDate();
    // An agent who starts after the 08:45 dispatch may have had their parcels given to others. If they hold none,
    // the AI assigns the parcels still waiting (the agent now counts as present) before the handover.
    if (!(await this.db.m.Assignment.exists({ agentId: e._id, date, status: "ACTIVE" }))) {
      const b0 = await this.db.m.Branch.findById(e.branchId).lean();
      const waiting = await this.db.m.Parcel.exists({ branchId: e.branchId, deliveryDate: date, status: "SCHEDULED" });
      if (b0 && waiting)
        await this.dispatch
          .run(b0, date, "FINAL", "EVENT", p)
          .catch((err) => logger.warn({ err: err.message }, "dispatch at a late shift start failed"));
    }
    const asg = await this.db.m.Assignment.find({ agentId: e._id, date, status: "ACTIVE" }).lean();
    const parcels = await this.db.m.Parcel.find({
      _id: { $in: asg.map((a) => a.parcelId).filter(Boolean) },
      status: "ASSIGNED",
      deliveryDate: date,
    }).lean();
    let handed = 0;
    for (const x of parcels) {
      try {
        await this.db.tx(async (s) => {
          await this.db.m.CustodyEvent.deleteMany(
            { parcelId: x._id, kind: "HANDOVER_OUT", pendingConfirmation: true },
            { session: s },
          );
          await this.db.m.CustodyEvent.create(
            [
              {
                parcelId: x._id,
                kind: "HANDOVER_OUT",
                fromHolder: { type: "WAREHOUSE", id: String(e.branchId) },
                toHolder: { type: "AGENT", id: String(e._id) },
                scannedBy: p.userId,
                manual: false,
                pendingConfirmation: false,
                confirmedBy: p.userId,
                at: new Date(),
              },
            ],
            { session: s },
          );
          await this.state.transition({ parcelId: x._id, to: "OUT_FOR_DELIVERY", actor: p, expectFrom: "ASSIGNED" }, s);
          const c = await this.db.m.Customer.findById(x.customerId).session(s).lean();
          if (c && c.status !== "DELETED")
            await this.notify.email(
              c.email,
              "out_for_delivery",
              {
                parcelCode: x.code,
                window: x.window,
                agentFirstName: e.name.split(" ")[0],
                link: guestLink(x._id, c._id, c.tokenVersion ?? 0),
              },
              { session: s, parcelId: x._id, isDemo: !!x.isDemo },
            );
        });
        handed++;
      } catch (err) {
        logger.warn({ err: err.message, parcel: x.code }, "shift start handover skipped a parcel");
      }
    }
    await this.db.m.Route.updateMany({ agentId: e._id, date, status: "PROVISIONAL" }, { $set: { status: "ACTIVE" } });
    // Order the stops again now that the agent is at the warehouse.
    const b = await this.db.m.Branch.findById(e.branchId).lean();
    await this.dispatch
      .recomputeAgents(b, date, [String(e._id)], p)
      .catch((err) =>
        logger.warn({ err: err.message }, "route recompute at shift start failed; keeping the planned order"),
      );
    const routes = await this.db.m.Route.find({ agentId: e._id, date }).lean();
    const stops = routes.flatMap((r) => r.stops ?? []);
    const last = stops.reduce((m, s) => Math.max(m, s.etaEnd ? new Date(s.etaEnd).getTime() : 0), 0);
    this.rt.emit(`branch:${e.branchId}`, "handover.progress", {
      type: "handover",
      id: String(e._id),
      patch: { accepted: handed },
    });
    return {
      handedOver: handed,
      stops: stops.length,
      distanceKm: Math.round(routes.reduce((t, r) => t + (r.distanceKm ?? 0), 0) * 10) / 10,
      durationMin: Math.round(routes.reduce((t, r) => t + (r.durationMin ?? 0), 0)),
      costPaise: routes.reduce((t, r) => t + (r.costPaise ?? 0), 0) || null,
      estimatedFinish: last ? new Date(last) : null,
    };
  }

  /**
   * The agent asks for their start code: the warehouse operators of the branch get an alert, and the Shift start
   * board shows "Code requested".
   */
  async requestCode(p) {
    const e = await this.db.m.Employee.findById(p.employeeId).lean();
    const shift = await this.todayShift(e._id);
    if (!shift) throw new AppError("CONFLICT", "You have no shift today.");
    if (shift.closedAt || this.dayClosed())
      throw new AppError("CONFLICT", `Today's shifts are closed (after ${DAY_CLOSE}).`);
    const att = await this.db.m.Attendance.findOne({ agentId: e._id, date: istDate() }).lean();
    if (att?.checkInAt) throw new AppError("CONFLICT", "Your shift has already started.");
    if (shift.codeRequestedAt && Date.now() - new Date(shift.codeRequestedAt).getTime() < 2 * 60_000)
      return { requestedAt: shift.codeRequestedAt, alreadyRequested: true };
    const at = new Date();
    await this.db.m.Shift.updateOne({ _id: shift._id }, { $set: { codeRequestedAt: at } });
    const ops = await this.db.m.User.find({ role: "WAREHOUSE_OPERATOR", branchId: e.branchId, status: "ACTIVE" })
      .select("_id")
      .lean();
    await this.notify.inApp(
      ops.map((u) => u._id),
      {
        kind: "ALERT",
        title: `${e.name} is at the warehouse and needs a start code`,
        body: `Shift ${shift.start} to ${shift.end}. Open Shift start and press Send start code.`,
        link: "/warehouse/shift-start",
        severity: "MEDIUM",
      },
    );
    this.rt.emit(`branch:${e.branchId}`, "shift.code", {
      type: "shift",
      id: String(e._id),
      patch: { requested: true },
    });
    return { requestedAt: at, alreadyRequested: false };
  }

  /** Ends one agent's shift (End shift button): undelivered parcels go back to slot choice as missed parcels. */
  async closeAgent(agentId) {
    const sh = await this.db.m.Shift.findOne({ agentId, date: istDate(), status: "ROSTERED", closedAt: null }).lean();
    return sh ? this.closeShift(sh) : { moved: 0 };
  }

  /** 23:00 every day: closes every shift still open, as if each agent had pressed End shift. */
  async closeDay(now = Date.now()) {
    if (!this.dayClosed(now)) return { moved: 0, skipped: "before day close" };
    const date = istDate();
    const shifts = await this.db.m.Shift.find({ date, status: "ROSTERED", closedAt: null }).lean();
    let moved = 0;
    for (const sh of shifts) moved += (await this.closeShift(sh)).moved;
    await this.db.m.Attendance.updateMany(
      { date, checkInAt: { $ne: null }, checkOutAt: null },
      { $set: { checkOutAt: new Date(), autoCheckOut: true } },
    );
    return { moved };
  }

  async closeShift(sh) {
    const date = sh.date;
    const asg = await this.db.m.Assignment.find({ agentId: sh.agentId, date, status: "ACTIVE" }).lean();
    const parcels = await this.db.m.Parcel.find({
      _id: { $in: asg.map((a) => a.parcelId).filter(Boolean) },
      status: { $in: ["ASSIGNED", "OUT_FOR_DELIVERY"] },
      deliveryDate: date,
    }).lean();
    let moved = 0;
    for (const x of parcels) {
      try {
        await this.rescheduleWithApology(x, sh.agentId);
        moved++;
      } catch (err) {
        logger.warn({ err: err.message, parcel: x.code }, "end of shift reschedule skipped a parcel");
      }
    }
    await this.db.m.Shift.updateOne({ _id: sh._id }, { $set: { closedAt: new Date() } });
    if (moved) {
      const e = await this.db.m.Employee.findById(sh.agentId).select("name branchId").lean();
      await this.notify.notifyBranch(e?.branchId, {
        kind: "ALERT",
        title: `${moved} parcel${moved === 1 ? "" : "s"} from ${e?.name ?? "an agent"} went back to the customer`,
        body: "Customers choose a new window. When they do, assign them on Dispatch, under Missed parcels.",
        link: "/branch/dispatch",
        severity: "MEDIUM",
      });
    }
    return { moved };
  }

  async rescheduleWithApology(x, agentId) {
    const tomorrow = addDays(istDate(), 1);
    await this.db.tx(async (s) => {
      if (x.reservationId) {
        const r = await this.db.m.SlotReservation.findOneAndUpdate(
          { _id: x.reservationId, status: "ACTIVE" },
          { $set: { status: "RELEASED", releasedReason: "AGENT_SHIFT_ENDED" } },
          { session: s },
        );
        if (r)
          await this.db.m.DeliverySlot.updateOne(
            { _id: r.slotId },
            { $inc: { reservedUnits: -(r.units ?? 0), version: 1 } },
            { session: s },
          );
      }
      if (x.assignmentId)
        await this.db.m.Assignment.updateOne(
          { _id: x.assignmentId },
          { $set: { status: "CANCELLED" } },
          { session: s },
        );
      const reason = "The agent's shift ended before this stop";
      if (x.status === "ASSIGNED") {
        await this.state.transition(
          { parcelId: x._id, to: "SCHEDULED", actor: SYSTEM, reason, unset: ["assignmentId"] },
          s,
        );
      } else {
        // The parcel goes back to the warehouse with the agent; this is not the customer's miss.
        await this.state.transition(
          {
            parcelId: x._id,
            to: "ATTEMPT_FAILED",
            actor: SYSTEM,
            reason,
            set: { lastFailureReason: "AGENT_SHIFT_ENDED" },
          },
          s,
        );
        await this.state.transition({ parcelId: x._id, to: "AT_HUB_AFTER_ATTEMPT", actor: SYSTEM, reason }, s);
      }
      await this.state.transition(
        {
          parcelId: x._id,
          to: "AWAITING_SLOT",
          actor: SYSTEM,
          reason,
          set: {
            earliestDate: tomorrow,
            // Missed parcels are assigned by the manager by hand (Dispatch, Missed parcels), not by auto assign.
            missed: {
              reason: "AGENT_SHIFT_ENDED",
              at: new Date(),
              agentId: agentId ?? null,
              count: (x.missed?.count ?? 0) + 1,
            },
          },
          unset: ["assignmentId", "reservationId", "deliveryDate", "window", "otp"],
        },
        s,
      );
      await this.db.m.Route.updateOne(
        { date: istDate(), "stops.parcelIds": x._id },
        { $set: { "stops.$.status": "SKIPPED" } },
        { session: s },
      );
    });
    // Sorry email with a link to choose a new day (held until a day can be booked, if none can be yet).
    const fresh = await this.db.m.Parcel.findById(x._id).lean();
    await this.scheduling
      .offerOrDefer(fresh, "missed_sorry_reschedule", { parcelCode: x.code, window: x.window })
      .catch((err) => logger.warn({ err: err.message, parcel: x.code }, "sorry email failed"));
  }
}

export class ShiftStartController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [ShiftStartService];
  }
  static {
    this.classMeta = { tags: ["warehouse"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "warehouse/shift-start",
        handler: "board",
        meta: { perm: ["handover.scan"] },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "warehouse/shift-start/:agentId/send-code",
        handler: "send",
        status: 200,
        meta: { perm: ["handover.scan"], rate: { name: "shiftCode", limit: 20, windowSec: 60 } },
        args: [{ kind: "me" }, { kind: "param", name: "agentId" }],
      },
    ];
  }
  constructor(svc) {
    this.svc = svc;
  }
  board(p) {
    return this.svc.board(p);
  }
  send(p, agentId) {
    return this.svc.sendCode(p, agentId);
  }
}
