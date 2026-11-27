import * as S from "@saarvyn/shared";
import { config } from "../../config.js";
import { AuditService, DB, ScopeService } from "../../common/core.js";
import { apiKeyPrefix, encrypt, randomToken, sha256 } from "../../common/crypto.js";

import { AppError, forbidden } from "../../common/errors.js";
import { isOid, mustFind } from "../../common/util.js";
import { AuthService } from "../identity/auth.service.js";

import { NotificationsService } from "../notifications/notifications.service.js";
export function newApiKey(code) {
  const random = randomToken(24)
    .replace(/[^A-Za-z0-9]/g, "")
    .padEnd(24, "x")
    .slice(0, 32);
  return `sar_live_${code}_${random}`;
}
export class PartnersService {
  static {
    this.inject = [DB, AuditService, ScopeService, AuthService, NotificationsService];
  }
  constructor(db, audit, scope, auth, notify) {
    this.db = db;
    this.audit = audit;
    this.scope = scope;
    this.auth = auth;
    this.notify = notify;
  }
  async get(p, g, id) {
    const partner = await mustFind(this.db.m.Partner, id, "Partner");
    await this.scope.assertIn(p, g, "partner", partner, "Partner");
    return partner;
  }
  view(x) {
    const { webhook, ...rest } = x;
    return {
      ...rest,
      id: String(x._id),
      webhook: {
        url: webhook?.url,
        active: !!webhook?.active,
        secretLast4: webhook?.secretLast4,
        rotating: !!(webhook?.previousValidUntil && webhook.previousValidUntil.getTime() > Date.now()),
      },
    };
  }
  async list(p, g) {
    const f = await this.scope.filter(p, g, "partner");
    const partners = await this.db.m.Partner.find(f).sort({ code: 1 }).lean();
    const month = S.istDate().slice(0, 7);
    const out = [];
    for (const x of partners) {
      const [mtd, delivered, onTime, wh] = await Promise.all([
        this.db.m.Parcel.countDocuments({
          partnerId: x._id,
          createdAt: { $gte: new Date(`${month}-01T00:00:00+05:30`) },
        }),
        this.db.m.Parcel.countDocuments({
          partnerId: x._id,
          status: "DELIVERED",
          deliveredAt: { $gte: new Date(Date.now() - 30 * 86400_000) },
        }),
        this.db.m.Parcel.countDocuments({
          partnerId: x._id,
          status: "DELIVERED",
          onTime: true,
          deliveredAt: { $gte: new Date(Date.now() - 30 * 86400_000) },
        }),
        this.db.m.WebhookDelivery.aggregate([
          { $match: { partnerId: x._id, createdAt: { $gte: new Date(Date.now() - 7 * 86400_000) } } },
          { $group: { _id: "$status", n: { $sum: 1 } } },
        ]),
      ]);
      const w = Object.fromEntries(wh.map((r) => [r._id, r.n]));
      const attempted = (w.DELIVERED ?? 0) + (w.FAILED ?? 0) + (w.DEAD ?? 0);
      out.push({
        ...this.view(x),
        parcelsMtd: mtd,
        onTimeRate: delivered ? onTime / delivered : null,
        webhookSuccess: attempted ? (w.DELIVERED ?? 0) / attempted : null,
        deadWebhooks: w.DEAD ?? 0,
      });
    }
    return { items: out };
  }
  async create(by, body) {
    if (await this.db.m.Partner.exists({ code: body.code }))
      throw new AppError("CONFLICT", `Partner code ${body.code} is already used.`);
    const branches = await Promise.all(body.branchIds.map((b) => mustFind(this.db.m.Branch, b, "Branch")));
    const [x] = await this.db.m.Partner.create([
      { ...body, branchIds: branches.map((b) => b._id), sla: body.sla ?? S.DEFAULT_PARTNER_SLA, status: "ACTIVE" },
    ]);
    await this.audit.log(by, {
      action: "partner.onboard",
      object: { kind: "partner", id: String(x._id), code: x.code },
      after: { name: x.name },
    });
    return this.view(x.toObject());
  }
  async patch(by, partner, body) {
    const set = { ...body };
    if (body.branchIds)
      set.branchIds = (await Promise.all(body.branchIds.map((b) => mustFind(this.db.m.Branch, b, "Branch")))).map(
        (b) => b._id,
      );
    await this.db.m.Partner.updateOne({ _id: partner._id }, { $set: set });
    await this.audit.log(by, {
      action: "partner.edit",
      object: { kind: "partner", id: String(partner._id), code: partner.code },
      before: { sla: partner.sla, status: partner.status },
      after: body,
    });
    return this.view(await this.db.m.Partner.findById(partner._id).lean());
  }
  /** Full key shown once; only the sha256 hash is stored (12 §3). */
  async createKey(by, partner, name) {
    const key = newApiKey(partner.code);
    const [rec] = await this.db.m.PartnerApiKey.create([
      { partnerId: partner._id, prefix: apiKeyPrefix(key), hash: sha256(key), name, createdBy: by.userId },
    ]);
    await this.audit.log(by, {
      action: "partner.apiKey.create",
      object: { kind: "partner", id: String(partner._id), code: partner.code },
      after: { prefix: rec.prefix, name },
      category: "PERMISSION",
    });
    return { id: String(rec._id), key, prefix: rec.prefix, name, createdAt: rec.createdAt };
  }
  async revokeKey(by, partner, keyId) {
    const r = await this.db.m.PartnerApiKey.findOneAndUpdate(
      { _id: keyId, partnerId: partner._id, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { new: true },
    );
    if (!r) throw new AppError("NOT_FOUND", "API key not found.");
    await this.audit.log(by, {
      action: "partner.apiKey.revoke",
      object: { kind: "partner", id: String(partner._id), code: partner.code },
      before: { prefix: r.prefix },
      category: "PERMISSION",
    });
    return { revoked: true };
  }
  async setWebhook(by, partner, body) {
    const set = { "webhook.url": body.url, "webhook.active": body.active };
    let secret;
    if (!partner.webhook?.secretEnc) {
      secret = `whsec_${randomToken(24)}`;
      Object.assign(set, {
        "webhook.secretEnc": encrypt(secret),
        "webhook.secretHash": sha256(secret),
        "webhook.secretLast4": secret.slice(-4),
      });
    }
    await this.db.m.Partner.updateOne({ _id: partner._id }, { $set: set });
    await this.audit.log(by, {
      action: "partner.webhook.set",
      object: { kind: "partner", id: String(partner._id), code: partner.code },
      before: { url: partner.webhook?.url },
      after: { url: body.url, active: body.active },
    });
    return { url: body.url, active: body.active, secret };
  }
  /** Rotation keeps the old secret valid for 24 h. */
  async rotateSecret(by, partner) {
    const secret = `whsec_${randomToken(24)}`;
    await this.db.m.Partner.updateOne(
      { _id: partner._id },
      {
        $set: {
          "webhook.previousSecretEnc": partner.webhook?.secretEnc,
          "webhook.previousValidUntil": new Date(Date.now() + 24 * 3600_000),
          "webhook.secretEnc": encrypt(secret),
          "webhook.secretHash": sha256(secret),
          "webhook.secretLast4": secret.slice(-4),
        },
      },
    );
    await this.audit.log(by, {
      action: "partner.webhook.rotate",
      object: { kind: "partner", id: String(partner._id), code: partner.code },
      category: "PERMISSION",
    });
    return { secret, previousValidUntil: new Date(Date.now() + 24 * 3600_000) };
  }
  async inviteUser(by, partner, body) {
    if (await this.db.m.User.exists({ email: body.email }))
      throw new AppError("CONFLICT", "An account with this email already exists.", {
        fieldErrors: { email: ["Already in use"] },
      });
    const base = body.email
      .split("@")[0]
      .toLowerCase()
      .replace(/[^a-z0-9.]/g, "");
    let username = base;
    for (let i = 1; await this.db.m.User.exists({ username }); i++) username = `${base}${i}`;
    const [u] = await this.db.m.User.create([
      {
        username,
        name: body.name,
        email: body.email,
        phone: body.phone,
        role: "PARTNER_USER",
        status: "INVITED",
        partnerId: partner._id,
      },
    ]);
    const token = await this.auth.issueToken("INVITE", u._id, 72 * 3600_000);
    await this.notify.email(body.email, "partner_user_invite", {
      partnerName: partner.name,
      link: `${config().WEB_ORIGIN}/invite/${token}`,
    });
    await this.audit.log(by, {
      action: "partner.user.invite",
      object: { kind: "user", id: String(u._id) },
      after: { partner: partner.code },
      category: "PERMISSION",
    });
    return { userId: String(u._id), username, status: "INVITED" };
  }
}
export class PartnersController {
  static {
    this.prefix = "partners";
  }
  static {
    this.inject = [PartnersService, DB];
  }
  static {
    this.classMeta = { tags: ["partners"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "",
        handler: "list",
        meta: { perm: ["partner.settings.view"] },
        args: [{ kind: "me" }, { kind: "grant" }],
      },
      {
        method: "post",
        path: "",
        handler: "create",
        meta: { perm: ["partner.manage"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.createPartnerBody }],
      },
      {
        method: "get",
        path: ":id",
        handler: "get",
        meta: { perm: ["partner.settings.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "patch",
        path: ":id",
        handler: "patch",
        meta: { perm: ["partner.manage"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.patchPartnerBody },
        ],
      },
      {
        method: "post",
        path: ":id/api-keys",
        handler: "createKey",
        meta: { perm: ["partner.manage"], reauth: "partner.apiKey" },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.apiKeyBody },
        ],
      },
      {
        method: "delete",
        path: ":id/api-keys/:keyId",
        handler: "revokeKey",
        meta: { perm: ["partner.manage"], reauth: "partner.apiKey" },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }, { kind: "param", name: "keyId" }],
      },
      {
        method: "put",
        path: ":id/webhook",
        handler: "webhook",
        meta: { perm: ["partner.webhook.manage"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.webhookBody },
        ],
      },
      {
        method: "post",
        path: ":id/webhook/rotate-secret",
        handler: "rotate",
        status: 200,
        meta: { perm: ["partner.webhook.manage"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: ":id/users/invite",
        handler: "invite",
        meta: { perm: ["partner.users.invite"], idempotent: { required: false } },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.partnerUserInviteBody },
        ],
      },
    ];
  }
  constructor(svc, db) {
    this.svc = svc;
    this.db = db;
  }
  assertPartnerAdmin(p, partner) {
    if (p.role === "PARTNER_USER" && (!p.partnerAdmin || String(partner._id) !== p.partnerId))
      throw forbidden("Only the partner admin can do that.");
  }
  list(p, g) {
    return this.svc.list(p, g);
  }
  create(p, b) {
    return this.svc.create(p, b);
  }
  async get(p, g, id) {
    const partner = await this.svc.get(p, g, id);
    const [keys, users, invoices] = await Promise.all([
      this.db.m.PartnerApiKey.find({ partnerId: partner._id }).sort({ createdAt: -1 }).select("-hash").lean(),
      this.db.m.User.find({ partnerId: partner._id }).select("name email status partnerAdmin lastLoginAt").lean(),
      this.db.m.Invoice.find({ partnerId: partner._id }).sort({ createdAt: -1 }).limit(12).lean(),
    ]);
    const branches = await this.db.m.Branch.find({ _id: { $in: partner.branchIds ?? [] } })
      .select("code city")
      .lean();
    return { ...this.svc.view(partner), apiKeys: keys, users, invoices, branches, fieldMapping: FIELD_MAPPING };
  }
  async patch(p, g, id, b) {
    return this.svc.patch(p, await this.svc.get(p, g, id), b);
  }
  async createKey(p, g, id, b) {
    return this.svc.createKey(p, await this.svc.get(p, g, id), b.name);
  }
  async revokeKey(p, g, id, keyId) {
    if (!isOid(keyId)) throw new AppError("NOT_FOUND", "API key not found.");
    return this.svc.revokeKey(p, await this.svc.get(p, g, id), keyId);
  }
  async webhook(p, g, id, b) {
    const partner = await this.svc.get(p, g, id);
    this.assertPartnerAdmin(p, partner);
    return this.svc.setWebhook(p, partner, b);
  }
  async rotate(p, g, id) {
    const partner = await this.svc.get(p, g, id);
    this.assertPartnerAdmin(p, partner);
    return this.svc.rotateSecret(p, partner);
  }
  async invite(p, g, id, b) {
    const partner = await this.svc.get(p, g, id);
    this.assertPartnerAdmin(p, partner);
    return this.svc.inviteUser(p, partner, b);
  }
}
/** Field mapping preview shown on the partner detail page. */
export const FIELD_MAPPING = [
  { partnerField: "trackingId", saarvynField: "partnerTrackingId", required: true },
  { partnerField: "orderId", saarvynField: "partnerOrderId", required: true },
  {
    partnerField: "customer.name / email / phone",
    saarvynField: "customers (matched by email, then phone)",
    required: true,
  },
  {
    partnerField: "address.line1, line2, locality, city, pin",
    saarvynField: "customers.addresses, parcels.pin",
    required: true,
  },
  {
    partnerField: "parcel.weightGrams, lengthCm, widthCm, heightCm",
    saarvynField: "parcels.class (class rule), units",
    required: true,
  },
  { partnerField: "parcel.fragile", saarvynField: "parcels.fragile", required: false },
  { partnerField: "parcel.declaredValuePaise", saarvynField: "parcels.declaredValuePaise", required: true },
  { partnerField: "parcel.codAmountPaise", saarvynField: "parcels.codAmountPaise", required: false },
  { partnerField: "promisedBy", saarvynField: "parcels.promisedBy (deadline)", required: true },
];
