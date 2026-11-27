import * as S from "@saarvyn/shared";
import {
  MANUAL_FLAG_CONTEXTS,
  TERMINAL_PARCEL_STATUSES,
  classifyCode,
  classify,
  counterKey,
  incidentCode,
  istDate,
  maskPhone,
  unitsFor,
} from "@saarvyn/shared";
import bwipjs from "bwip-js";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { AuditService, CounterService, DB, OutboxService, ScopeService, SettingsService } from "../../common/core.js";

import { AppError, forbidden } from "../../common/errors.js";
import { escapeRegex, isOid, paginate } from "../../common/util.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { RealtimeService } from "../realtime/realtime.js";
import { OtpService } from "./otp.service.js";
import { ParcelStateService } from "./state.service.js";
export class IncidentsCore {
  static {
    this.inject = [DB, CounterService, OutboxService];
  }
  constructor(db, counters, outbox) {
    this.db = db;
    this.counters = counters;
    this.outbox = outbox;
  }
  /** Opens an incident (04 §10). HIGH and CRITICAL notify in real time via the incident.opened consumer. */
  async open(i, session) {
    let city = "ALL";
    if (i.branchId) {
      const b = await this.db.m.Branch.findById(i.branchId)
        .select("code")
        .session(session ?? null)
        .lean();
      if (b) city = b.code.slice(0, 3);
    }
    const year = Number(istDate().slice(0, 4));
    const seq = await this.counters.next(counterKey.incident(city, year), session);
    const due = { LOW: 72, MEDIUM: 24, HIGH: 8, CRITICAL: 2 }[i.severity];
    const [doc] = await this.db.m.Incident.create(
      [
        {
          code: incidentCode(city, year, seq),
          type: i.type,
          severity: i.severity,
          branchId: i.branchId ?? undefined,
          parcelId: i.parcelId,
          returnId: i.returnId,
          agentId: i.agentId,
          partnerId: i.partnerId,
          holdApplied: !!i.hold,
          status: "OPEN",
          dueAt: new Date(Date.now() + due * 3600_000),
          notes: [
            {
              by: i.by?.userId,
              byName: i.by?.simulated ? "Simulator" : (i.by?.name ?? "System"),
              at: new Date(),
              text: i.note,
            },
          ],
          evidence: i.evidence,
          isDemo: !!i.isDemo,
        },
      ],
      { session },
    );
    await this.outbox.emit(
      {
        type: "incident.opened",
        aggregate: { kind: "incident", id: String(doc._id), code: doc.code },
        branchId: i.branchId ?? undefined,
        partnerId: i.partnerId,
        actor: i.by,
        data: { type: i.type, severity: i.severity },
      },
      session,
    );
    return doc;
  }
}
export class ParcelsService {
  static {
    this.inject = [
      DB,
      ScopeService,
      ParcelStateService,
      AuditService,
      OtpService,
      IncidentsCore,
      SettingsService,
      NotificationsService,
      RealtimeService,
    ];
  }
  constructor(db, scope, state, audit, otp, incidents, settings, notify, rt) {
    this.db = db;
    this.scope = scope;
    this.state = state;
    this.audit = audit;
    this.otp = otp;
    this.incidents = incidents;
    this.settings = settings;
    this.notify = notify;
    this.rt = rt;
  }
  async find(idOrCode) {
    const code = idOrCode.trim().toUpperCase();
    const p = isOid(idOrCode)
      ? await this.db.m.Parcel.findById(idOrCode).lean()
      : await this.db.m.Parcel.findOne({ $or: [{ code }, { partnerTrackingId: idOrCode.trim() }] }).lean();
    if (!p) throw new AppError("NOT_FOUND", "Parcel not found.");
    return p;
  }
  async scoped(p, g, idOrCode) {
    const parcel = await this.find(idOrCode);
    await this.scope.assertIn(p, g, "parcel", parcel, "Parcel");
    return parcel;
  }
  /** Role based view (02 §7): masking for agents, no agent personal data for partners, no finance for support. */
  async view(parcel, p) {
    const [customer, partner, branch, assignment] = await Promise.all([
      this.db.m.Customer.findById(parcel.customerId).lean(),
      this.db.m.Partner.findById(parcel.partnerId).select("code name isSimulated").lean(),
      this.db.m.Branch.findById(parcel.branchId).select("code city").lean(),
      parcel.assignmentId ? this.db.m.Assignment.findById(parcel.assignmentId).lean() : null,
    ]);
    const agent = assignment
      ? await this.db.m.Employee.findById(assignment.agentId).select("name code photoInitials").lean()
      : null;
    const addr = customer?.addresses?.find((a) => a.id === parcel.addressId) ?? customer?.addresses?.[0];
    const { otp, ...rest } = parcel;
    const out = {
      ...rest,
      id: String(parcel._id),
      otpState: otp
        ? { tries: otp.tries, locked: !!otp.lockedAt, expiresAt: otp.expiresAt, issuedCount: otp.issuedCount }
        : null,
      partner,
      branch,
      address: addr
        ? { line1: addr.line1, line2: addr.line2, locality: addr.locality, city: addr.city, pin: addr.pin }
        : null,
      customer: customer
        ? {
            id: String(customer._id),
            code: customer.code,
            name: customer.name,
            phone: customer.phone ? maskPhone(customer.phone) : null,
            email: customer.email ? S.maskEmail(customer.email) : null,
            gateInstructions: customer.preferences?.gateInstructions,
            alternateRecipients: customer.preferences?.alternateRecipients,
          }
        : null,
      agent: agent
        ? { id: String(assignment.agentId), code: agent.code, name: agent.name, initials: agent.photoInitials }
        : null,
      window: parcel.window,
      windowLabel: parcel.window ? S.WINDOWS[parcel.window].label : null,
    };
    if (p.role === "DELIVERY_AGENT") {
      out.customer = customer
        ? {
            firstName: customer.name?.split(" ")[0],
            phone: customer.phone ? maskPhone(customer.phone) : null,
            gateInstructions: parcel.gateInstructions ?? customer.preferences?.gateInstructions,
            alternateRecipients: customer.preferences?.alternateRecipients,
          }
        : null;
      delete out.declaredValuePaise;
    }
    if (p.role === "PARTNER_USER" || p.kind === "PARTNER_KEY")
      out.agent = agent ? { code: agent.code, firstName: agent.name.split(" ")[0] } : null;
    if (p.role === "SUPPORT_EXECUTIVE") delete out.declaredValuePaise;
    if (p.role === "CUSTOMER" || p.kind === "GUEST") {
      out.agent = agent ? { firstName: agent.name.split(" ")[0], initials: agent.photoInitials } : null;
      out.customer = undefined;
    }
    return out;
  }
  async list(p, g, q) {
    const f = await this.scope.filter(p, g, "parcel");
    if (q.status) f.status = { $in: q.status.split(",") };
    if (q.branchId && g === "ALL" && !p.actingBranchId)
      f.branchId = isOid(q.branchId) ? q.branchId : (await this.db.m.Branch.findOne({ code: q.branchId }).lean())?._id;
    if (q.partnerId && g !== "PARTNER") f.partnerId = q.partnerId;
    if (q.date) f.deliveryDate = q.date;
    if (q.window) f.window = q.window;
    if (q.pin) f.pin = q.pin;
    if (q.flag) f.flags = q.flag;
    if (q.q) {
      const s = q.q.trim();
      const or = [{ code: s.toUpperCase() }, { partnerTrackingId: s }, { partnerOrderId: s }];
      if (/^\d{4}$/.test(s)) {
        const custs = await this.db.m.Customer.find({ phone: { $regex: `${s}$` } })
          .select("_id")
          .limit(500)
          .lean();
        or.push({ customerId: { $in: custs.map((c) => c._id) } });
      } else if (s.length >= 3) {
        const custs = await this.db.m.Customer.find({
          $or: [{ name: { $regex: escapeRegex(s), $options: "i" } }, { code: s.toUpperCase() }],
        })
          .select("_id")
          .limit(500)
          .lean();
        or.push(
          { customerId: { $in: custs.map((c) => c._id) } },
          { code: { $regex: `^${escapeRegex(s.toUpperCase())}` } },
        );
      }
      f.$or = or;
    }
    const page = await paginate(
      this.db.m.Parcel,
      f,
      { page: Number(q.page ?? 1), pageSize: Number(q.pageSize ?? 25), sort: q.sort ?? "-createdAt" },
      ["createdAt", "deliveryDate", "code", "status", "receivedAt"],
      "-otp",
    );
    const partners = new Map(
      (
        await this.db.m.Partner.find({ _id: { $in: page.items.map((i) => i.partnerId) } })
          .select("code")
          .lean()
      ).map((x) => [String(x._id), x.code]),
    );
    const branches = new Map(
      (
        await this.db.m.Branch.find({ _id: { $in: page.items.map((i) => i.branchId) } })
          .select("code")
          .lean()
      ).map((x) => [String(x._id), x.code]),
    );
    return {
      ...page,
      items: page.items.map((i) => ({
        ...i,
        id: String(i._id),
        partnerCode: partners.get(String(i.partnerId)),
        branchCode: branches.get(String(i.branchId)),
      })),
    };
  }
  async timeline(parcel, p) {
    const [events, custody, attempts, reservations, assignments, incidents, decisions] = await Promise.all([
      this.db.m.ParcelEvent.find({ parcelId: parcel._id }).sort({ at: 1 }).lean(),
      this.db.m.CustodyEvent.find({ parcelId: parcel._id }).sort({ at: 1 }).lean(),
      this.db.m.DeliveryAttempt.find({ parcelIds: parcel._id }).sort({ arrivedAt: 1 }).lean(),
      this.db.m.SlotReservation.find({ $or: [{ parcelId: parcel._id }, { parcelIds: parcel._id }] })
        .sort({ createdAt: 1 })
        .lean(),
      this.db.m.Assignment.find({ parcelId: parcel._id }).sort({ createdAt: 1 }).lean(),
      this.db.m.Incident.find({ parcelId: parcel._id }).sort({ createdAt: 1 }).lean(),
      this.db.m.AiDecision.find({ "affected.id": String(parcel._id) })
        .sort({ createdAt: 1 })
        .select("code capability title explanation applied undoneAt undoUntil fallbackUsed modelVersions createdAt")
        .lean(),
    ]);
    const agents = new Map(
      (
        await this.db.m.Employee.find({
          _id: { $in: [...assignments.map((a) => a.agentId), ...attempts.map((a) => a.agentId)] },
        })
          .select("name code")
          .lean()
      ).map((e) => [String(e._id), e]),
    );
    const partnerView = p.role === "PARTNER_USER" || p.kind === "PARTNER_KEY";
    const customerView = p.role === "CUSTOMER" || p.kind === "GUEST";
    const agentName = (id) => {
      const e = agents.get(String(id));
      if (!e) return null;
      return partnerView || customerView ? e.name.split(" ")[0] : e.name;
    };
    return {
      events: events.map((e) => ({ ...e, actor: customerView ? { kind: e.actor?.kind } : e.actor })),
      custody: customerView ? [] : custody,
      attempts: attempts.map((a) => ({
        id: String(a._id),
        kind: a.kind,
        attemptNo: a.attemptNo,
        agent: agentName(a.agentId),
        agentCode: partnerView ? agents.get(String(a.agentId))?.code : undefined,
        arrivedAt: a.arrivedAt,
        finishedAt: a.finishedAt,
        outcome: a.outcome,
        failureReason: a.failureReason,
        receiver: a.receiver,
        flags: customerView ? [] : a.flags,
        distanceMeters: customerView ? undefined : a.distanceMeters,
        location:
          a.arrivedLocation && !customerView
            ? {
                lat: S.roundCoord(a.arrivedLocation.coordinates[1], partnerView ? 100 : 1),
                lng: S.roundCoord(a.arrivedLocation.coordinates[0], partnerView ? 100 : 1),
              }
            : null,
        photos: customerView || partnerView ? (a.photoKeys?.length ?? 0) : a.photoKeys,
      })),
      reservations,
      assignments: partnerView || customerView ? [] : assignments.map((a) => ({ ...a, agent: agentName(a.agentId) })),
      incidents: customerView ? [] : incidents,
      decisions: partnerView || customerView ? [] : decisions,
    };
  }
  async correct(by, parcel, body) {
    if (by.role === "WAREHOUSE_OPERATOR" && body.address)
      throw forbidden("Warehouse operators can correct class and weight only.");
    if (TERMINAL_PARCEL_STATUSES.includes(parcel.status))
      throw new AppError("CONFLICT", "Closed parcels cannot be corrected.");
    const set = {};
    if (body.weightGrams) {
      set.weightGrams = body.weightGrams;
      const cls = classify(body.weightGrams, parcel.dims ?? []);
      if (!cls) throw new AppError("VALIDATION_FAILED", "Above 20 kg: open an overweight incident instead.");
      set.class = cls;
      set.units = unitsFor(cls);
    }
    if (body.class) {
      set.class = body.class;
      set.units = unitsFor(body.class);
    }
    if (body.address) {
      if (["OUT_FOR_DELIVERY", "ATTEMPT_FAILED"].includes(parcel.status))
        throw new AppError("CONFLICT", "The address can only change before out for delivery.");
      const pin = await this.db.m.PinCode.findOne({
        pin: body.address.pin,
        branchId: parcel.branchId,
        active: true,
      }).lean();
      if (!pin)
        throw new AppError("VALIDATION_FAILED", "The new address must be inside the same branch PIN codes (D-29).", {
          fieldErrors: { pin: ["Outside this branch"] },
        });
      set.pin = body.address.pin;
      set.deliveryLocation = pin.centroid;
      await this.db.m.Customer.updateOne(
        { _id: parcel.customerId, "addresses.id": parcel.addressId },
        {
          $set: {
            "addresses.$.line1": body.address.line1,
            "addresses.$.line2": body.address.line2,
            "addresses.$.locality": body.address.locality,
            "addresses.$.pin": body.address.pin,
            "addresses.$.location": pin.centroid,
          },
        },
      );
    }
    await this.db.m.Parcel.updateOne({ _id: parcel._id }, { $set: set });
    await this.state.note(parcel._id, "parcel.corrected", by, { ...set, reason: body.reason });
    await this.audit.log(by, {
      action: "parcel.correct",
      object: { kind: "parcel", id: String(parcel._id), code: parcel.code },
      branchId: parcel.branchId,
      before: { class: parcel.class, weightGrams: parcel.weightGrams, pin: parcel.pin },
      after: set,
      reason: body.reason,
    });
    return this.find(String(parcel._id));
  }
  async hold(by, parcel, body) {
    return this.db.tx(async (s) => {
      const updated = await this.state.transition(
        { parcelId: parcel._id, to: "ON_HOLD", actor: by, reason: body.reason },
        s,
      );
      const inc = await this.incidents.open(
        {
          type: body.incidentType ?? "ANOMALY",
          severity: "MEDIUM",
          branchId: parcel.branchId,
          parcelId: parcel._id,
          hold: true,
          note: body.reason,
          by,
          isDemo: !!parcel.isDemo,
        },
        s,
      );
      return { status: updated.status, incident: inc.code };
    });
  }
  async release(by, parcel, reason) {
    if (parcel.status !== "ON_HOLD") throw new AppError("CONFLICT", "The parcel is not on hold.");
    const updated = await this.state.transition({
      parcelId: parcel._id,
      to: parcel.statusBeforeHold,
      actor: by,
      reason,
    });
    return { status: updated.status };
  }
  async reissueOtp(by, parcel) {
    if (parcel.status !== "OUT_FOR_DELIVERY")
      throw new AppError("CONFLICT", "An OTP can only be reissued while the parcel is out for delivery.");
    await this.otp.issue(parcel._id);
    await this.state.note(parcel._id, "otp.reissued", by, { by: by.role });
    await this.audit.log(by, {
      action: "otp.reissue",
      object: { kind: "parcel", id: String(parcel._id), code: parcel.code },
      branchId: parcel.branchId,
    });
    await this.db.m.Incident.updateMany(
      { parcelId: parcel._id, type: "OTP_LOCKED", status: { $ne: "RESOLVED" } },
      {
        $set: {
          status: "RESOLVED",
          resolution: { code: "OTP_REISSUED", text: "New OTP issued", by: by.userId, at: new Date() },
        },
      },
    );
    this.rt.emit("support", "otp.locked", { type: "otp.unlocked", id: String(parcel._id), patch: {} });
    return { reissued: true, message: "A new OTP was emailed to the customer." };
  }
  /** Declare lost: SA, or BM when the toggle allows (otherwise a request SA approves). Requires MISSING open > 48 h. */
  async declareLost(by, parcel, reason) {
    const toggles = (await this.settings.get()).permissionToggles;
    const missing = await this.db.m.Incident.findOne({
      parcelId: parcel._id,
      type: { $in: ["MISSING_AT_WAREHOUSE", "MISSING_AT_HANDOVER"] },
      status: { $ne: "RESOLVED" },
    }).lean();
    if (!missing || Date.now() - (missing.createdAt?.getTime() ?? Date.now()) < 48 * 3600_000) {
      throw new AppError(
        "CONFLICT",
        "A parcel can be declared lost only after a missing incident has been open for 48 hours.",
      );
    }
    if (by.role === "BRANCH_MANAGER" && !S.bmCanMarkLost(toggles)) {
      await this.db.m.Parcel.updateOne({ _id: parcel._id }, { $set: { lostRequestedBy: by.userId } });
      await this.notify.notifyBranch(
        null,
        {
          kind: "ALERT",
          title: `Lost parcel request ${parcel.code}`,
          body: reason,
          link: `/admin/parcels/${parcel._id}`,
          severity: "HIGH",
        },
        true,
      );
      await this.audit.log(by, {
        action: "parcel.markLost.request",
        object: { kind: "parcel", id: String(parcel._id), code: parcel.code },
        branchId: parcel.branchId,
        reason,
      });
      return { requested: true, message: "Request sent to the Super Admin for approval." };
    }
    const actor = by.role === "BRANCH_MANAGER" ? by : { ...by };
    await this.state.transition({ parcelId: parcel._id, to: "LOST", actor, reason });
    await this.db.m.Incident.updateOne(
      { _id: missing._id },
      {
        $set: {
          status: "RESOLVED",
          resolution: { code: "DECLARED_LOST", text: reason, by: by.userId, at: new Date() },
        },
      },
    );
    return { lost: true };
  }
  /** Partner cancel before out for delivery: never received → CANCELLED; received → RTO_PENDING. */
  async cancel(by, parcel, reason) {
    if (["OUT_FOR_DELIVERY", "ATTEMPT_FAILED", ...TERMINAL_PARCEL_STATUSES].includes(parcel.status)) {
      throw new AppError("CONFLICT", "The parcel can no longer be cancelled.");
    }
    return this.db.tx(async (s) => {
      if (parcel.status === "COLLECTED")
        throw new AppError("CONFLICT", "The parcel is in transit to the hub. Cancel it again once it is received.");
      if (parcel.status === "MANIFESTED") {
        const u = await this.state.transition({ parcelId: parcel._id, to: "CANCELLED", actor: by, reason }, s);
        return { status: u.status };
      }
      if (parcel.status === "ASSIGNED") {
        await this.db.m.Assignment.updateMany(
          { parcelId: parcel._id, status: "ACTIVE" },
          { $set: { status: "CANCELLED" } },
          { session: s },
        );
        await this.state.transition(
          {
            parcelId: parcel._id,
            to: "SCHEDULED",
            actor: { kind: "SYSTEM", name: "System" },
            reason: "Partner cancelled",
            unset: ["assignmentId"],
          },
          s,
        );
      }
      if (parcel.reservationId) {
        const r = await this.db.m.SlotReservation.findOneAndUpdate(
          { _id: parcel.reservationId, status: "ACTIVE" },
          { $set: { status: "RELEASED", releasedReason: "PARTNER_CANCEL" } },
          { session: s },
        );
        if (r)
          await this.db.m.DeliverySlot.updateOne(
            { _id: r.slotId },
            { $inc: { reservedUnits: -(r.units ?? 0), version: 1 } },
            { session: s },
          );
      }
      const u = await this.state.transition(
        {
          parcelId: parcel._id,
          to: "RTO_PENDING",
          actor: by.kind === "PARTNER_KEY" ? by : { ...by },
          reason: reason || "Partner cancelled",
          unset: ["reservationId"],
        },
        s,
      );
      return { status: u.status };
    });
  }
  /** PDF label 100 × 150 mm with Code 128, QR, branch, PIN, window when known (03 §4). */
  async labelPdf(parcels) {
    const mm = (n) => (n * 72) / 25.4;
    const doc = new PDFDocument({ size: [mm(100), mm(150)], margin: mm(6), autoFirstPage: false });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    const done = new Promise((res) => doc.on("end", () => res(Buffer.concat(chunks))));
    for (const p of parcels) {
      const [branch, partner] = await Promise.all([
        this.db.m.Branch.findById(p.branchId).select("code city").lean(),
        this.db.m.Partner.findById(p.partnerId).select("name code").lean(),
      ]);
      const barcode = await bwipjs.toBuffer({
        bcid: "code128",
        text: p.code,
        scale: 3,
        height: 14,
        includetext: false,
      });
      const qr = await QRCode.toBuffer(p.code, { margin: 0, width: 220 });
      doc.addPage();
      doc.font("Helvetica-Bold").fontSize(16).text("SAARVYN", { continued: false });
      doc
        .font("Helvetica")
        .fontSize(9)
        .text(`${branch?.code ?? ""} · ${branch?.city ?? ""}`);
      doc.moveDown(0.5);
      doc.image(barcode, { width: mm(88), height: mm(22) });
      doc.moveDown(0.3);
      doc.font("Courier-Bold").fontSize(14).text(p.code, { align: "center" });
      doc.moveDown(0.5);
      doc
        .font("Helvetica-Bold")
        .fontSize(36)
        .text(p.pin ?? "", { align: "left" });
      doc
        .font("Helvetica")
        .fontSize(10)
        .text(
          `Class ${p.class} · ${p.units} units${p.fragile ? " · FRAGILE" : ""}${(p.codAmountPaise ?? 0) > 0 ? ` · COD ${S.formatINR(p.codAmountPaise ?? 0)}` : ""}`,
        );
      doc.text(
        p.deliveryDate && p.window
          ? `Window ${S.formatDay(p.deliveryDate)}, ${S.WINDOWS[p.window].label}`
          : "Window: to be chosen",
      );
      doc.text(`Partner: ${partner?.name ?? ""} · ${p.partnerTrackingId}`);
      doc.text(`Zone: ${p.zone ?? "unassigned"}`);
      doc.image(qr, mm(62), mm(108), { width: mm(32) });
      doc.fontSize(7).text("Simulated demonstration label", mm(6), mm(142));
      await this.db.m.Parcel.updateOne({ _id: p._id }, { $set: { labelPrintedAt: new Date() } });
    }
    doc.end();
    return done;
  }
  async moveZone(by, parcel, zone, manual) {
    const wh = await this.db.m.Warehouse.findOne({ branchId: parcel.branchId, "zones.code": zone }).lean();
    if (!wh) throw new AppError("VALIDATION_FAILED", `Zone ${zone} does not exist in this branch.`);
    await this.db.m.Parcel.updateOne({ _id: parcel._id }, { $set: { zone } });
    await this.db.m.CustodyEvent.create({
      parcelId: parcel._id,
      kind: "ZONE_MOVE",
      fromHolder: { type: "WAREHOUSE", id: parcel.zone ?? String(wh._id) },
      toHolder: { type: "WAREHOUSE", id: zone },
      scannedBy: by.userId,
      manual,
      at: new Date(),
    });
    await this.state.note(parcel._id, "parcel.zone_moved", by, { from: parcel.zone, to: zone, manual });
    return { zone };
  }
}
/** Code resolution for every scan box (04 §12). */
export class ScanService {
  static {
    this.inject = [DB, ScopeService, AuditService, IncidentsCore];
  }
  constructor(db, scope, audit, incidents) {
    this.db = db;
    this.scope = scope;
    this.audit = audit;
    this.incidents = incidents;
  }
  async resolve(p, g, raw, manual, context) {
    const { kind, code } = classifyCode(raw);
    const pf = await this.scope.filter(p, g, "parcel");
    let result;
    if (kind === "PARCEL") {
      const items = await this.db.m.Parcel.find({ ...pf, code })
        .select("code partnerId status branchId assignmentId pin class window deliveryDate zone")
        .lean();
      result = { kind: "PARCEL", manual, matches: await this.decorate(items) };
    } else if (kind === "RETURN") {
      const rf = await this.scope.filter(p, g, "return");
      const items = await this.db.m.ReturnRequest.find({ ...rf, code })
        .select("code status partnerId branchId pin")
        .lean();
      result = {
        kind: "RETURN",
        manual,
        matches: items.map((r) => ({ id: String(r._id), code: r.code, status: r.status })),
      };
    } else if (kind === "ZONE") {
      const wh = await this.db.m.Warehouse.findOne({ "zones.code": code }).lean();
      const z = wh?.zones?.find((x) => x.code === code);
      result = { kind: "ZONE", manual, matches: z ? [{ id: code, code, name: z.name, warehouse: wh?.code }] : [] };
    } else {
      const trimmed = raw.trim();
      let items = await this.db.m.Parcel.find({ ...pf, partnerTrackingId: trimmed })
        .select("code partnerId status branchId assignmentId pin class window deliveryDate zone")
        .lean();
      if (!items.length)
        items = await this.db.m.Parcel.find({ ...pf, partnerOrderId: trimmed })
          .select("code partnerId status branchId assignmentId pin class window deliveryDate zone")
          .limit(50)
          .lean();
      result = { kind: items.length ? "PARCEL" : "NONE", manual, matches: await this.decorate(items) };
    }
    if (manual && MANUAL_FLAG_CONTEXTS.includes(context))
      await this.flagManual(
        p,
        code,
        context,
        result.matches.map((m) => String(m.id)),
      );
    return result;
  }
  async decorate(items) {
    const partners = new Map(
      (
        await this.db.m.Partner.find({ _id: { $in: items.map((i) => i.partnerId) } })
          .select("code")
          .lean()
      ).map((x) => [String(x._id), x.code]),
    );
    const asg = new Map(
      (
        await this.db.m.Assignment.find({ _id: { $in: items.map((i) => i.assignmentId).filter(Boolean) } })
          .select("stopSeq agentId")
          .lean()
      ).map((a) => [String(a._id), a]),
    );
    return items.map((i) => ({
      ...i,
      id: String(i._id),
      partner: partners.get(String(i.partnerId)),
      stopSeq: i.assignmentId ? asg.get(String(i.assignmentId))?.stopSeq : undefined,
      agentId: i.assignmentId ? String(asg.get(String(i.assignmentId))?.agentId ?? "") : undefined,
    }));
  }
  /** BR-15: manual entry writes an audit flag; three in a day by one agent raise MANUAL_ENTRY_PATTERN. */
  async flagManual(p, code, context, parcelIds) {
    await this.audit.log(p, {
      action: "scan.manual",
      object: { kind: "parcel", id: parcelIds[0] ?? code, code },
      branchId: p.actingBranchId ?? p.branchId,
      flags: ["MANUAL_ENTRY"],
      reason: context,
    });
    for (const id of parcelIds) await this.db.m.Parcel.updateOne({ _id: id }, { $addToSet: { flags: "MANUAL_ENTRY" } });
    if (p.role === "DELIVERY_AGENT") {
      const since = S.istToUtc(istDate(), "00:00");
      const n = await this.db.m.AuditLog.countDocuments({
        "actor.userId": p.userId,
        action: "scan.manual",
        at: { $gte: since },
      });
      if (n === 3) {
        await this.incidents.open({
          type: "MANUAL_ENTRY_PATTERN",
          severity: "MEDIUM",
          branchId: p.branchId,
          agentId: p.employeeId,
          note: `${p.name} typed 3 codes by hand today.`,
          by: p,
        });
      }
    }
  }
}
export class ParcelsController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [ParcelsService, ScanService, DB, ScopeService];
  }
  static {
    this.classMeta = { tags: ["parcels"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "parcels",
        handler: "list",
        meta: { perm: ["parcel.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "get",
        path: "parcels/export.csv",
        handler: "export",
        meta: { perm: ["parcel.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }, { kind: "res" }],
      },
      {
        method: "get",
        path: "parcels/:id",
        handler: "get",
        meta: { perm: ["parcel.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "get",
        path: "parcels/:id/timeline",
        handler: "timeline",
        meta: { perm: ["parcel.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "scan/resolve",
        handler: "resolve",
        status: 200,
        meta: { perm: ["scan.resolve"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.scanResolveBody }],
      },
      {
        method: "get",
        path: "parcels/:id/label.pdf",
        handler: "label",
        meta: { perm: ["parcel.receiveScan"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }, { kind: "res" }],
      },
      {
        method: "get",
        path: "labels.pdf",
        handler: "labels",
        meta: { perm: ["parcel.receiveScan"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query", name: "codes" }, { kind: "res" }],
      },
      {
        method: "get",
        path: "zones/labels.pdf",
        handler: "zoneLabels",
        meta: { perm: ["parcel.receiveScan"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "res" }],
      },
      {
        method: "post",
        path: "parcels/:id/zone",
        handler: "zone",
        status: 200,
        meta: { perm: ["parcel.receiveScan"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.zoneMoveBody },
        ],
      },
      {
        method: "patch",
        path: "parcels/:id/correction",
        handler: "correct",
        meta: { perm: ["parcel.correct"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.correctionBody },
        ],
      },
      {
        method: "post",
        path: "parcels/:id/hold",
        handler: "hold",
        status: 200,
        meta: { perm: ["parcel.hold"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.holdBody }],
      },
      {
        method: "post",
        path: "parcels/:id/release",
        handler: "release",
        status: 200,
        meta: { perm: ["parcel.hold"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.reasonBody },
        ],
      },
      {
        method: "post",
        path: "parcels/:id/otp/reissue",
        handler: "reissue",
        status: 200,
        meta: { perm: ["otp.reissue"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "parcels/:id/declare-lost",
        handler: "lost",
        status: 200,
        meta: { perm: ["parcel.markLost"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.reasonBody },
        ],
      },
      {
        method: "post",
        path: "parcels/:id/cancel",
        handler: "cancel",
        status: 200,
        meta: { perm: ["parcel.cancel"], idempotent: { required: false } },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.reasonBody },
        ],
      },
    ];
  }
  constructor(svc, scan, db, scope) {
    this.svc = svc;
    this.scan = scan;
    this.db = db;
    this.scope = scope;
  }
  list(p, g, q) {
    return this.svc.list(p, g, q);
  }
  async export(p, g, q, res) {
    if (!["SUPER_ADMIN", "OPS_ADMIN", "BRANCH_MANAGER", "PARTNER_USER"].includes(p.role))
      throw forbidden("Your role cannot export.");
    const all = await this.svc.list(p, g, { ...q, page: "1", pageSize: "100" });
    const { toCsv } = await import("../../common/util.js");
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", "attachment; filename=parcels.csv");
    res.send(
      toCsv(
        all.items.map((i) => ({
          code: i.code,
          partner: i.partnerCode,
          branch: i.branchCode,
          trackingId: i.partnerTrackingId,
          status: i.status,
          class: i.class,
          pin: i.pin,
          deliveryDate: i.deliveryDate,
          window: i.window,
        })),
      ),
    );
  }
  async get(p, g, id) {
    return this.svc.view(await this.svc.scoped(p, g, id), p);
  }
  async timeline(p, g, id) {
    return this.svc.timeline(await this.svc.scoped(p, g, id), p);
  }
  resolve(p, g, b) {
    return this.scan.resolve(p, g, b.code, b.manual, b.context);
  }
  async label(p, g, id, res) {
    const parcel = await this.svc.scoped(p, g, id);
    const pdf = await this.svc.labelPdf([parcel]);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename=${parcel.code}.pdf`);
    res.send(pdf);
  }
  async labels(p, g, codes, res) {
    const list = (codes ?? "").split(",").filter(Boolean).slice(0, 100);
    if (!list.length) throw new AppError("VALIDATION_FAILED", "Give at least one parcel code.");
    const parcels = [];
    for (const c of list) parcels.push(await this.svc.scoped(p, g, c));
    res.setHeader("Content-Type", "application/pdf");
    res.send(await this.svc.labelPdf(parcels));
  }
  async zoneLabels(p, g, res) {
    const f = await this.scope.filter(p, g, "manifest");
    const wh = await this.db.m.Warehouse.findOne({ branchId: f.branchId ?? { $exists: true } }).lean();
    if (!wh) throw new AppError("NOT_FOUND", "Warehouse not found.");
    const doc = new PDFDocument({ size: "A4", margin: 36 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    const done = new Promise((r) => doc.on("end", () => r(Buffer.concat(chunks))));
    let i = 0;
    for (const z of wh.zones ?? []) {
      const img = await bwipjs.toBuffer({
        bcid: "code128",
        text: z.code,
        scale: 3,
        height: 12,
        includetext: true,
        textxalign: "center",
      });
      const x = 36 + (i % 2) * 270;
      const y = 36 + Math.floor((i % 8) / 2) * 190;
      if (i > 0 && i % 8 === 0) doc.addPage();
      doc
        .font("Helvetica-Bold")
        .fontSize(20)
        .text(z.name ?? z.code, x, y);
      doc.image(img, x, y + 30, { width: 240 });
      i++;
    }
    doc.end();
    res.setHeader("Content-Type", "application/pdf");
    res.send(await done);
  }
  async zone(p, g, id, b) {
    return this.svc.moveZone(p, await this.svc.scoped(p, g, id), b.zone, b.manual);
  }
  async correct(p, g, id, b) {
    return this.svc.correct(p, await this.svc.scoped(p, g, id), b);
  }
  async hold(p, g, id, b) {
    return this.svc.hold(p, await this.svc.scoped(p, g, id), b);
  }
  async release(p, g, id, b) {
    return this.svc.release(p, await this.svc.scoped(p, g, id), b.reason);
  }
  async reissue(p, g, id) {
    return this.svc.reissueOtp(p, await this.svc.scoped(p, g, id));
  }
  async lost(p, g, id, b) {
    return this.svc.declareLost(p, await this.svc.scoped(p, g, id), b.reason);
  }
  async cancel(p, g, id, b) {
    return this.svc.cancel(p, await this.svc.scoped(p, g, id), b.reason);
  }
}
