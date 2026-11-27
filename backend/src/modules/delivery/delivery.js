import * as S from "@saarvyn/shared";
import {
  FAILURE_REASONS_NEED_PHOTO,
  GPS_MAX_DISTANCE_M,
  LOCATION_CONSENT_VERSION,
  WAIT_TIMER_MINUTES,
  haversineMeters,
  isInsideWindow,
  istDate,
  maskPhone,
} from "@saarvyn/shared";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { AuditService, DB, LocalDiskStorage, OutboxService, SettingsService } from "../../common/core.js";
import { codeHash, hmacHex } from "../../common/crypto.js";

import { AppError, forbidden } from "../../common/errors.js";
import { geo } from "../../db/schemas.js";
import { DecisionsService } from "../ai/decisions.service.js";
import { LedgerService } from "../finance/ledger.service.js";
import { NotificationsService, guestLink } from "../notifications/notifications.service.js";
import { IncidentsCore, ScanService } from "../parcels/parcels.js";
import { OtpService } from "../parcels/otp.service.js";
import { ShiftStartService } from "./shift-start.js";
import { requestFeedback } from "../feedback/feedback.js";
import { ParcelStateService } from "../parcels/state.service.js";
import { RealtimeService } from "../realtime/realtime.js";
import { config } from "../../config.js";
export class DeliveryService {
  static {
    this.inject = [
      DB,
      ParcelStateService,
      ScanService,
      IncidentsCore,
      LedgerService,
      NotificationsService,
      AuditService,
      OutboxService,
      RealtimeService,
      SettingsService,
      DecisionsService,
      LocalDiskStorage,
      OtpService,
    ];
  }
  constructor(db, state, scan, incidents, ledger, notify, audit, outbox, rt, settings, decisions, storage, otp) {
    this.otp = otp;
    this.db = db;
    this.state = state;
    this.scan = scan;
    this.incidents = incidents;
    this.ledger = ledger;
    this.notify = notify;
    this.audit = audit;
    this.outbox = outbox;
    this.rt = rt;
    this.settings = settings;
    this.decisions = decisions;
    this.storage = storage;
  }
  /**
   * Road distance to a stop from the stop before it on the same route (or from the warehouse for the first stop):
   * straight line × 1.35, the same road factor the AI uses without a road server.
   */
  legFrom(route, seq) {
    const ordered = [...(route.stops ?? [])].sort((a, b) => a.seq - b.seq);
    const i = ordered.findIndex((x) => x.seq === seq);
    const here = ordered[i]?.location?.coordinates;
    if (i < 0 || !here) return null;
    // The route line starts at the warehouse (GeoJSON LineString; older routes may store a plain list of points).
    const depot = route.geometry?.coordinates?.[0] ?? (Array.isArray(route.geometry) ? route.geometry[0] : null);
    const prev = i > 0 ? ordered[i - 1].location?.coordinates : depot;
    if (!prev) return null;
    const km = (S.haversineMeters({ lat: prev[1], lng: prev[0] }, { lat: here[1], lng: here[0] }) / 1000) * 1.35;
    return { km: Math.round(km * 10) / 10, from: i > 0 ? `stop ${ordered[i - 1].seq}` : "the warehouse" };
  }
  /** Delivery details (route, stops, customers) are shown only after the warehouse start code (simulated agents too). */
  async assertStarted(p) {
    if (p.simulated) return;
    const att = await this.db.m.Attendance.findOne({ agentId: p.employeeId, date: istDate() }).lean();
    if (!att?.checkInAt)
      throw new AppError("CONFLICT", "Start your shift first: ask the warehouse operator for your start code.");
  }
  async agent(p) {
    const e = await this.db.m.Employee.findById(p.employeeId).lean();
    if (!e) throw forbidden();
    return e;
  }
  /** /agent Today: shift, workload, cash in hand, next stop. */
  async today(p) {
    const e = await this.agent(p);
    const date = istDate();
    const [shift, att, routes, cash, pendingHandover] = await Promise.all([
      this.db.m.Shift.findOne({ agentId: e._id, date, status: "ROSTERED" }).lean(),
      this.db.m.Attendance.findOne({ agentId: e._id, date }).lean(),
      this.db.m.Route.find({ agentId: e._id, date }).sort({ run: 1 }).lean(),
      this.db.m.CodCollection.aggregate([
        { $match: { agentId: e._id, date, mode: "CASH", depositId: null } },
        { $group: { _id: null, t: { $sum: "$amountPaise" } } },
      ]),
      this.db.m.CustodyEvent.countDocuments({
        kind: "HANDOVER_OUT",
        pendingConfirmation: true,
        "toHolder.id": String(e._id),
      }),
    ]);
    const stops = routes.flatMap((r) => r.stops.map((s) => ({ ...s, routeId: String(r._id), run: r.run })));
    const pids = stops.flatMap((s) => s.parcelIds ?? []);
    const parcels = await this.db.m.Parcel.find({ _id: { $in: pids } })
      .select("units status")
      .lean();
    const units = parcels.reduce((s, x) => s + (x.units ?? 1), 0);
    const statusOf = new Map(parcels.map((x) => [String(x._id), x.status]));
    // A stop is ready when its parcels are with the agent (or it is a pickup). Parcels given to the agent after the
    // shift started are still at the warehouse until the Dispatch handover scan.
    const atWarehouse = (s) =>
      (s.parcelIds ?? []).length > 0 && (s.parcelIds ?? []).every((id) => statusOf.get(String(id)) === "ASSIGNED");
    const open = stops.filter((s) => s.status === "PENDING" || s.status === "ARRIVED");
    const next = open.find((s) => s.status === "ARRIVED" || !atWarehouse(s));
    const toCollect = open.filter(atWarehouse).reduce((n, s) => n + (s.parcelIds ?? []).length, 0);
    const lastEta = stops.reduce((m, s) => Math.max(m, s.etaEnd?.getTime() ?? 0), 0);
    const shiftEnd = shift ? S.istToUtc(date, shift.end).getTime() : 0;
    const started = !!att?.checkInAt || !!p.simulated;
    let nextStop = null;
    // Until the warehouse start code is verified, the agent sees only the size of the day, not who or where.
    if (next && started) nextStop = await this.stopView(p, next.routeId, next.seq);
    return {
      agent: {
        id: String(e._id),
        code: e.code,
        name: e.name,
        vehicle: e.vehicle,
        consent: e.locationConsent ?? null,
        consentVersion: LOCATION_CONSENT_VERSION,
      },
      shift,
      attendance: att,
      onShift: !!att?.checkInAt && !att.checkOutAt,
      started,
      ended: !!att?.checkOutAt,
      codeRequestedAt: shift?.codeRequestedAt ?? null,
      workload: {
        stops: stops.length,
        done: stops.filter((s) => ["DONE", "FAILED", "SKIPPED"].includes(s.status)).length,
        units,
        estimatedFinish: lastEta ? new Date(lastEta) : null,
        shiftEnd: shiftEnd ? new Date(shiftEnd) : null,
        overShift: !!(lastEta && shiftEnd && lastEta > shiftEnd),
        distanceKm: Math.round(routes.reduce((t, r) => t + (r.distanceKm ?? 0), 0) * 10) / 10,
        durationMin: Math.round(routes.reduce((t, r) => t + (r.durationMin ?? 0), 0)),
        costPaise: routes.reduce((t, r) => t + (r.costPaise ?? 0), 0) || null,
      },
      // The start code is sent by the warehouse operator when the agent is at the warehouse.
      startCodeSent:
        !!shift?.startCode?.sentAt && !shift.startCode.verifiedAt && shift.startCode.expiresAt > new Date(),
      cashInHandPaise: cash[0]?.t ?? 0,
      pendingHandover,
      // Parcels added to the agent's route after the shift started: they collect them at the warehouse.
      toCollect: started ? toCollect : 0,
      nextStop,
    };
  }
  /** BR-24, D-30: check in requires location consent once and current location. */
  async startShift(p, body) {
    const e = await this.agent(p);
    const date = istDate();
    const shift = await this.db.m.Shift.findOne({ agentId: e._id, date, status: "ROSTERED" }).lean();
    if (!shift) throw new AppError("CONFLICT", "You have no shift today.");
    if (body.consentVersion !== LOCATION_CONSENT_VERSION)
      throw new AppError("VALIDATION_FAILED", "Accept the current location tracking notice first.");
    if (!e.locationConsent?.granted) {
      await this.db.m.Employee.updateOne(
        { _id: e._id },
        { $set: { locationConsent: { granted: true, at: new Date(), version: body.consentVersion } } },
      );
      await this.db.m.ConsentRecord.create({
        subject: { kind: "EMPLOYEE", id: String(e._id) },
        type: "LOCATION_TRACKING",
        version: body.consentVersion,
        granted: true,
        at: new Date(),
        ip: p.ip,
      });
    }
    // Late: started after the shift's own start time (recorded, not blocked).
    const late = Date.now() > S.istToUtc(date, shift.start ?? "08:30").getTime();
    await this.db.m.Attendance.updateOne(
      { agentId: e._id, date },
      {
        $set: {
          branchId: e.branchId,
          checkInAt: new Date(),
          checkInLocation: geo(body.location.lat, body.location.lng),
          status: late ? "LATE" : "PRESENT",
        },
        $unset: { checkOutAt: "" },
      },
      { upsert: true },
    );
    await this.db.m.AgentLocation.create({
      agentId: e._id,
      branchId: e.branchId,
      at: new Date(),
      location: geo(body.location.lat, body.location.lng),
      accuracyM: body.accuracyM,
    });
    await this.outbox.emit({
      type: "agent.checked_in",
      aggregate: { kind: "employee", id: String(e._id), code: e.code },
      branchId: e.branchId,
      actor: p,
      data: { late },
    });
    return { status: late ? "LATE" : "PRESENT", checkInAt: new Date() };
  }
  async withdrawConsent(p) {
    const e = await this.agent(p);
    await this.db.m.Employee.updateOne(
      { _id: e._id },
      { $set: { locationConsent: { granted: false, at: new Date(), version: LOCATION_CONSENT_VERSION } } },
    );
    await this.db.m.ConsentRecord.create({
      subject: { kind: "EMPLOYEE", id: String(e._id) },
      type: "LOCATION_TRACKING",
      version: LOCATION_CONSENT_VERSION,
      granted: false,
      at: new Date(),
    });
    await this.notify.notifyBranch(e.branchId, {
      kind: "ALERT",
      title: `${e.name} withdrew location consent and cannot start tracked shifts`,
      link: "/branch/agents",
      severity: "MEDIUM",
    });
    return { withdrawn: true };
  }
  async endShift(p) {
    const e = await this.agent(p);
    const r = await this.db.m.Attendance.findOneAndUpdate(
      { agentId: e._id, date: istDate(), checkInAt: { $ne: null } },
      { $set: { checkOutAt: new Date() } },
      { new: true },
    );
    if (!r) throw new AppError("CONFLICT", "You have not started a shift today.");
    await this.outbox.emit({
      type: "agent.checked_out",
      aggregate: { kind: "employee", id: String(e._id), code: e.code },
      branchId: e.branchId,
      actor: p,
    });
    return { checkOutAt: r.checkOutAt };
  }
  /** Batched points, max 1 per 15 s, only during an active shift with consent (D-30). */
  async location(p, body) {
    const e = await this.agent(p);
    if (!e.locationConsent?.granted) throw new AppError("FORBIDDEN", "Location tracking needs your consent.");
    const att = await this.db.m.Attendance.findOne({ agentId: e._id, date: istDate() }).lean();
    if (!att?.checkInAt || att.checkOutAt)
      throw new AppError("CONFLICT", "Location is recorded only during an active shift.");
    const pts = [...body.points].sort((a, b) => a.at.localeCompare(b.at));
    const kept = [];
    for (const x of pts)
      if (!kept.length || Date.parse(x.at) - Date.parse(kept[kept.length - 1].at) >= 15_000) kept.push(x);
    await this.db.m.AgentLocation.insertMany(
      kept.map((x) => ({
        agentId: e._id,
        branchId: e.branchId,
        at: new Date(x.at),
        location: geo(x.lat, x.lng),
        speedKmh: x.speedKmh,
        accuracyM: x.accuracyM,
      })),
    );
    const last = kept[kept.length - 1];
    this.rt.emit([`branch:${e.branchId}`], "map.agent", {
      type: "agent",
      id: String(e._id),
      patch: { lat: last.lat, lng: last.lng, at: last.at, name: e.name },
    });
    return { stored: kept.length };
  }
  async route(p) {
    const e = await this.agent(p);
    const routes = await this.db.m.Route.find({ agentId: e._id, date: istDate() }).sort({ run: 1 }).lean();
    const pids = routes.flatMap((r) => r.stops.flatMap((s) => s.parcelIds ?? []));
    const parcels = new Map(
      (
        await this.db.m.Parcel.find({ _id: { $in: pids } })
          .select("code status window customerId pin codAmountPaise")
          .lean()
      ).map((x) => [String(x._id), x]),
    );
    const custs = new Map(
      (
        await this.db.m.Customer.find({ _id: { $in: [...parcels.values()].map((x) => x.customerId) } })
          .select("name addresses")
          .lean()
      ).map((c) => [String(c._id), c]),
    );
    return {
      routes: routes.map((r) => ({
        id: String(r._id),
        run: r.run,
        status: r.status,
        geometry: r.geometry,
        distanceKm: r.distanceKm,
        stops: r.stops.map((s) => {
          const leg = this.legFrom(r, s.seq);
          const first = parcels.get(String(s.parcelIds?.[0]));
          const c = first ? custs.get(String(first.customerId)) : null;
          return {
            ...s,
            routeId: String(r._id),
            customerFirstName: c?.name?.split(" ")[0],
            locality: c?.addresses?.[0]?.locality,
            parcelCodes: (s.parcelIds ?? []).map((x) => parcels.get(String(x))?.code),
            fromPrevKm: leg?.km ?? null,
            fromPrevLabel: leg?.from ?? null,
            codDuePaise: (s.parcelIds ?? []).reduce((t, x) => t + (parcels.get(String(x))?.codAmountPaise ?? 0), 0),
          };
        }),
      })),
    };
  }
  async routeOf(p, routeId) {
    const r = await this.db.m.Route.findById(routeId);
    if (!r || String(r.agentId) !== p.employeeId) throw new AppError("NOT_FOUND", "Stop not found.");
    return r;
  }
  /** Stop view with first name, masked phone, gate instructions, alternate recipients, parcels, COD due (02 §7). */
  async stopView(p, routeId, seq) {
    const r = await this.routeOf(p, routeId);
    const stop = r.stops.find((s) => s.seq === seq);
    if (!stop) throw new AppError("NOT_FOUND", "Stop not found.");
    const parcels = await this.db.m.Parcel.find({ _id: { $in: stop.parcelIds ?? [] } })
      .select(
        "code status class units codAmountPaise fragile customerId addressId gateInstructions alternateRecipient partnerId window",
      )
      .lean();
    const returns = await this.db.m.ReturnRequest.find({ _id: { $in: stop.returnIds ?? [] } })
      .select("code status customerId exchangeParcelId reason pickupLocation")
      .lean();
    const custId = parcels[0]?.customerId ?? returns[0]?.customerId;
    const c = custId ? await this.db.m.Customer.findById(custId).lean() : null;
    const addr = c?.addresses?.find((a) => a.id === parcels[0]?.addressId) ?? c?.addresses?.[0];
    const attempt = await this.db.m.DeliveryAttempt.findOne({ routeId: r._id, stopSeq: seq, finishedAt: null })
      .sort({ arrivedAt: -1 })
      .lean();
    const leg = this.legFrom(r, seq);
    return {
      routeId: String(r._id),
      seq,
      status: stop.status,
      fromPrevKm: leg?.km ?? null,
      fromPrevLabel: leg?.from ?? null,
      window: stop.window,
      etaStart: stop.etaStart,
      etaEnd: stop.etaEnd,
      location: stop.location ? { lat: stop.location.coordinates[1], lng: stop.location.coordinates[0] } : null,
      customer: c
        ? {
            firstName: c.name?.split(" ")[0],
            phone: c.phone ? maskPhone(c.phone) : null,
            gateInstructions: parcels[0]?.gateInstructions ?? c.preferences?.gateInstructions,
            alternateRecipients: [
              ...(c.preferences?.alternateRecipients ?? []),
              ...(parcels[0]?.alternateRecipient ? [parcels[0].alternateRecipient] : []),
            ],
          }
        : null,
      address: addr ? { line1: addr.line1, line2: addr.line2, locality: addr.locality, pin: addr.pin } : null,
      parcels: parcels.map((x) => ({
        id: String(x._id),
        code: x.code,
        status: x.status,
        class: x.class,
        units: x.units,
        codAmountPaise: x.codAmountPaise,
        fragile: x.fragile,
      })),
      returns: returns.map((x) => ({
        id: String(x._id),
        code: x.code,
        status: x.status,
        exchange: !!x.exchangeParcelId,
        reason: x.reason,
      })),
      codDuePaise: parcels.reduce((t, x) => t + (x.status === "OUT_FOR_DELIVERY" ? (x.codAmountPaise ?? 0) : 0), 0),
      attempt: attempt
        ? {
            id: String(attempt._id),
            scannedParcelIds: (attempt.scannedParcelIds ?? []).map(String),
            waitStartedAt: attempt.waitStartedAt,
            callTappedAt: attempt.callTappedAt,
            kind: attempt.kind,
          }
        : null,
    };
  }
  async arrive(p, routeId, seq, location, clientActionId) {
    const r = await this.routeOf(p, routeId);
    const stop = r.stops.find((s) => s.seq === seq);
    if (!stop) throw new AppError("NOT_FOUND", "Stop not found.");
    const open = await this.db.m.DeliveryAttempt.findOne({ routeId: r._id, stopSeq: seq, finishedAt: null }).lean();
    if (open) {
      if (clientActionId)
        await this.db.m.DeliveryAttempt.updateOne(
          { _id: open._id },
          { $addToSet: { clientActionIds: clientActionId } },
        );
      return { attemptId: String(open._id), already: true };
    }
    const parcels = await this.db.m.Parcel.find({
      _id: { $in: stop.parcelIds ?? [] },
      status: "OUT_FOR_DELIVERY",
    }).lean();
    const isPickup = !parcels.length && (stop.returnIds?.length ?? 0) > 0;
    if (!parcels.length && !isPickup)
      throw new AppError(
        "CONFLICT",
        "These parcels are still at the warehouse. Collect them there first (the operator scans them on Dispatch handover).",
      );
    const [a] = await this.db.m.DeliveryAttempt.create([
      {
        kind: isPickup ? "PICKUP" : "DELIVERY",
        parcelIds: parcels.map((x) => x._id),
        returnId: stop.returnIds?.[0],
        agentId: p.employeeId,
        branchId: r.branchId,
        routeId: r._id,
        stopSeq: seq,
        window: stop.window,
        arrivedAt: new Date(),
        arrivedLocation: location ? geo(location.lat, location.lng) : undefined,
        attemptNo: (parcels[0]?.attemptCount ?? 0) + 1,
        clientActionIds: clientActionId ? [clientActionId] : [],
        isDemo: !!r.isDemo,
      },
    ]);
    await this.db.m.Route.updateOne(
      { _id: r._id, "stops.seq": seq },
      { $set: { "stops.$.status": "ARRIVED", "stops.$.arrivedAt": new Date() } },
    );
    // The customer gets the delivery (or pickup) code now that the agent is at the door. Simulated agents do not email.
    await this.sendDoorCodes(p, parcels, isPickup ? stop.returnIds?.[0] : null);
    this.rt.emit(`branch:${r.branchId}`, "parcel.updated", {
      type: "stop",
      id: `${r._id}:${seq}`,
      patch: { status: "ARRIVED" },
    });
    // Customers see an ETA once the agent is within 3 stops (02 §7).
    const later = r.stops.filter((s) => (s.seq ?? 0) > seq && (s.seq ?? 0) <= seq + 3);
    for (const s of later) {
      const ps = await this.db.m.Parcel.find({ _id: { $in: s.parcelIds ?? [] } })
        .select("customerId")
        .lean();
      for (const x of ps)
        this.rt.emit(`customer:${x.customerId}`, "eta.updated", {
          type: "eta",
          id: String(x._id),
          patch: { eta: s.etaStart, stopsAway: (s.seq ?? 0) - seq },
        });
    }
    return { attemptId: String(a._id) };
  }
  /** Fresh codes at the door: one per parcel (any of them confirms the stop), or the return's pickup code. */
  async sendDoorCodes(p, parcels, returnId) {
    const emp = await this.db.m.Employee.findById(p.employeeId).select("name").lean();
    const agentFirstName = emp?.name?.split(" ")[0];
    const email = !p.simulated;
    for (const x of parcels) await this.otp.issue(x._id, null, { agentFirstName, email });
    if (!returnId) return;
    const r = await this.db.m.ReturnRequest.findById(returnId).lean();
    if (!r) return;
    const code = String(Math.floor(100000 + Math.random() * 900000));
    await this.db.m.ReturnRequest.updateOne(
      { _id: r._id },
      {
        $set: { "pickupCode.hash": codeHash(code, String(r._id)), "pickupCode.tries": 0 },
        $unset: { "pickupCode.lockedAt": "" },
      },
    );
    const c = r.customerId ? await this.db.m.Customer.findById(r.customerId).select("email status").lean() : null;
    if (email && c && c.status !== "DELETED")
      await this.notify.email(
        c.email,
        "pickup_code",
        { code, returnCode: r.code, agentFirstName },
        { isDemo: !!r.isDemo },
      );
  }
  async attemptOf(p, id) {
    const a = await this.db.m.DeliveryAttempt.findById(id).lean();
    if (!a || String(a.agentId) !== p.employeeId) throw new AppError("NOT_FOUND", "Attempt not found.");
    if (a.finishedAt) throw new AppError("CONFLICT", "This attempt is already finished.");
    return a;
  }
  /** Every parcel of the stop must be scanned; a wrong parcel is blocked with its stop number. */
  async scanAt(p, attemptId, body) {
    const a = await this.attemptOf(p, attemptId);
    if (body.manual && !body.manualReason)
      throw new AppError("VALIDATION_FAILED", "Say why you typed the code.", {
        fieldErrors: { manualReason: ["Required"] },
      });
    const res = await this.scan.resolve(p, "OWN", body.code, body.manual, "DELIVERY");
    const m = res.matches[0];
    if (!m) throw new AppError("NOT_FOUND", "This code is not one of your parcels.");
    if (!(a.parcelIds ?? []).map(String).includes(String(m.id))) {
      throw new AppError(
        "CONFLICT",
        m.stopSeq ? `This parcel belongs to stop ${m.stopSeq}.` : "This parcel is not part of this stop.",
        { stopSeq: m.stopSeq },
      );
    }
    const flags = body.manual ? ["MANUAL_ENTRY"] : [];
    await this.db.m.DeliveryAttempt.updateOne(
      { _id: a._id },
      { $addToSet: { scannedParcelIds: m.id, flags: { $each: flags } } },
    );
    const after = await this.db.m.DeliveryAttempt.findById(a._id).lean();
    return {
      parcel: m.code,
      scanned: after.scannedParcelIds.length,
      total: a.parcelIds.length,
      complete: after.scannedParcelIds.length >= a.parcelIds.length,
    };
  }
  async cod(p, attemptId, body) {
    const a = await this.attemptOf(p, attemptId);
    const parcels = await this.db.m.Parcel.find({ _id: { $in: a.parcelIds } }).lean();
    const due = parcels.reduce((t, x) => t + (x.codAmountPaise ?? 0), 0);
    if (!due) throw new AppError("CONFLICT", "No cash on delivery is due at this stop.");
    if (body.amountPaise !== due)
      throw new AppError("VALIDATION_FAILED", `Collect exactly ${S.formatINR(due)}.`, {
        fieldErrors: { amountPaise: [`Must be ${S.formatINR(due)}`] },
      });
    if (body.mode === "UPI_SIMULATED" && !body.upiRef)
      throw new AppError("VALIDATION_FAILED", "Enter the UPI reference.", { fieldErrors: { upiRef: ["Required"] } });
    // Collection is recorded on success inside the delivery transaction; here we keep the captured details.
    await this.db.m.DeliveryAttempt.updateOne(
      { _id: a._id },
      { $addToSet: { flags: `COD:${body.mode}:${body.amountPaise}:${body.upiRef ?? ""}` } },
    );
    return { captured: true, mode: body.mode, amountPaise: body.amountPaise };
  }
  /**
   * BR-12 delivery verification (05 §9.4): attempt + parcel + custody + COD + ledger + outbox in one transaction.
   * Checks hash, expiry, lock, assigned agent, parcel state, distance (flag if > 300 m or no GPS).
   */
  async verifyOtp(p, attemptId, body, at = new Date()) {
    const a = await this.attemptOf(p, attemptId);
    if (a.kind !== "DELIVERY") throw new AppError("CONFLICT", "Use the pickup flow for this stop.");
    const parcels = await this.db.m.Parcel.find({ _id: { $in: a.parcelIds } }).lean();
    const primary = parcels[0];
    if (!primary) throw new AppError("NOT_FOUND", "Parcel not found.");
    if (parcels.some((x) => x.status !== "OUT_FOR_DELIVERY"))
      throw new AppError("INVALID_TRANSITION", "A parcel at this stop is no longer out for delivery.");
    const asg = await this.db.m.Assignment.find({ parcelId: { $in: a.parcelIds }, status: "ACTIVE" }).lean();
    if (asg.length !== parcels.length || asg.some((x) => String(x.agentId) !== p.employeeId))
      throw new AppError("FORBIDDEN", "Only the assigned agent can deliver this parcel.");
    if ((a.scannedParcelIds ?? []).length < parcels.length)
      throw new AppError("CONFLICT", "Scan every parcel of this stop first.");
    const due = parcels.reduce((t, x) => t + (x.codAmountPaise ?? 0), 0);
    const codFlag = (a.flags ?? []).find((f) => f.startsWith("COD:"));
    if (due > 0 && !codFlag) throw new AppError("CONFLICT", `Collect ${S.formatINR(due)} before entering the OTP.`);
    const settings = await this.settings.get();
    // OTP is checked on the stop's primary parcel; combined deliveries share one stop and one OTP check (one code per parcel email).
    const fresh = await this.db.m.Parcel.findById(primary._id).lean();
    const otp = fresh.otp;
    if (!otp?.hash) throw new AppError("CONFLICT", "No OTP has been issued. Ask support to issue one.");
    if (otp.lockedAt) throw new AppError("OTP_LOCKED", "OTP locked. Call support.");
    if (otp.expiresAt && otp.expiresAt.getTime() < at.getTime())
      throw new AppError("OTP_INVALID", "This OTP has expired. Ask support to issue a new one.", { triesLeft: 0 });
    const ok = parcels.some((x) => x.otp?.hash && x.otp.hash === codeHash(body.otp, String(x._id)));
    if (!ok) {
      const tries = (otp.tries ?? 0) + 1;
      const lock = tries >= settings.otp.maxTries;
      await this.db.m.Parcel.updateOne(
        { _id: primary._id },
        { $set: { "otp.tries": tries, ...(lock ? { "otp.lockedAt": new Date() } : {}) } },
      );
      if (lock) {
        await this.incidents.open({
          type: "OTP_LOCKED",
          severity: "MEDIUM",
          branchId: primary.branchId,
          parcelId: primary._id,
          agentId: p.employeeId,
          note: `OTP locked after ${tries} wrong tries at the door.`,
          by: p,
          isDemo: !!primary.isDemo,
        });
        this.rt.emit("support", "otp.locked", {
          type: "otp.locked",
          id: String(primary._id),
          patch: { code: primary.code },
        });
        throw new AppError("OTP_LOCKED", "OTP locked. Call support.");
      }
      // The agent is not told how many tries remain.
      throw new AppError("OTP_INVALID", "That code did not match. Ask the customer to read the latest email again.");
    }
    const loc =
      body.location ??
      (a.arrivedLocation
        ? { lat: a.arrivedLocation.coordinates[1], lng: a.arrivedLocation.coordinates[0] }
        : undefined);
    const dest = primary.deliveryLocation
      ? { lat: primary.deliveryLocation.coordinates[1], lng: primary.deliveryLocation.coordinates[0] }
      : null;
    const dist = loc && dest ? Math.round(haversineMeters(loc, dest)) : undefined;
    const flags = [];
    if (dist === undefined) flags.push("NO_GPS");
    else if (dist > GPS_MAX_DISTANCE_M) flags.push("GPS_FAR");
    if ((a.flags ?? []).includes("MANUAL_ENTRY")) flags.push("MANUAL_ENTRY");
    const onTime =
      primary.deliveryDate && primary.window ? isInsideWindow(at, primary.deliveryDate, primary.window) : true;
    if (!onTime) flags.push("LATE");
    const partner = await this.db.m.Partner.findById(primary.partnerId).select("sla name").lean();
    const result = await this.db.tx(async (s) => {
      await this.db.m.DeliveryAttempt.updateOne(
        { _id: a._id },
        {
          $set: {
            finishedAt: at,
            outcome: "DELIVERED",
            receiver: body.receiver,
            otpVerifiedAt: at,
            distanceMeters: dist,
            serviceMinutes: Math.round((at.getTime() - a.arrivedAt.getTime()) / 6000) / 10,
            ...(body.photoKeys ? { photoKeys: body.photoKeys } : {}),
          },
          $addToSet: { flags: { $each: flags } },
        },
        { session: s },
      );
      for (const x of parcels) {
        await this.state.transition(
          {
            parcelId: x._id,
            to: "DELIVERED",
            actor: p,
            location: loc,
            set: { deliveredAt: at, onTime, flags: [...new Set([...(x.flags ?? []), ...flags])] },
            unset: ["otp"],
            inc: { attemptCount: 1 },
            data: { receiver: body.receiver.type, onTime, distanceMeters: dist },
          },
          s,
        );
        await this.db.m.CustodyEvent.create(
          [
            {
              parcelId: x._id,
              kind: "DELIVERED",
              fromHolder: { type: "AGENT", id: p.employeeId },
              toHolder: { type: "CUSTOMER", id: String(x.customerId) },
              scannedBy: p.userId,
              at,
              location: loc ? geo(loc.lat, loc.lng) : undefined,
            },
          ],
          { session: s },
        );
        if ((x.codAmountPaise ?? 0) > 0 && codFlag) {
          const [, mode, , ref] = codFlag.split(":");
          await this.db.m.CodCollection.create(
            [
              {
                parcelId: x._id,
                attemptId: a._id,
                agentId: p.employeeId,
                branchId: x.branchId,
                partnerId: x.partnerId,
                amountPaise: x.codAmountPaise,
                mode,
                upiRef: ref || undefined,
                collectedAt: at,
                date: istDate(at),
                isDemo: !!x.isDemo,
              },
            ],
            { session: s },
          );
        }
        await this.ledger.onDelivered(x, p.employeeId, at, s);
        if (!onTime) await this.ledger.onLate(x, at, partner?.sla?.penaltyPaise ?? undefined, s);
        await this.db.m.Assignment.updateOne(
          { parcelId: x._id, status: "ACTIVE" },
          { $set: { status: "COMPLETED" } },
          { session: s },
        );
        await this.db.m.SlotReservation.updateOne(
          { _id: x.reservationId, status: "ACTIVE" },
          { $set: { status: "CONSUMED" } },
          { session: s },
        );
      }
      await this.db.m.Customer.updateOne(
        { _id: primary.customerId },
        { $inc: { "stats.deliveries": 1, ...(!onTime ? { prioritySlotCredit: 1 } : {}) } },
        { session: s },
      );
      await this.db.m.Route.updateOne(
        { _id: a.routeId, "stops.seq": a.stopSeq },
        { $set: { "stops.$.status": "DONE", "stops.$.doneAt": at } },
        { session: s },
      );
      const c = await this.db.m.Customer.findById(primary.customerId).session(s).lean();
      if (c && c.status !== "DELETED") {
        await this.notify.email(
          c.email,
          "delivered",
          {
            parcelCode: primary.code,
            at: at.toISOString(),
            receiverName: body.receiver.type === "ALTERNATE" ? body.receiver.name : "you",
          },
          { session: s, parcelId: primary._id, isDemo: !!primary.isDemo },
        );
        if (!onTime)
          await this.notify.email(
            c.email,
            "delivery_late_apology",
            { parcelCode: primary.code },
            { session: s, parcelId: primary._id, isDemo: !!primary.isDemo },
          );
      }
      // Feedback link (5 star questions, valid 3 days). Simulated deliveries create the request without an email.
      await requestFeedback(this.db, this.notify, primary, p.employeeId, {
        session: s,
        deliveredAt: at,
        onTime,
        email: !p.simulated,
      });
      return { onTime, flags };
    });
    for (const x of parcels) await this.decisions.resolvePredictions(String(x._id), "failed", 0);
    const r = await this.db.m.Route.findById(a.routeId).lean();
    const next = r?.stops.find((st) => st.status === "PENDING");
    this.rt.emit([`branch:${primary.branchId}`, `customer:${primary.customerId}`], "parcel.updated", {
      type: "parcel",
      id: String(primary._id),
      patch: { status: "DELIVERED" },
    });
    return {
      outcome: "DELIVERED",
      deliveredAt: at,
      onTime: result.onTime,
      flags: result.flags,
      nextStop: next ? { seq: next.seq, eta: next.etaStart } : null,
    };
  }
  async waitStart(p, attemptId) {
    const a = await this.attemptOf(p, attemptId);
    if (a.waitStartedAt)
      return {
        waitStartedAt: a.waitStartedAt,
        waitUntil: new Date(a.waitStartedAt.getTime() + WAIT_TIMER_MINUTES * 60_000),
      };
    const now = new Date();
    await this.db.m.DeliveryAttempt.updateOne({ _id: a._id }, { $set: { waitStartedAt: now } });
    return { waitStartedAt: now, waitUntil: new Date(now.getTime() + WAIT_TIMER_MINUTES * 60_000) };
  }
  /** Call customer: reveals the number only while the stop is active, and logs the reveal (02 §7). */
  async call(p, attemptId) {
    const a = await this.attemptOf(p, attemptId);
    const first = a.parcelIds?.[0] ? await this.db.m.Parcel.findById(a.parcelIds[0]).lean() : null;
    const ret = !first && a.returnId ? await this.db.m.ReturnRequest.findById(a.returnId).lean() : null;
    const c = await this.db.m.Customer.findById(first?.customerId ?? ret?.customerId).lean();
    if (!c?.phone) throw new AppError("NOT_FOUND", "No phone number on file.");
    await this.db.m.DeliveryAttempt.updateOne({ _id: a._id }, { $set: { callTappedAt: new Date() } });
    await this.audit.log(p, {
      action: "customer.contact.reveal",
      object: { kind: "customer", id: String(c._id), code: c.code },
      branchId: p.branchId,
      reason: "Agent call at active stop",
    });
    return { phone: c.phone };
  }
  /** Failure (05 §9.5): attempt + parcel + outbox; unavailable needs the 10 minute wait and a call tap. */
  async fail(p, attemptId, body, at = new Date()) {
    const a = await this.attemptOf(p, attemptId);
    if (a.kind !== "DELIVERY") throw new AppError("CONFLICT", "Use the pickup failure flow for this stop.");
    if (body.reason === "CUSTOMER_UNAVAILABLE") {
      if (!a.waitStartedAt || at.getTime() - a.waitStartedAt.getTime() < WAIT_TIMER_MINUTES * 60_000)
        throw new AppError(
          "CONFLICT",
          `Wait ${WAIT_TIMER_MINUTES} minutes and try calling before marking the customer unavailable.`,
        );
      if (!a.callTappedAt) throw new AppError("CONFLICT", "Tap Call customer before marking the customer unavailable.");
    }
    if (FAILURE_REASONS_NEED_PHOTO.includes(body.reason) && !body.photoKeys?.length)
      throw new AppError("VALIDATION_FAILED", "Add a photo for this reason.", {
        fieldErrors: { photoKeys: ["Required"] },
      });
    if (body.reason === "OTHER" && !body.note)
      throw new AppError("VALIDATION_FAILED", "Describe what happened.", { fieldErrors: { note: ["Required"] } });
    const parcels = await this.db.m.Parcel.find({ _id: { $in: a.parcelIds } }).lean();
    await this.db.tx(async (s) => {
      await this.db.m.DeliveryAttempt.updateOne(
        { _id: a._id },
        {
          $set: {
            finishedAt: at,
            outcome: "FAILED",
            failureReason: body.reason,
            failureNote: body.note,
            photoKeys: body.photoKeys ?? [],
          },
        },
        { session: s },
      );
      for (const x of parcels) {
        await this.state.transition(
          {
            parcelId: x._id,
            to: "ATTEMPT_FAILED",
            actor: p,
            reason: body.reason,
            set: { lastFailureReason: body.reason },
            inc: { attemptCount: 1 },
            data: { reason: body.reason, note: body.note },
          },
          s,
        );
        await this.db.m.SlotReservation.updateOne(
          { _id: x.reservationId, status: "ACTIVE" },
          { $set: { status: "CONSUMED" } },
          { session: s },
        );
      }
      await this.db.m.Customer.updateOne(
        { _id: parcels[0]?.customerId },
        { $inc: { "stats.failures": 1 } },
        { session: s },
      );
      await this.db.m.Route.updateOne(
        { _id: a.routeId, "stops.seq": a.stopSeq },
        { $set: { "stops.$.status": "FAILED", "stops.$.doneAt": at } },
        { session: s },
      );
      const c = await this.db.m.Customer.findById(parcels[0]?.customerId).session(s).lean();
      if (c && c.status !== "DELETED")
        await this.notify.email(
          c.email,
          "attempt_failed",
          {
            parcelCode: parcels[0].code,
            reasonLabel: S.FAILURE_REASON_LABEL[body.reason].toLowerCase(),
            link: guestLink(parcels[0]._id, c._id, c.tokenVersion ?? 0),
          },
          { session: s, parcelId: parcels[0]._id, isDemo: !!parcels[0].isDemo },
        );
      if (["WRONG_ADDRESS", "REFUSED", "PARCEL_DAMAGED", "VEHICLE_BREAKDOWN", "SAFETY_ISSUE"].includes(body.reason)) {
        const type = {
          WRONG_ADDRESS: "WRONG_ADDRESS",
          REFUSED: "CUSTOMER_REJECTED",
          PARCEL_DAMAGED: "DAMAGED_AT_INTAKE",
          VEHICLE_BREAKDOWN: "VEHICLE_BREAKDOWN",
          SAFETY_ISSUE: "AGENT_UNABLE",
        }[body.reason];
        await this.incidents.open(
          {
            type,
            severity: body.reason === "SAFETY_ISSUE" || body.reason === "VEHICLE_BREAKDOWN" ? "HIGH" : "MEDIUM",
            branchId: parcels[0]?.branchId,
            parcelId: parcels[0]?._id,
            agentId: p.employeeId,
            note: body.note ?? S.FAILURE_REASON_LABEL[body.reason],
            by: p,
            evidence: { photoKeys: body.photoKeys },
            isDemo: !!parcels[0]?.isDemo,
          },
          s,
        );
      }
    });
    for (const x of parcels) await this.decisions.resolvePredictions(String(x._id), "failed", 1);
    this.rt.emit(`branch:${parcels[0]?.branchId}`, "parcel.updated", {
      type: "parcel",
      id: String(parcels[0]?._id),
      patch: { status: "ATTEMPT_FAILED" },
    });
    return { outcome: "FAILED", reason: body.reason };
  }
  /* ---------- pickups (04 §8) ---------- */
  async pickupContext(p, returnId) {
    const r = await this.db.m.ReturnRequest.findById(returnId).lean();
    if (!r) throw new AppError("NOT_FOUND", "Return not found.");
    const asg = await this.db.m.Assignment.findOne({ returnId: r._id, status: "ACTIVE" }).lean();
    if (!asg || String(asg.agentId) !== p.employeeId)
      throw new AppError("FORBIDDEN", "This pickup is not assigned to you.");
    return r;
  }
  async verifyPickupCode(p, returnId, code) {
    const r = await this.pickupContext(p, returnId);
    if (!r.pickupCode?.hash) throw new AppError("CONFLICT", "No pickup code was issued.");
    const max = (await this.settings.get()).otp.maxTries;
    if ((r.pickupCode.tries ?? 0) >= max) throw new AppError("OTP_LOCKED", "Pickup code locked. Call support.");
    if (r.pickupCode.hash !== codeHash(code, String(r._id))) {
      await this.db.m.ReturnRequest.updateOne({ _id: r._id }, { $inc: { "pickupCode.tries": 1 } });
      if ((r.pickupCode.tries ?? 0) + 1 >= max) throw new AppError("OTP_LOCKED", "Pickup code locked. Call support.");
      throw new AppError("OTP_INVALID", "That code did not match. Ask the customer to read the latest email again.");
    }
    await this.db.m.ReturnRequest.updateOne({ _id: r._id }, { $set: { "pickupCode.verifiedAt": new Date() } });
    return { verified: true };
  }
  /** Pickup completion (05 §9.8). An exchange must be picked up before the replacement delivery unlocks. */
  async completePickup(p, returnId, body) {
    const r = await this.pickupContext(p, returnId);
    if (!r.pickupCode?.verifiedAt) throw new AppError("CONFLICT", "Verify the pickup code with the customer first.");
    const norm = body.scanCode.trim().toUpperCase();
    if (norm !== r.code) throw new AppError("CONFLICT", "That label does not match this return.");
    const at = new Date();
    await this.db.tx(async (s) => {
      await this.state.transitionReturn(
        {
          returnId: r._id,
          to: "PICKED_UP",
          actor: p,
          set: { condition: body.condition, photoKeys: body.photoKeys, pickedUpAt: at },
          inc: { attemptCount: 1 },
        },
        s,
      );
      await this.db.m.CustodyEvent.create(
        [
          {
            returnId: r._id,
            parcelId: r.originalParcelId,
            kind: "RETURN_PICKED",
            fromHolder: { type: "CUSTOMER", id: String(r.customerId) },
            toHolder: { type: "AGENT", id: p.employeeId },
            scannedBy: p.userId,
            manual: body.manual,
            at,
          },
        ],
        { session: s },
      );
      await this.ledger.onReturnPicked(r, p.employeeId, at, s);
      await this.db.m.Assignment.updateOne(
        { returnId: r._id, status: "ACTIVE" },
        { $set: { status: "COMPLETED" } },
        { session: s },
      );
      await this.db.m.SlotReservation.updateOne(
        { _id: r.reservationId, status: "ACTIVE" },
        { $set: { status: "CONSUMED" } },
        { session: s },
      );
      await this.db.m.DeliveryAttempt.updateMany(
        { returnId: r._id, finishedAt: null, agentId: p.employeeId },
        { $set: { finishedAt: at, outcome: "PICKED_UP" } },
        { session: s },
      );
      const c = await this.db.m.Customer.findById(r.customerId).session(s).lean();
      const partner = await this.db.m.Partner.findById(r.partnerId).select("name").lean();
      if (c)
        await this.notify.email(
          c.email,
          "return_picked_up",
          { returnCode: r.code, partnerName: partner?.name },
          { session: s, isDemo: !!r.isDemo },
        );
      if (body.condition !== "GOOD")
        await this.incidents.open(
          {
            type: "ANOMALY",
            severity: "LOW",
            branchId: r.branchId,
            returnId: r._id,
            partnerId: r.partnerId,
            note: `Return ${r.code} picked up ${body.condition.toLowerCase().replace("_", " ")}.`,
            by: p,
            evidence: { photoKeys: body.photoKeys },
            isDemo: !!r.isDemo,
          },
          s,
        );
    });
    const routes = await this.db.m.Route.find({
      agentId: p.employeeId,
      date: istDate(),
      "stops.returnIds": r._id,
    }).lean();
    for (const route of routes) {
      const st = route.stops.find((x) => (x.returnIds ?? []).map(String).includes(String(r._id)));
      if (st && !(st.parcelIds ?? []).length)
        await this.db.m.Route.updateOne(
          { _id: route._id, "stops.seq": st.seq },
          { $set: { "stops.$.status": "DONE", "stops.$.doneAt": at } },
        );
    }
    return { status: "PICKED_UP", exchangeUnlocked: !!r.exchangeParcelId };
  }
  async failPickup(p, returnId, body) {
    const r = await this.pickupContext(p, returnId);
    const attempts = (r.attemptCount ?? 0) + 1;
    await this.db.tx(async (s) => {
      await this.state.transitionReturn(
        {
          returnId: r._id,
          to: "PICKUP_FAILED",
          actor: p,
          inc: { attemptCount: 1 },
          reason: body.reason,
          data: { note: body.note },
        },
        s,
      );
      await this.db.m.Assignment.updateOne(
        { returnId: r._id, status: "ACTIVE" },
        { $set: { status: "COMPLETED" } },
        { session: s },
      );
      await this.db.m.SlotReservation.updateOne(
        { _id: r.reservationId, status: "ACTIVE" },
        { $set: { status: "CONSUMED" } },
        { session: s },
      );
      await this.db.m.DeliveryAttempt.updateMany(
        { returnId: r._id, finishedAt: null },
        { $set: { finishedAt: new Date(), outcome: "PICKUP_FAILED", failureReason: body.reason } },
        { session: s },
      );
      // Retry rules like delivery, max 3, then CANCELLED.
      await this.state.transitionReturn(
        {
          returnId: r._id,
          to: attempts >= 3 ? "CANCELLED" : "AWAITING_SLOT",
          actor: p,
          reason: attempts >= 3 ? "Three failed pickups" : "Pickup retry",
        },
        s,
      );
    });
    return { status: attempts >= 3 ? "CANCELLED" : "AWAITING_SLOT" };
  }
  /* ---------- offline sync (04 §15) ---------- */
  sessionKey(p) {
    return hmacHex(config().JWT_SECRET, `offline:${p.userId}:${p.sessionId}`).slice(0, 32);
  }
  async sync(p, body) {
    const key = this.sessionKey(p);
    const results = [];
    for (const act of body.actions.sort((x, y) => x.occurredAt.localeCompare(y.occurredAt))) {
      const expected = hmacHex(
        key,
        `${act.clientActionId}.${act.type}.${act.occurredAt}.${JSON.stringify(act.payload)}`,
      );
      if (expected !== act.hmac) {
        results.push({
          clientActionId: act.clientActionId,
          status: "REJECTED_INVALID",
          message: "Signature check failed.",
        });
        continue;
      }
      if (await this.db.m.DeliveryAttempt.exists({ clientActionIds: act.clientActionId })) {
        results.push({ clientActionId: act.clientActionId, status: "DUPLICATE" });
        continue;
      }
      try {
        const pl = act.payload;
        // Actions queued offline after an offline arrival reference it by arriveActionId (the attempt id was unknown).
        let attemptId = pl.attemptId ? String(pl.attemptId) : "";
        if (!attemptId && pl.arriveActionId) {
          const a = await this.db.m.DeliveryAttempt.findOne({ clientActionIds: String(pl.arriveActionId) })
            .select("_id")
            .lean();
          if (!a) throw new AppError("CONFLICT", "The arrival for this action was not synced.");
          attemptId = String(a._id);
        }
        let data;
        const at = new Date(act.occurredAt);
        switch (act.type) {
          case "ARRIVE":
            data = await this.arrive(p, String(pl.routeId), Number(pl.seq), pl.location, act.clientActionId);
            break;
          case "SCAN":
            data = await this.scanAt(p, attemptId, S.attemptScanBody.parse(pl.body));
            break;
          case "COD":
            data = await this.cod(p, attemptId, S.codCollectBody.parse(pl.body));
            break;
          case "VERIFY_OTP":
            data = await this.verifyOtp(p, attemptId, S.verifyOtpBody.parse(pl.body), at);
            break;
          case "FAIL":
            data = await this.fail(p, attemptId, S.failAttemptBody.parse(pl.body), at);
            break;
          case "LOCATION":
            data = await this.location(p, S.locationBatchBody.parse(pl.body));
            break;
        }
        if (attemptId)
          await this.db.m.DeliveryAttempt.updateOne(
            { _id: attemptId },
            { $addToSet: { clientActionIds: act.clientActionId } },
          );
        results.push({ clientActionId: act.clientActionId, status: "APPLIED", data });
      } catch (e) {
        const err = e;
        const conflict = ["INVALID_TRANSITION", "CONFLICT", "FORBIDDEN", "NOT_FOUND", "OTP_LOCKED"].includes(err.code);
        results.push({
          clientActionId: act.clientActionId,
          status: conflict ? "REJECTED_CONFLICT" : "REJECTED_INVALID",
          message: err.message,
        });
      }
    }
    return { results };
  }
  async upload(p, file) {
    if (!file) throw new AppError("VALIDATION_FAILED", "Attach an image.");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype))
      throw new AppError("VALIDATION_FAILED", "Use a JPEG, PNG or WebP image.");
    if (file.size > 5 * 1024 * 1024) throw new AppError("VALIDATION_FAILED", "Images must be 5 MB or smaller.");
    // Re-encode, resize to max 1280 px and strip EXIF (including location).
    const out = await sharp(file.buffer)
      .rotate()
      .resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    const key = `proofs/${istDate()}/${p.userId}/${randomUUID()}.jpg`;
    await this.storage.put(key, out);
    return { key };
  }
  /** Proof photo download for staff (12 §3): branch scoped, never for customers or partners. */
  async proof(p, key) {
    if (!["SUPER_ADMIN", "OPS_ADMIN", "BRANCH_MANAGER", "SUPPORT_EXECUTIVE"].includes(p.role ?? "")) throw forbidden();
    const owner =
      (await this.db.m.DeliveryAttempt.findOne({ photoKeys: key }).select("branchId").lean()) ??
      (await this.db.m.ReturnRequest.findOne({ photoKeys: key }).select("branchId").lean());
    if (!owner) throw new AppError("NOT_FOUND", "File not found.");
    const scopeBranch = p.actingBranchId ?? (p.role === "BRANCH_MANAGER" ? p.branchId : undefined);
    if (scopeBranch && String(owner.branchId) !== String(scopeBranch)) throw forbidden();
    return this.storage.get(key);
  }
}
export class DeliveryController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [DeliveryService, DB, NotificationsService, ShiftStartService];
  }
  static {
    this.classMeta = { tags: ["agent"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "agent/today",
        handler: "today",
        meta: { perm: ["delivery.attempt"] },
        args: [{ kind: "me" }],
      },
      {
        method: "get",
        path: "agent/route",
        handler: "route",
        meta: { perm: ["delivery.attempt"] },
        args: [{ kind: "me" }],
      },
      {
        method: "get",
        path: "agent/stops/:routeId/:seq",
        handler: "stop",
        meta: { perm: ["delivery.attempt"] },
        args: [{ kind: "me" }, { kind: "param", name: "routeId" }, { kind: "param", name: "seq" }],
      },
      {
        method: "get",
        path: "agent/offline-key",
        handler: "key",
        meta: { perm: ["delivery.attempt"] },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "agent/shift/start",
        handler: "start",
        status: 200,
        meta: { perm: ["attendance.self"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.shiftStartBody }],
      },
      {
        method: "post",
        path: "agent/shift/request-code",
        handler: "requestCode",
        status: 200,
        meta: { perm: ["attendance.self"], rate: { name: "shiftCodeRequest", limit: 6, windowSec: 600 } },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "agent/shift/end",
        handler: "end",
        status: 200,
        meta: { perm: ["attendance.self"] },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "agent/consent/withdraw",
        handler: "withdraw",
        status: 200,
        meta: { perm: ["attendance.self"] },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "agent/location",
        handler: "location",
        status: 200,
        meta: { perm: ["delivery.attempt"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.locationBatchBody }],
      },
      {
        method: "post",
        path: "agent/stops/:routeId/:seq/arrive",
        handler: "arrive",
        status: 200,
        meta: { perm: ["delivery.attempt"], idempotent: { required: true } },
        args: [
          { kind: "me" },
          { kind: "param", name: "routeId" },
          { kind: "param", name: "seq" },
          { kind: "zbody", schema: S.arriveBody },
        ],
      },
      {
        method: "post",
        path: "agent/attempts/:id/scan",
        handler: "scanAt",
        status: 200,
        meta: { perm: ["delivery.attempt"], idempotent: { required: true } },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.attemptScanBody }],
      },
      {
        method: "post",
        path: "agent/attempts/:id/cod",
        handler: "cod",
        status: 200,
        meta: { perm: ["cod.collect"], idempotent: { required: true } },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.codCollectBody }],
      },
      {
        method: "post",
        path: "agent/attempts/:id/verify-otp",
        handler: "verify",
        status: 200,
        meta: {
          perm: ["delivery.attempt"],
          idempotent: { required: true },
          rate: { name: "otp-verify", limit: 20, windowSec: 60, by: "user" },
        },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.verifyOtpBody }],
      },
      {
        method: "post",
        path: "agent/attempts/:id/fail",
        handler: "fail",
        status: 200,
        meta: { perm: ["delivery.attempt"], idempotent: { required: true } },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.failAttemptBody }],
      },
      {
        method: "post",
        path: "agent/attempts/:id/wait",
        handler: "wait",
        status: 200,
        meta: { perm: ["delivery.attempt"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "agent/attempts/:id/call",
        handler: "call",
        status: 200,
        meta: { perm: ["delivery.attempt"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "agent/route/change-request",
        handler: "changeRequest",
        status: 200,
        meta: { perm: ["delivery.attempt"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.reasonBody }],
      },
      {
        method: "get",
        path: "agent/pickups",
        handler: "pickups",
        meta: { perm: ["return.pickup"] },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "agent/pickups/:returnId/verify-code",
        handler: "verifyCode",
        status: 200,
        meta: { perm: ["return.pickup"], idempotent: { required: true } },
        args: [{ kind: "me" }, { kind: "param", name: "returnId" }, { kind: "zbody", schema: S.pickupVerifyBody }],
      },
      {
        method: "post",
        path: "agent/pickups/:returnId/complete",
        handler: "complete",
        status: 200,
        meta: { perm: ["return.pickup"], idempotent: { required: true } },
        args: [{ kind: "me" }, { kind: "param", name: "returnId" }, { kind: "zbody", schema: S.pickupCompleteBody }],
      },
      {
        method: "post",
        path: "agent/pickups/:returnId/fail",
        handler: "failPickup",
        status: 200,
        meta: { perm: ["return.pickup"], idempotent: { required: true } },
        args: [{ kind: "me" }, { kind: "param", name: "returnId" }, { kind: "zbody", schema: S.pickupFailBody }],
      },
      {
        method: "post",
        path: "agent/sync",
        handler: "sync",
        status: 200,
        meta: { perm: ["delivery.attempt"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.syncBody }],
      },
      { method: "get", path: "agent/me", handler: "me", meta: { perm: ["attendance.self"] }, args: [{ kind: "me" }] },
      {
        method: "get",
        path: "uploads/file",
        handler: "proofFile",
        meta: { perm: ["parcel.view"] },
        args: [{ kind: "me" }, { kind: "query", name: "key" }, { kind: "res" }],
      },
      {
        method: "post",
        path: "uploads",
        handler: "upload",
        meta: {
          perm: ["upload.create"],
          upload: { field: "file", options: { limits: { fileSize: 5 * 1024 * 1024 } } },
        },
        args: [{ kind: "me" }, { kind: "file" }, { kind: "req" }],
      },
    ];
  }
  constructor(svc, db, notify, shiftStart) {
    this.svc = svc;
    this.db = db;
    this.notify = notify;
    this.shiftStart = shiftStart;
  }
  today(p) {
    return this.svc.today(p);
  }
  async route(p) {
    await this.svc.assertStarted(p);
    return this.svc.route(p);
  }
  async stop(p, routeId, seq) {
    await this.svc.assertStarted(p);
    return this.svc.stopView(p, routeId, Number(seq));
  }
  key(p) {
    return { key: this.svc.sessionKey(p) };
  }
  /** Start shift: the warehouse start code proves the agent is present; then parcels are handed over and routed. */
  async start(p, b) {
    const shift = await this.shiftStart.checkCode(p, b.code);
    const r = await this.svc.startShift(p, b);
    await this.shiftStart.consumeCode(shift);
    return { ...r, day: await this.shiftStart.handOverAll(p) };
  }
  /** End shift: check out, then undelivered parcels go back to the customer as missed parcels. */
  async end(p) {
    const r = await this.svc.endShift(p);
    const closed = await this.shiftStart.closeAgent(p.employeeId);
    return { ...r, movedToNewDay: closed.moved };
  }
  requestCode(p) {
    return this.shiftStart.requestCode(p);
  }
  withdraw(p) {
    return this.svc.withdrawConsent(p);
  }
  location(p, b) {
    return this.svc.location(p, b);
  }
  async arrive(p, routeId, seq, b) {
    await this.shiftStart.assertInShift(p);
    return this.svc.arrive(p, routeId, Number(seq), b.location);
  }
  scanAt(p, id, b) {
    return this.svc.scanAt(p, id, b);
  }
  cod(p, id, b) {
    return this.svc.cod(p, id, b);
  }
  async verify(p, id, b) {
    await this.shiftStart.assertInShift(p);
    return this.svc.verifyOtp(p, id, b);
  }
  fail(p, id, b) {
    return this.svc.fail(p, id, b);
  }
  wait(p, id) {
    return this.svc.waitStart(p, id);
  }
  call(p, id) {
    return this.svc.call(p, id);
  }
  async changeRequest(p, b) {
    const r = await this.db.m.Route.findOne({ agentId: p.employeeId, date: istDate() });
    if (!r) throw new AppError("NOT_FOUND", "No route today.");
    await this.db.m.Route.updateOne({ _id: r._id }, { $push: { changeRequests: { at: new Date(), note: b.reason } } });
    const e = await this.db.m.Employee.findById(p.employeeId).lean();
    await this.notify.notifyBranch(e?.branchId, {
      kind: "INFO",
      title: `${e?.name} asked for a route change`,
      body: b.reason,
      link: "/branch/routes",
    });
    return { sent: true };
  }
  async pickups(p) {
    await this.svc.assertStarted(p);
    const asg = await this.db.m.Assignment.find({
      agentId: p.employeeId,
      returnId: { $ne: null },
      status: { $in: ["ACTIVE", "COMPLETED"] },
      date: istDate(),
    }).lean();
    const rets = await this.db.m.ReturnRequest.find({ _id: { $in: asg.map((a) => a.returnId) } }).lean();
    const custs = new Map(
      (
        await this.db.m.Customer.find({ _id: { $in: rets.map((r) => r.customerId) } })
          .select("name phone addresses")
          .lean()
      ).map((c) => [String(c._id), c]),
    );
    return {
      items: rets.map((r) => ({
        id: String(r._id),
        code: r.code,
        status: r.status,
        window: r.window,
        reason: r.reason,
        exchange: !!r.exchangeParcelId,
        customer: {
          firstName: custs.get(String(r.customerId))?.name?.split(" ")[0],
          phone: maskPhone(custs.get(String(r.customerId))?.phone ?? ""),
        },
        address: custs.get(String(r.customerId))?.addresses?.[0] ?? null,
        codeVerified: !!r.pickupCode?.verifiedAt,
        stopSeq: asg.find((a) => String(a.returnId) === String(r._id))?.stopSeq,
      })),
    };
  }
  verifyCode(p, id, b) {
    return this.svc.verifyPickupCode(p, id, b.code);
  }
  complete(p, id, b) {
    return this.svc.completePickup(p, id, b);
  }
  failPickup(p, id, b) {
    return this.svc.failPickup(p, id, b);
  }
  sync(p, b) {
    return this.svc.sync(p, b);
  }
  async me(p) {
    const e = await this.svc.agent(p);
    const from = S.addDays(istDate(), -7);
    const [attendance, leave, done, onTime, pickups] = await Promise.all([
      this.db.m.Attendance.find({ agentId: e._id }).sort({ date: -1 }).limit(30).lean(),
      this.db.m.LeaveRequest.find({ agentId: e._id }).sort({ createdAt: -1 }).limit(10).lean(),
      this.db.m.DeliveryAttempt.countDocuments({
        agentId: e._id,
        outcome: "DELIVERED",
        finishedAt: { $gte: S.istToUtc(from, "00:00") },
      }),
      this.db.m.Parcel.countDocuments({
        status: "DELIVERED",
        onTime: true,
        deliveredAt: { $gte: S.istToUtc(from, "00:00") },
        _id: {
          $in: await this.db.m.DeliveryAttempt.distinct("parcelIds", {
            agentId: e._id,
            outcome: "DELIVERED",
            finishedAt: { $gte: S.istToUtc(from, "00:00") },
          }),
        },
      }),
      this.db.m.DeliveryAttempt.countDocuments({
        agentId: e._id,
        outcome: "PICKED_UP",
        finishedAt: { $gte: S.istToUtc(from, "00:00") },
      }),
    ]);
    const incentive = await this.db.m.LedgerEntry.aggregate([
      { $match: { agentId: e._id, kind: "COST_INCENTIVE", date: { $gte: from } } },
      { $group: { _id: null, t: { $sum: "$amountPaise" } } },
    ]);
    return {
      agent: { name: e.name, code: e.code, vehicle: e.vehicle, consent: e.locationConsent },
      attendance,
      leave,
      performance: {
        deliveriesThisWeek: done,
        onTimeRate: done ? onTime / done : null,
        pickupsThisWeek: pickups,
        incentiveEarnedPaise: -(incentive[0]?.t ?? 0),
      },
    };
  }
  async proofFile(p, key, res) {
    if (!key || key.includes("..")) throw new AppError("VALIDATION_FAILED", "Invalid file key.");
    const buf = await this.svc.proof(p, key);
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=300");
    res.send(buf);
  }
  upload(p, file, _req) {
    return this.svc.upload(p, file);
  }
}
