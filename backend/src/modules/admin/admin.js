import * as S from "@saarvyn/shared";
import { z } from "zod";
import { config } from "../../config.js";
import { AuditService, DB, ScopeService, SettingsService } from "../../common/core.js";

import { AppError } from "../../common/errors.js";
import { escapeRegex, idOr, paginate } from "../../common/util.js";
import { redis } from "../../common/redis.js";
import { SieClient } from "../ai/sie.client.js";
import { CustomersService } from "../customers/customers.js";
import { RealtimeService } from "../realtime/realtime.js";
export class AdminController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [DB, SettingsService, AuditService, ScopeService, CustomersService, SieClient, RealtimeService];
  }
  static {
    this.classMeta = { tags: ["admin"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "audit",
        handler: "audits",
        meta: { perm: ["audit.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zquery", schema: S.auditQuery }],
      },
      { method: "get", path: "settings", handler: "get", meta: { perm: ["settings.company"] }, args: [] },
      {
        method: "patch",
        path: "settings",
        handler: "patch",
        meta: { perm: ["settings.company"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.settingsPatchBody }],
      },
      {
        method: "get",
        path: "leads",
        handler: "leads",
        meta: { perm: ["partnerLead.view"] },
        args: [{ kind: "query" }],
      },
      {
        method: "patch",
        path: "leads/:id",
        handler: "lead",
        meta: { perm: ["partnerLead.view"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.leadPatchBody }],
      },
      {
        method: "get",
        path: "data-requests",
        handler: "dataRequests",
        meta: { perm: ["dataRequest.handle"] },
        args: [{ kind: "query" }],
      },
      {
        method: "patch",
        path: "data-requests/:id",
        handler: "dataRequest",
        meta: { perm: ["dataRequest.handle"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.dataRequestPatchBody }],
      },
      {
        method: "post",
        path: "data-requests/:id/erase",
        handler: "erase",
        status: 200,
        meta: { perm: ["dataRequest.handle"], reauth: "dataRequest.erasure" },
        args: [{ kind: "me" }, { kind: "param", name: "id" }],
      },
      {
        method: "get",
        path: "notifications",
        handler: "notifications",
        meta: { signedIn: true },
        args: [{ kind: "me" }, { kind: "query", name: "tab" }],
      },
      {
        method: "post",
        path: "notifications/:id/read",
        handler: "read",
        status: 200,
        meta: { signedIn: true },
        args: [{ kind: "me" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "notifications/read-all",
        handler: "readAll",
        status: 200,
        meta: { signedIn: true },
        args: [{ kind: "me" }],
      },
      {
        method: "patch",
        path: "users/me/preferences",
        handler: "prefs",
        meta: { signedIn: true },
        args: [{ kind: "me" }, { kind: "body" }],
      },
      {
        method: "get",
        path: "search",
        handler: "search",
        meta: { signedIn: true },
        args: [{ kind: "me" }, { kind: "query", name: "q" }],
      },
      { method: "get", path: "health", handler: "health", meta: { public: true }, args: [] },
      {
        method: "get",
        path: "health/deep",
        handler: "deep",
        meta: { perm: ["settings.company", "dashboard.company"] },
        args: [],
      },
    ];
  }
  constructor(db, settings, audit, scope, customers, sie, rt) {
    this.db = db;
    this.settings = settings;
    this.audit = audit;
    this.scope = scope;
    this.customers = customers;
    this.sie = sie;
    this.rt = rt;
  }
  /** Audit centre: read only; OPS cannot see finance or permission rows (02 §4). */
  async audits(p, g, q) {
    const f = await this.scope.filter(p, g, "audit");
    if (p.role === "OPS_ADMIN") f.category = "GENERAL";
    if (q.actorId) f["actor.userId"] = q.actorId;
    if (q.objectId)
      f.$or = [{ "object.id": q.objectId }, { "object.code": { $regex: escapeRegex(q.objectId.toUpperCase()) } }];
    if (q.action) f.action = { $regex: `^${escapeRegex(q.action)}` };
    if (q.branchId && g === "ALL") f.branchId = q.branchId;
    if (q.from || q.to)
      f.at = {
        ...(q.from ? { $gte: S.istToUtc(q.from, "00:00") } : {}),
        ...(q.to ? { $lt: S.istToUtc(S.addDays(q.to, 1), "00:00") } : {}),
      };
    return paginate(this.db.m.AuditLog, f, { ...q, sort: q.sort ?? "-at" }, ["at"]);
  }
  get() {
    return this.settings.get();
  }
  async patch(p, b) {
    const before = await this.settings.get();
    const after = await this.settings.patch(b);
    await this.audit.log(p, {
      action: "settings.company",
      object: { kind: "settings", id: "company" },
      before: { pricing: before.pricing, cutoffs: before.cutoffs, permissionToggles: before.permissionToggles },
      after: b,
      category: b.permissionToggles ? "PERMISSION" : b.pricing ? "FINANCE" : "GENERAL",
    });
    return after;
  }
  leads(q) {
    return paginate(this.db.m.PartnerLead, q.status ? { status: q.status } : {}, {
      page: Number(q.page ?? 1),
      pageSize: 25,
      sort: "-createdAt",
    });
  }
  async lead(p, id, b) {
    const r = await this.db.m.PartnerLead.findByIdAndUpdate(id, { $set: { status: b.status } }, { new: true }).lean();
    if (!r) throw new AppError("NOT_FOUND", "Lead not found.");
    await this.audit.log(p, { action: "lead.status", object: { kind: "lead", id }, after: b });
    return r;
  }
  dataRequests(q) {
    return paginate(
      this.db.m.DataRequest,
      q.status ? { status: q.status } : {},
      { page: Number(q.page ?? 1), pageSize: 25, sort: "dueAt" },
      ["dueAt", "createdAt"],
    );
  }
  async dataRequest(p, id, b) {
    const dr = await this.db.m.DataRequest.findOne(idOr(id)).lean();
    if (!dr) throw new AppError("NOT_FOUND", "Request not found.");
    await this.db.m.DataRequest.updateOne(
      { _id: dr._id },
      { $set: { status: b.status, notes: b.notes ?? dr.notes, handledBy: p.userId } },
    );
    await this.audit.log(p, {
      action: "dataRequest.update",
      object: { kind: "data_request", id: String(dr._id), code: dr.code },
      before: { status: dr.status },
      after: { status: b.status },
      category: "PERMISSION",
    });
    return { status: b.status };
  }
  /** Approving an erasure needs re-authentication (02 §6). */
  async erase(p, id) {
    const dr = await this.db.m.DataRequest.findOne(idOr(id)).lean();
    if (!dr || dr.type !== "ERASURE" || !dr.customerId) throw new AppError("NOT_FOUND", "Erasure request not found.");
    const r = await this.customers.erase(String(dr.customerId));
    await this.db.m.DataRequest.updateOne({ _id: dr._id }, { $set: { status: "COMPLETED", handledBy: p.userId } });
    await this.audit.log(p, {
      action: "dataRequest.erasure",
      object: { kind: "customer", id: String(dr.customerId), code: dr.code },
      category: "PERMISSION",
    });
    return r;
  }
  /* ---------- notifications and user preferences ---------- */
  async notifications(p, tab) {
    const f = { userId: p.userId };
    if (tab === "alerts") f.kind = "ALERT";
    if (tab === "ai") f.kind = "AI";
    if (tab === "mentions") f.kind = "MENTION";
    const [items, unread] = await Promise.all([
      this.db.m.Notification.find(f).sort({ createdAt: -1 }).limit(100).lean(),
      this.db.m.Notification.countDocuments({ userId: p.userId, readAt: null }),
    ]);
    return { items, unread };
  }
  async read(p, id) {
    await this.db.m.Notification.updateOne({ _id: id, userId: p.userId }, { $set: { readAt: new Date() } });
    return { ok: true };
  }
  async readAll(p) {
    const r = await this.db.m.Notification.updateMany(
      { userId: p.userId, readAt: null },
      { $set: { readAt: new Date() } },
    );
    return { marked: r.modifiedCount };
  }
  async prefs(p, body) {
    const b = z
      .object({ themePref: z.enum(S.THEME_PREFS).optional(), sidebarCollapsed: z.boolean().optional() })
      .strict()
      .parse(body);
    await this.db.m.User.updateOne({ _id: p.userId }, { $set: b });
    return b;
  }
  /** Command palette search (03 §0): parcels by any code, agents, branches, customers, tickets within scope. */
  async search(p, q = "") {
    const s = q.trim();
    if (s.length < 2) return { groups: [] };
    const rx = { $regex: escapeRegex(s), $options: "i" };
    const groups = [];
    const toggles = (await this.settings.get()).permissionToggles;
    const base = {
      SUPER_ADMIN: "/admin",
      OPS_ADMIN: "/admin",
      BRANCH_MANAGER: "/branch",
      WAREHOUSE_OPERATOR: "/warehouse",
      SUPPORT_EXECUTIVE: "/support",
      PARTNER_USER: "/partner",
      CUSTOMER: "/app",
      DELIVERY_AGENT: "/agent",
    }[p.role];
    const pg = S.grantFor(p.role, "parcel.view", toggles);
    if (pg) {
      const f = await this.scope.filter(p, pg, "parcel");
      const parcels = await this.db.m.Parcel.find({
        ...f,
        $or: [
          { code: { $regex: `^${escapeRegex(s.toUpperCase())}` } },
          { partnerTrackingId: s },
          { partnerOrderId: s },
        ],
      })
        .limit(8)
        .select("code status partnerTrackingId")
        .lean();
      const href = (id) =>
        p.role === "SUPER_ADMIN" || p.role === "OPS_ADMIN"
          ? `/admin/parcels/${id}`
          : p.role === "PARTNER_USER"
            ? `/partner/shipments?id=${id}`
            : p.role === "CUSTOMER"
              ? `/app/parcels/${id}`
              : p.role === "SUPPORT_EXECUTIVE"
                ? `/support/search?q=${s}`
                : `${base}/parcels?id=${id}`;
      groups.push({
        kind: "Parcels",
        items: parcels.map((x) => ({
          id: String(x._id),
          label: x.code,
          sub: `${S.PARCEL_STATUS_LABEL[x.status]} · ${x.partnerTrackingId}`,
          href: href(String(x._id)),
        })),
      });
    }
    const eg = S.grantFor(p.role, "employee.view", toggles);
    if (eg) {
      const f = await this.scope.filter(p, eg, "employee");
      const agents = await this.db.m.Employee.find({
        ...f,
        $or: [{ name: rx }, { code: { $regex: `^${escapeRegex(s.toUpperCase())}` } }],
      })
        .limit(6)
        .select("name code role")
        .lean();
      groups.push({
        kind: "People",
        items: agents.map((a) => ({
          id: String(a._id),
          label: a.name,
          sub: `${a.code} · ${S.ROLE_LABEL[a.role]}`,
          href: p.role === "BRANCH_MANAGER" ? `/branch/agents?id=${a._id}` : `/admin/employees?id=${a._id}`,
        })),
      });
    }
    if (S.can(p.role, "dashboard.company")) {
      const branches = await this.db.m.Branch.find({
        $or: [{ city: rx }, { code: { $regex: `^${escapeRegex(s.toUpperCase())}` } }],
      })
        .limit(6)
        .select("city code status")
        .lean();
      groups.push({
        kind: "Branches",
        items: branches.map((b) => ({
          id: String(b._id),
          label: b.city,
          sub: `${b.code} · ${b.status}`,
          href: `/admin/branches/${b._id}`,
        })),
      });
    }
    if (S.can(p.role, "support.revealContact") || p.role === "SUPER_ADMIN") {
      const custs = await this.db.m.Customer.find({ $or: [{ name: rx }, { code: s.toUpperCase() }] })
        .limit(6)
        .select("name code")
        .lean();
      groups.push({
        kind: "Customers",
        items: custs.map((c) => ({
          id: String(c._id),
          label: c.name ?? c.code,
          sub: c.code,
          href: `/support/search?q=${c.code}`,
        })),
      });
    }
    if (S.can(p.role, "ticket.view")) {
      const tf = { code: { $regex: `^${escapeRegex(s.toUpperCase())}` } };
      if (p.role === "CUSTOMER") tf.customerId = p.customerId;
      if (p.role === "PARTNER_USER") tf.partnerId = p.partnerId;
      const tickets = await this.db.m.SupportTicket.find(tf).limit(5).select("code subject").lean();
      groups.push({
        kind: "Tickets",
        items: tickets.map((t) => ({
          id: String(t._id),
          label: t.code,
          sub: t.subject ?? "",
          href:
            p.role === "SUPPORT_EXECUTIVE"
              ? `/support/tickets/${t._id}`
              : `${base}/${p.role === "CUSTOMER" ? "help" : p.role === "PARTNER_USER" ? "support" : "tickets"}?id=${t._id}`,
        })),
      });
    }
    return { groups: groups.filter((g) => g.items.length) };
  }
  /* ---------- health ---------- */
  health() {
    return { status: "ok", time: new Date().toISOString(), demoMode: config().DEMO_MODE };
  }
  async deep() {
    const out = {};
    try {
      await this.db.conn.db.admin().ping();
      const rs = await this.db.conn.db.admin().command({ replSetGetStatus: 1 });
      out.mongo = { ok: true, replicaSet: rs.set };
    } catch (e) {
      out.mongo = { ok: false, error: e.message };
    }
    try {
      out.redis = { ok: (await redis().ping()) === "PONG" };
    } catch (e) {
      out.redis = { ok: false, error: e.message };
    }
    try {
      const h = await this.sie.get("/health");
      out.sie = {
        ok: true,
        routing: h.routing,
        fallbackOnly: Object.entries(h.capabilities)
          .filter(([, v]) => v.mode === "FALLBACK_ONLY")
          .map(([k]) => k),
      };
    } catch (e) {
      out.sie = { ok: false, error: e.message };
    }
    out.outbox = { pending: await this.db.m.OutboxEvent.countDocuments({ publishedAt: null }) };
    out.email = {
      queued: await this.db.m.EmailOutbox.countDocuments({ status: "QUEUED" }),
      failed: await this.db.m.EmailOutbox.countDocuments({ status: "FAILED" }),
    };
    out.sockets = this.rt.connectedCount();
    return out;
  }
}
