import * as S from "@saarvyn/shared";
import {
  CUSTOMER_INCIDENT_TYPES,
  INCIDENT_RESOLUTIONS,
  TICKET_RESPONSE_HOURS,
  WAREHOUSE_INCIDENT_TYPES,
  counterKey,
  istDate,
  ticketCode,
} from "@saarvyn/shared";
import { AuditService, CounterService, DB, ScopeService } from "../../common/core.js";

import { AppError, forbidden } from "../../common/errors.js";
import { idOr, paginate } from "../../common/util.js";
import { SieClient } from "../ai/sie.client.js";
import { DecisionsService } from "../ai/decisions.service.js";
import { EventBus } from "../events/bus.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { IncidentsCore, ParcelsService } from "../parcels/parcels.js";
import { ParcelStateService } from "../parcels/state.service.js";
import { RealtimeService } from "../realtime/realtime.js";
export class IncidentsService {
  static {
    this.inject = [
      DB,
      IncidentsCore,
      EventBus,
      SieClient,
      DecisionsService,
      NotificationsService,
      RealtimeService,
      ParcelStateService,
      AuditService,
      ScopeService,
    ];
  }
  constructor(db, core, bus, sie, decisions, notify, rt, state, audit, scope) {
    this.db = db;
    this.core = core;
    this.bus = bus;
    this.sie = sie;
    this.decisions = decisions;
    this.notify = notify;
    this.rt = rt;
    this.state = state;
    this.audit = audit;
    this.scope = scope;
  }
  onModuleInit() {
    // AI-22 recommendation on every new incident; HIGH and CRITICAL notify manager and admins in real time.
    this.bus.on("incident.opened", "incidentRecommend", async (e) => {
      const inc = await this.db.m.Incident.findById(e.aggregate.id).lean();
      if (!inc) return;
      let rec = { action: "REVIEW", text: "Review the case and choose an action." };
      let decisionId;
      try {
        const env = await this.sie.call("/exceptions/recommend", { items: [{ id: String(inc._id), type: inc.type }] });
        rec = env.decision.items[0];
        const d = await this.decisions.record({
          capability: "AI-22",
          branchId: inc.branchId,
          trigger: "EVENT",
          title: `Recommendation for ${inc.code}`,
          request: { type: inc.type },
          envelope: env,
          applied: false,
          affected: [{ kind: "incident", id: String(inc._id) }],
          isDemo: !!inc.isDemo,
        });
        decisionId = d._id;
      } catch {
        /* fallback recommendation stays */
      }
      await this.db.m.Incident.updateOne(
        { _id: inc._id },
        { $set: { aiRecommendation: { decisionId, text: rec.text, action: rec.action } } },
      );
      if (["HIGH", "CRITICAL"].includes(inc.severity)) {
        await this.notify.notifyBranch(
          inc.branchId,
          {
            kind: "ALERT",
            title: `${S.INCIDENT_TYPE_LABEL[inc.type]} ${inc.code}`,
            body: inc.notes?.[0]?.text ?? undefined,
            link: `/branch/incidents?id=${inc._id}`,
            severity: inc.severity,
          },
          true,
        );
      }
      this.rt.emit(inc.branchId ? [`branch:${inc.branchId}`, "company"] : "company", "incident.updated", {
        type: "incident",
        id: String(inc._id),
        patch: { severity: inc.severity, status: "OPEN" },
      });
    });
  }
  async list(p, g, q) {
    const f = await this.scope.filter(p, g, "incident");
    if (p.role === "SUPPORT_EXECUTIVE") f.type = { $in: CUSTOMER_INCIDENT_TYPES };
    if (q.status) f.status = { $in: q.status.split(",") };
    else f.status = { $ne: "RESOLVED" };
    if (q.status === "ALL") delete f.status;
    if (q.severity) f.severity = q.severity;
    if (q.type) f.type = q.type;
    if (q.branchId && g === "ALL") f.branchId = q.branchId;
    const page = await paginate(
      this.db.m.Incident,
      f,
      { page: Number(q.page ?? 1), pageSize: Number(q.pageSize ?? 25), sort: q.sort ?? "-createdAt" },
      ["createdAt", "severity", "dueAt"],
    );
    const branches = new Map(
      (
        await this.db.m.Branch.find({ _id: { $in: page.items.map((i) => i.branchId) } })
          .select("code")
          .lean()
      ).map((b) => [String(b._id), b.code]),
    );
    const owners = new Map(
      (
        await this.db.m.User.find({ _id: { $in: page.items.map((i) => i.ownerUserId) } })
          .select("name")
          .lean()
      ).map((u) => [String(u._id), u.name]),
    );
    return {
      ...page,
      items: page.items.map((i) => ({
        ...i,
        id: String(i._id),
        branchCode: branches.get(String(i.branchId)),
        owner: owners.get(String(i.ownerUserId)),
        ageHours: Math.round((Date.now() - (i.createdAt?.getTime() ?? Date.now())) / 3600_000),
      })),
    };
  }
  async create(p, g, b) {
    let branchId = b.branchId;
    let parcel = null;
    if (b.parcelId) {
      parcel = await this.db.m.Parcel.findOne(idOr(b.parcelId)).lean();
      if (!parcel) throw new AppError("NOT_FOUND", "Parcel not found.");
      branchId = String(parcel.branchId);
    }
    if (g !== "ALL" || p.actingBranchId) branchId = this.scope.branchOf(p) ?? branchId;
    if (parcel && String(parcel.branchId) !== branchId) throw forbidden("That parcel is outside your branch.");
    return this.db.tx(async (s) => {
      const inc = await this.core.open(
        {
          type: b.type,
          severity: b.severity,
          branchId,
          parcelId: parcel?._id,
          agentId: b.agentId ?? (p.role === "DELIVERY_AGENT" ? p.employeeId : undefined),
          hold: b.hold,
          note: b.note,
          by: p,
          isDemo: !!parcel?.isDemo,
        },
        s,
      );
      if (b.hold && parcel)
        await this.state.transition({ parcelId: parcel._id, to: "ON_HOLD", actor: p, reason: b.note }, s);
      return { id: String(inc._id), code: inc.code };
    });
  }
  async scoped(p, g, id) {
    const inc = await this.db.m.Incident.findOne(idOr(id)).lean();
    await this.scope.assertIn(p, g, "incident", inc, "Incident");
    return inc;
  }
  async patch(p, inc, b) {
    const set = {};
    if (b.status) set.status = b.status;
    if (b.ownerUserId) set.ownerUserId = b.ownerUserId;
    if (b.severity) set.severity = b.severity;
    const upd = { $set: set };
    if (b.note) upd.$push = { notes: { by: p.userId, byName: p.name, at: new Date(), text: b.note } };
    await this.db.m.Incident.updateOne({ _id: inc._id }, upd);
    await this.audit.log(p, {
      action: "incident.update",
      object: { kind: "incident", id: String(inc._id), code: inc.code },
      branchId: inc.branchId,
      before: { status: inc.status, severity: inc.severity },
      after: set,
    });
    return this.db.m.Incident.findById(inc._id).lean();
  }
  async resolve(p, inc, b) {
    if (inc.status === "RESOLVED") throw new AppError("CONFLICT", "Already resolved.");
    if (p.role === "WAREHOUSE_OPERATOR" && !WAREHOUSE_INCIDENT_TYPES.includes(inc.type))
      throw forbidden("Warehouse operators resolve warehouse incidents only.");
    if (p.role === "SUPPORT_EXECUTIVE" && !CUSTOMER_INCIDENT_TYPES.includes(inc.type))
      throw forbidden("Support resolves customer incidents only.");
    if (!INCIDENT_RESOLUTIONS[inc.type].includes(b.code))
      throw new AppError("VALIDATION_FAILED", `Choose one of: ${INCIDENT_RESOLUTIONS[inc.type].join(", ")}`);
    await this.db.tx(async (s) => {
      await this.db.m.Incident.updateOne(
        { _id: inc._id },
        { $set: { status: "RESOLVED", resolution: { code: b.code, text: b.text, by: p.userId, at: new Date() } } },
        { session: s },
      );
      if (inc.parcelId) {
        const parcel = await this.db.m.Parcel.findById(inc.parcelId).session(s).lean();
        if (parcel?.status === "ON_HOLD") {
          if (b.code === "RETURN_TO_PARTNER")
            await this.state.transition({ parcelId: parcel._id, to: "RTO_PENDING", actor: p, reason: b.text }, s);
          else if (b.release)
            await this.state.transition(
              { parcelId: parcel._id, to: parcel.statusBeforeHold, actor: p, reason: b.text },
              s,
            );
        }
      }
      if (inc.type === "COD_MISMATCH")
        await this.db.m.CodDeposit.updateMany(
          { incidentId: inc._id },
          { $set: { status: "RESOLVED" } },
          { session: s },
        );
      await this.audit.log(
        p,
        {
          action: "incident.resolve",
          object: { kind: "incident", id: String(inc._id), code: inc.code },
          branchId: inc.branchId,
          after: { code: b.code },
          reason: b.text,
        },
        s,
      );
    });
    this.rt.emit(inc.branchId ? [`branch:${inc.branchId}`, "company"] : "company", "incident.updated", {
      type: "incident",
      id: String(inc._id),
      patch: { status: "RESOLVED" },
    });
    return { status: "RESOLVED" };
  }
}
export class SupportService {
  static {
    this.inject = [
      DB,
      CounterService,
      SieClient,
      DecisionsService,
      NotificationsService,
      AuditService,
      RealtimeService,
      ParcelsService,
    ];
  }
  constructor(db, counters, sie, decisions, notify, audit, rt, parcels) {
    this.db = db;
    this.counters = counters;
    this.sie = sie;
    this.decisions = decisions;
    this.notify = notify;
    this.audit = audit;
    this.rt = rt;
    this.parcels = parcels;
  }
  async classify(text, customerName, timeline = []) {
    try {
      const env = await this.sie.call("/support/classify", { text, customerName, timeline });
      return { ...env.decision, explanation: env.explanation, envelope: env };
    } catch {
      return {
        category: "OTHER",
        priority: "NORMAL",
        draft: `Hello ${customerName},\n\nThank you for writing to us. I am looking into this now.\n\nRegards,\nSAARVYN support`,
        explanation: "Rules engine unavailable",
        envelope: null,
      };
    }
  }
  async create(p, b) {
    let parcel = b.parcelId ? await this.db.m.Parcel.findOne(idOr(b.parcelId)).lean() : null;
    if (b.parcelId && !parcel) parcel = await this.db.m.Parcel.findOne({ partnerTrackingId: b.parcelId }).lean();
    if (p.role === "CUSTOMER" && parcel && String(parcel.customerId) !== p.customerId) throw forbidden();
    if (p.role === "PARTNER_USER" && parcel && String(parcel.partnerId) !== p.partnerId) throw forbidden();
    const kind = p.role === "CUSTOMER" ? "CUSTOMER" : p.role === "PARTNER_USER" ? "PARTNER" : "SUPPORT";
    const cls = await this.classify(`${b.subject}. ${b.message}`, p.name?.split(" ")[0] ?? "there");
    const year = Number(istDate().slice(0, 4));
    const seq = await this.counters.next(counterKey.ticket(year));
    const [t] = await this.db.m.SupportTicket.create([
      {
        code: ticketCode(year, seq),
        subject: b.subject,
        createdByKind: kind,
        customerId: p.customerId ?? b.customerId ?? parcel?.customerId,
        partnerId: p.partnerId ?? (kind === "PARTNER" ? p.partnerId : undefined),
        parcelId: parcel?._id,
        category: b.category ?? cls.category,
        priority: b.priority ?? cls.priority,
        status: "OPEN",
        branchId: parcel?.branchId,
        responseDueAt: new Date(Date.now() + TICKET_RESPONSE_HOURS * 3600_000),
        messages: [{ by: p.userId, byName: p.name, byKind: kind, at: new Date(), text: b.message, internal: false }],
        aiSuggestion: { category: cls.category, priority: cls.priority, reply: cls.draft },
        isDemo: !!parcel?.isDemo,
      },
    ]);
    this.rt.emit("support", "ticket.updated", { type: "ticket", id: String(t._id), patch: { status: "OPEN" } });
    return { id: String(t._id), code: t.code };
  }
  async scopedTicket(p, g, id) {
    const t = await this.db.m.SupportTicket.findOne(idOr(id)).lean();
    if (!t) throw new AppError("NOT_FOUND", "Ticket not found.");
    if (p.role === "CUSTOMER" && String(t.customerId) !== p.customerId)
      throw new AppError("NOT_FOUND", "Ticket not found.");
    if (p.role === "PARTNER_USER" && String(t.partnerId) !== p.partnerId)
      throw new AppError("NOT_FOUND", "Ticket not found.");
    if (
      p.role === "BRANCH_MANAGER" &&
      (t.status !== "ESCALATED" || String(t.branchId) !== (p.actingBranchId ?? p.branchId))
    )
      throw new AppError("NOT_FOUND", "Ticket not found.");
    void g;
    return t;
  }
  async list(p, q) {
    const f = {};
    if (p.role === "CUSTOMER") f.customerId = p.customerId;
    else if (p.role === "PARTNER_USER") f.partnerId = p.partnerId;
    else if (p.role === "BRANCH_MANAGER" || p.actingBranchId)
      Object.assign(f, { status: "ESCALATED", branchId: p.actingBranchId ?? p.branchId });
    else if (p.role === "SUPPORT_EXECUTIVE" && p.branchId) f.branchId = p.branchId;
    if (q.status && !f.status) f.status = { $in: q.status.split(",") };
    if (q.q) f.$or = [{ code: q.q.toUpperCase() }, { subject: { $regex: q.q.replace(/[^\w\s]/g, ""), $options: "i" } }];
    const page = await paginate(
      this.db.m.SupportTicket,
      f,
      { page: Number(q.page ?? 1), pageSize: Number(q.pageSize ?? 25), sort: q.sort ?? "responseDueAt" },
      ["responseDueAt", "createdAt", "priority"],
    );
    return {
      ...page,
      items: page.items.map((t) => ({
        ...t,
        id: String(t._id),
        messages: undefined,
        lastMessage: t.messages?.[t.messages.length - 1]?.text?.slice(0, 120),
        overdue:
          t.responseDueAt && t.responseDueAt.getTime() < Date.now() && !["RESOLVED", "CLOSED"].includes(t.status),
      })),
    };
  }
  async detail(p, t) {
    const parcel = t.parcelId ? await this.db.m.Parcel.findById(t.parcelId).lean() : null;
    const timeline = parcel ? await this.parcels.timeline(parcel, p) : null;
    const customer = t.customerId
      ? await this.db.m.Customer.findById(t.customerId).select("code name phone email").lean()
      : null;
    const staff = ["SUPPORT_EXECUTIVE", "SUPER_ADMIN", "OPS_ADMIN", "BRANCH_MANAGER"].includes(p.role);
    return {
      ...t,
      id: String(t._id),
      messages: staff ? t.messages : t.messages?.filter((m) => !m.internal),
      aiSuggestion: staff ? t.aiSuggestion : undefined,
      parcel: parcel ? await this.parcels.view(parcel, p) : null,
      timeline,
      customer: customer
        ? {
            id: String(customer._id),
            code: customer.code,
            name: customer.name,
            phone: customer.phone ? S.maskPhone(customer.phone) : null,
            email: customer.email ? S.maskEmail(customer.email) : null,
          }
        : null,
    };
  }
  async message(p, t, b) {
    if (["CLOSED"].includes(t.status)) throw new AppError("CONFLICT", "This ticket is closed.");
    const staff = ["SUPPORT_EXECUTIVE", "SUPER_ADMIN", "OPS_ADMIN", "BRANCH_MANAGER"].includes(p.role);
    const byKind = staff ? "SUPPORT" : p.role === "PARTNER_USER" ? "PARTNER" : "CUSTOMER";
    const status = staff && !b.internal ? "PENDING_CUSTOMER" : !staff ? "OPEN" : t.status;
    await this.db.m.SupportTicket.updateOne(
      { _id: t._id },
      {
        $push: {
          messages: {
            by: p.userId,
            byName: p.name,
            byKind,
            at: new Date(),
            text: b.text,
            internal: staff && b.internal,
          },
        },
        $set: { status, ...(staff ? { assigneeUserId: t.assigneeUserId ?? p.userId } : {}) },
      },
    );
    if (staff && !b.internal && t.customerId) {
      const c = await this.db.m.Customer.findById(t.customerId).select("email").lean();
      const u = await this.db.m.User.findOne({ customerId: t.customerId }).select("_id").lean();
      if (u)
        await this.notify.inApp([u._id], {
          kind: "INFO",
          title: `Reply on ${t.code}`,
          link: `/app/help?ticket=${t._id}`,
        });
      void c;
    }
    this.rt.emit("support", "ticket.updated", { type: "ticket", id: String(t._id), patch: { status } });
    return { status };
  }
  async escalate(p, t, b) {
    await this.db.m.SupportTicket.updateOne(
      { _id: t._id },
      {
        $set: { status: "ESCALATED", escalatedTo: b.to },
        $push: {
          messages: {
            by: p.userId,
            byName: p.name,
            byKind: "SUPPORT",
            at: new Date(),
            text: `Escalated to ${b.to === "BRANCH_MANAGER" ? "branch manager" : "Super Admin"}: ${b.reason}`,
            internal: true,
          },
        },
      },
    );
    const recipients =
      b.to === "BRANCH_MANAGER"
        ? await this.notify.recipientsForBranch(t.branchId)
        : (await this.db.m.User.find({ role: "SUPER_ADMIN" }).select("_id").lean()).map((u) => String(u._id));
    await this.notify.inApp(recipients, {
      kind: "ALERT",
      title: `Ticket ${t.code} escalated`,
      body: b.reason,
      link: b.to === "BRANCH_MANAGER" ? `/branch/tickets?id=${t._id}` : `/support/tickets/${t._id}`,
      severity: "HIGH",
    });
    await this.audit.log(p, {
      action: "ticket.escalate",
      object: { kind: "ticket", id: String(t._id), code: t.code },
      branchId: t.branchId,
      reason: b.reason,
    });
    return { status: "ESCALATED", notified: recipients.length };
  }
  async resolve(p, t, b) {
    await this.db.m.SupportTicket.updateOne(
      { _id: t._id },
      { $set: { status: "RESOLVED", resolution: { outcome: b.outcome, text: b.text, by: p.userId, at: new Date() } } },
    );
    await this.audit.log(p, {
      action: "ticket.resolve",
      object: { kind: "ticket", id: String(t._id), code: t.code },
      branchId: t.branchId,
      after: { outcome: b.outcome },
    });
    return { status: "RESOLVED" };
  }
  async close(p, t) {
    await this.db.m.SupportTicket.updateOne(
      { _id: t._id },
      {
        $set: {
          status: "CLOSED",
          ...(t.resolution ? {} : { resolution: { outcome: "CLOSED", text: "Closed", by: p.userId, at: new Date() } }),
        },
      },
    );
    await this.audit.log(p, {
      action: "ticket.close",
      object: { kind: "ticket", id: String(t._id), code: t.code },
      branchId: t.branchId,
    });
    return { status: "CLOSED" };
  }
  async suggest(p, t) {
    const parcel = t.parcelId ? await this.db.m.Parcel.findById(t.parcelId).lean() : null;
    const tl = parcel
      ? (await this.db.m.ParcelEvent.find({ parcelId: parcel._id }).sort({ at: 1 }).lean()).map((e) => ({
          type: e.type,
          label: S.PARCEL_STATUS_LABEL[e.to ?? "MANIFESTED"],
          at: S.formatIST(e.at),
        }))
      : [];
    const cust = t.customerId ? await this.db.m.Customer.findById(t.customerId).select("name").lean() : null;
    const r = await this.classify(
      t.messages?.map((m) => m.text).join("\n") ?? "",
      cust?.name?.split(" ")[0] ?? "there",
      tl,
    );
    let decisionId;
    if (r.envelope)
      decisionId = (
        await this.decisions.record({
          capability: "AI-21",
          branchId: t.branchId,
          trigger: "USER",
          title: `Reply draft for ${t.code}`,
          request: { ticket: t.code },
          envelope: r.envelope,
          applied: false,
          isDemo: !!t.isDemo,
        })
      )._id;
    await this.db.m.SupportTicket.updateOne(
      { _id: t._id },
      { $set: { aiSuggestion: { category: r.category, priority: r.priority, reply: r.draft, decisionId } } },
    );
    void p;
    return {
      category: r.category,
      priority: r.priority,
      reply: r.draft,
      note: "Edit or approve the draft before sending.",
    };
  }
  /** Reveal full contact details (logged). Support only (02 §7). */
  async reveal(p, customerId, reason) {
    const c = await this.db.m.Customer.findOne(idOr(customerId)).lean();
    if (!c) throw new AppError("NOT_FOUND", "Customer not found.");
    await this.audit.log(p, {
      action: "customer.contact.reveal",
      object: { kind: "customer", id: String(c._id), code: c.code },
      reason,
    });
    return { name: c.name, phone: c.phone, email: c.email };
  }
  /** /support queue: tickets by priority, delayed parcels, failed today, OTP locks. */
  async queue(p) {
    const bf = p.branchId ? { branchId: p.branchId } : {};
    const today = istDate();
    const [tickets, delayed, failed, locks] = await Promise.all([
      this.db.m.SupportTicket.find({ ...bf, status: { $in: ["OPEN", "PENDING_CUSTOMER", "ESCALATED"] } })
        .sort({ priority: -1, responseDueAt: 1 })
        .limit(50)
        .select("-messages")
        .lean(),
      this.db.m.Parcel.find({
        ...bf,
        status: { $in: ["AWAITING_SLOT", "SCHEDULED", "AT_HUB_AFTER_ATTEMPT"] },
        promisedBy: { $lt: today },
      })
        .limit(30)
        .select("code status promisedBy branchId")
        .lean(),
      this.db.m.Parcel.find({ ...bf, status: "ATTEMPT_FAILED" })
        .limit(30)
        .select("code lastFailureReason branchId")
        .lean(),
      this.db.m.Parcel.find({ ...bf, "otp.lockedAt": { $ne: null }, status: "OUT_FOR_DELIVERY" })
        .limit(30)
        .select("code branchId")
        .lean(),
    ]);
    const rank = { URGENT: 4, HIGH: 3, NORMAL: 2, LOW: 1 };
    tickets.sort(
      (a, b) =>
        rank[b.priority] - rank[a.priority] || (a.responseDueAt?.getTime() ?? 0) - (b.responseDueAt?.getTime() ?? 0),
    );
    return {
      tickets: tickets.map((t) => ({ ...t, id: String(t._id) })),
      delayed,
      failedToday: failed,
      otpLocks: locks,
    };
  }
  async search(p, q) {
    const s = q.trim();
    if (s.length < 3) return { customers: [], parcels: [] };
    const bf = p.branchId ? { branchId: p.branchId } : {};
    const rx = { $regex: s.replace(/[^\w@.+\s-]/g, ""), $options: "i" };
    const customers = await this.db.m.Customer.find({
      $or: [
        { name: rx },
        { code: s.toUpperCase() },
        { email: s.toLowerCase() },
        ...(/^\d{4,}$/.test(s) ? [{ phone: { $regex: `${s}$` } }] : []),
      ],
    })
      .limit(20)
      .lean();
    const parcels = await this.db.m.Parcel.find({
      ...bf,
      $or: [
        { code: s.toUpperCase() },
        { partnerTrackingId: s },
        { partnerOrderId: s },
        { customerId: { $in: customers.map((c) => c._id) } },
      ],
    })
      .limit(50)
      .select("code status branchId customerId deliveryDate window partnerTrackingId")
      .lean();
    return {
      customers: customers.map((c) => ({
        id: String(c._id),
        code: c.code,
        name: c.name,
        phone: c.phone ? S.maskPhone(c.phone) : null,
        email: S.maskEmail(c.email),
        status: c.status,
      })),
      parcels,
    };
  }
}
export class IncidentsController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [IncidentsService, SupportService];
  }
  static {
    this.classMeta = { tags: ["incidents", "support"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "incidents",
        handler: "list",
        meta: { perm: ["incident.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "post",
        path: "incidents",
        handler: "create",
        meta: { perm: ["incident.create"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.createIncidentBody }],
      },
      {
        method: "get",
        path: "incidents/:id",
        handler: "get",
        meta: { perm: ["incident.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "patch",
        path: "incidents/:id",
        handler: "patch",
        meta: { perm: ["incident.resolve"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.patchIncidentBody },
        ],
      },
      {
        method: "post",
        path: "incidents/:id/resolve",
        handler: "resolve",
        status: 200,
        meta: { perm: ["incident.resolve"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.resolveIncidentBody },
        ],
      },
      {
        method: "get",
        path: "support/queue",
        handler: "queue",
        meta: { perm: ["ticket.handle"] },
        args: [{ kind: "me" }],
      },
      {
        method: "get",
        path: "support/search",
        handler: "search",
        meta: { perm: ["support.revealContact"] },
        args: [{ kind: "me" }, { kind: "query", name: "q" }],
      },
      {
        method: "get",
        path: "tickets",
        handler: "tickets",
        meta: { perm: ["ticket.view"] },
        args: [{ kind: "me" }, { kind: "query" }],
      },
      {
        method: "post",
        path: "tickets",
        handler: "createTicket",
        meta: { perm: ["ticket.create"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.createTicketBody }],
      },
      {
        method: "get",
        path: "tickets/:id",
        handler: "ticket",
        meta: { perm: ["ticket.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "tickets/:id/messages",
        handler: "message",
        meta: { perm: ["ticket.view"], idempotent: { required: false } },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.ticketMessageBody },
        ],
      },
      {
        method: "post",
        path: "tickets/:id/escalate",
        handler: "escalate",
        status: 200,
        meta: { perm: ["ticket.handle"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.escalateBody },
        ],
      },
      {
        method: "post",
        path: "tickets/:id/resolve",
        handler: "resolveT",
        status: 200,
        meta: { perm: ["ticket.handle"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.resolveTicketBody },
        ],
      },
      {
        method: "post",
        path: "tickets/:id/close",
        handler: "close",
        status: 200,
        meta: { perm: ["ticket.handle"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "tickets/:id/ai-suggest",
        handler: "suggest",
        status: 200,
        meta: { perm: ["ticket.handle"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "support/reveal-contact",
        handler: "reveal",
        status: 200,
        meta: { perm: ["support.revealContact"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.revealContactBody }],
      },
    ];
  }
  constructor(incidents, support) {
    this.incidents = incidents;
    this.support = support;
  }
  list(p, g, q) {
    return this.incidents.list(p, g, q);
  }
  create(p, g, b) {
    return this.incidents.create(p, g, b);
  }
  async get(p, g, id) {
    const inc = await this.incidents.scoped(p, g, id);
    return { ...inc, resolutions: INCIDENT_RESOLUTIONS[inc.type] };
  }
  async patch(p, g, id, b) {
    return this.incidents.patch(p, await this.incidents.scoped(p, g, id), b);
  }
  async resolve(p, g, id, b) {
    return this.incidents.resolve(p, await this.incidents.scoped(p, g, id), b);
  }
  queue(p) {
    return this.support.queue(p);
  }
  search(p, q) {
    return this.support.search(p, q ?? "");
  }
  tickets(p, q) {
    return this.support.list(p, q);
  }
  createTicket(p, b) {
    return this.support.create(p, b);
  }
  async ticket(p, g, id) {
    return this.support.detail(p, await this.support.scopedTicket(p, g, id));
  }
  async message(p, g, id, b) {
    return this.support.message(p, await this.support.scopedTicket(p, g, id), b);
  }
  async escalate(p, g, id, b) {
    return this.support.escalate(p, await this.support.scopedTicket(p, g, id), b);
  }
  async resolveT(p, g, id, b) {
    return this.support.resolve(p, await this.support.scopedTicket(p, g, id), b);
  }
  async close(p, g, id) {
    return this.support.close(p, await this.support.scopedTicket(p, g, id));
  }
  async suggest(p, g, id) {
    return this.support.suggest(p, await this.support.scopedTicket(p, g, id));
  }
  reveal(p, b) {
    return this.support.reveal(p, b.customerId, b.reason);
  }
}
