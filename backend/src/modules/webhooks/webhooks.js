import { DOMAIN_TO_WEBHOOK, WEBHOOK_RETRY_SECONDS, WINDOWS, istDate, roundCoord } from "@saarvyn/shared";
import { config } from "../../config.js";
import { AuditService, DB, OutboxService, ScopeService } from "../../common/core.js";
import { decrypt, hmacHex, safeEqual } from "../../common/crypto.js";

import { AppError } from "../../common/errors.js";
import { paginate } from "../../common/util.js";
import { EventBus } from "../events/bus.js";
import { RealtimeService } from "../realtime/realtime.js";
/** 06 §Webhooks: signed deliveries with retries 1 min, 5 min, 30 min, 2 h, 6 h, 24 h → DEAD. */
export class WebhooksService {
  static {
    this.inject = [DB, EventBus, OutboxService, RealtimeService];
  }
  constructor(db, bus, outbox, rt) {
    this.db = db;
    this.bus = bus;
    this.outbox = outbox;
    this.rt = rt;
  }
  onModuleInit() {
    this.bus.on("parcel.*", "webhooks", (e) => this.fromDomain(e));
    this.bus.on("return.*", "webhooks", (e) => this.fromDomain(e));
  }
  async payloadFor(e, type) {
    if (e.aggregate.kind === "parcel") {
      const p = await this.db.m.Parcel.findById(e.aggregate.id).lean();
      if (!p) return null;
      const data = {
        trackingId: p.partnerTrackingId,
        saarvynId: p.code,
        orderId: p.partnerOrderId,
        status: p.status,
        attempt: p.attemptCount,
      };
      if (p.deliveryDate && p.window)
        data.window = { date: p.deliveryDate, from: WINDOWS[p.window].start, to: WINDOWS[p.window].end };
      if (type === "shipment.delivered") {
        const att = await this.db.m.DeliveryAttempt.findOne({ parcelIds: p._id, outcome: "DELIVERED" })
          .sort({ finishedAt: -1 })
          .lean();
        const loc = att?.arrivedLocation?.coordinates;
        data.onTime = !!p.onTime;
        // Proof metadata only: location rounded to 100 m, no agent personal data (02 §7).
        data.proof = {
          method: "OTP",
          receiverType: att?.receiver?.type ?? "CUSTOMER",
          lat: loc ? Number(roundCoord(loc[1], 100).toFixed(4)) : null,
          lng: loc ? Number(roundCoord(loc[0], 100).toFixed(4)) : null,
          at: att?.finishedAt,
        };
        const cod = await this.db.m.CodCollection.findOne({ parcelId: p._id }).lean();
        data.cod = { collectedPaise: cod?.amountPaise ?? 0, mode: cod?.mode };
      }
      if (type === "shipment.attempt_failed") data.reason = e.data.reason ?? p.lastFailureReason;
      return data;
    }
    if (e.aggregate.kind === "return") {
      const r = await this.db.m.ReturnRequest.findById(e.aggregate.id).lean();
      if (!r) return null;
      const orig = await this.db.m.Parcel.findById(r.originalParcelId).select("partnerTrackingId code").lean();
      return {
        partnerReturnId: r.partnerReturnId,
        returnId: r.code,
        trackingId: orig?.partnerTrackingId,
        status: r.status,
        condition: r.condition,
        pickupDate: r.pickupDate,
        window: r.window,
      };
    }
    return null;
  }
  async fromDomain(e) {
    const type = DOMAIN_TO_WEBHOOK[e.type];
    if (!type || !e.partnerId) return;
    const partner = await this.db.m.Partner.findById(e.partnerId).select("webhook isDemo").lean();
    if (!partner?.webhook?.active || !partner.webhook.url) return;
    const data = await this.payloadFor(e, type);
    if (!data) return;
    const payload = { id: e.id, type, occurredAt: e.occurredAt, data };
    await this.db.m.WebhookDelivery.updateOne(
      { eventId: e.id },
      {
        $setOnInsert: {
          partnerId: e.partnerId,
          event: type,
          payload,
          eventId: e.id,
          attempt: 0,
          status: "PENDING",
          nextAttemptAt: new Date(),
          isDemo: !!partner.isDemo,
        },
      },
      { upsert: true },
    );
  }
  secretsFor(partner) {
    const out = [];
    if (partner.webhook?.secretEnc) out.push(decrypt(partner.webhook.secretEnc));
    if (
      partner.webhook?.previousSecretEnc &&
      partner.webhook.previousValidUntil &&
      partner.webhook.previousValidUntil.getTime() > Date.now()
    )
      out.push(decrypt(partner.webhook.previousSecretEnc));
    return out;
  }
  /** X-Saarvyn-Signature: sha256=HMAC(secret, timestamp + "." + body); during rotation both signatures are sent. */
  sign(secrets, timestamp, body) {
    return secrets.map((s) => `sha256=${hmacHex(s, `${timestamp}.${body}`)}`).join(",");
  }
  async deliverOne(id) {
    const d = await this.db.m.WebhookDelivery.findById(id).lean();
    if (!d) return "SKIPPED";
    const partner = await this.db.m.Partner.findById(d.partnerId).lean();
    if (!partner?.webhook?.url) return "SKIPPED";
    const body = JSON.stringify(d.payload);
    const ts = String(Math.floor(Date.now() / 1000));
    const started = Date.now();
    let code = 0;
    let err;
    try {
      const res = await fetch(partner.webhook.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "SAARVYN-Webhooks/1.0",
          "X-Saarvyn-Event": String(d.event),
          "X-Saarvyn-Event-Id": d.eventId,
          "X-Saarvyn-Timestamp": ts,
          "X-Saarvyn-Signature": this.sign(this.secretsFor(partner), ts, body),
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      code = res.status;
      if (res.status < 200 || res.status >= 300) err = `HTTP ${res.status}`;
    } catch (e) {
      err = e.message.slice(0, 200);
    }
    const ms = Date.now() - started;
    const attempt = (d.attempt ?? 0) + 1;
    if (!err) {
      await this.db.m.WebhookDelivery.updateOne(
        { _id: d._id },
        {
          $set: { status: "DELIVERED", attempt, responseCode: code, responseMs: ms, deliveredAt: new Date() },
          $unset: { lastError: "" },
        },
      );
      this.rt.emit(`partner:${d.partnerId}`, "webhook.status", {
        type: "webhook.status",
        id: String(d._id),
        patch: { status: "DELIVERED" },
      });
      return "DELIVERED";
    }
    const delay = WEBHOOK_RETRY_SECONDS[attempt - 1];
    if (delay === undefined) {
      await this.db.m.WebhookDelivery.updateOne(
        { _id: d._id },
        { $set: { status: "DEAD", attempt, responseCode: code, responseMs: ms, lastError: err } },
      );
      await this.outbox.emit({
        type: "webhook.dead",
        aggregate: { kind: "webhook", id: String(d._id), code: d.eventId },
        partnerId: d.partnerId,
        data: { event: d.event, lastError: err },
      });
      return "DEAD";
    }
    await this.db.m.WebhookDelivery.updateOne(
      { _id: d._id },
      {
        $set: {
          status: "FAILED",
          attempt,
          responseCode: code,
          responseMs: ms,
          lastError: err,
          nextAttemptAt: new Date(Date.now() + delay * 1000),
        },
      },
    );
    return "FAILED";
  }
  /** webhooks.deliver worker. */
  async deliverDue(limit = 100) {
    const due = await this.db.m.WebhookDelivery.find({
      status: { $in: ["PENDING", "FAILED"] },
      nextAttemptAt: { $lte: new Date() },
    })
      .sort({ nextAttemptAt: 1 })
      .limit(limit)
      .select("_id")
      .lean();
    const results = await Promise.all(due.map((d) => this.deliverOne(d._id)));
    return { processed: due.length, delivered: results.filter((r) => r === "DELIVERED").length };
  }
  /** Replay re-sends the same event id (06 §Webhooks). */
  async replay(id) {
    const d = await this.db.m.WebhookDelivery.findById(id).lean();
    if (!d) throw new AppError("NOT_FOUND", "Delivery not found.");
    await this.db.m.WebhookDelivery.updateOne(
      { _id: d._id },
      { $set: { status: "PENDING", attempt: 0, nextAttemptAt: new Date() } },
    );
    const r = await this.deliverOne(d._id);
    return { eventId: d.eventId, result: r };
  }
}
export class WebhooksController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [DB, WebhooksService, ScopeService, AuditService];
  }
  static {
    this.classMeta = { tags: ["webhooks"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "partners/:id/webhook-deliveries",
        handler: "list",
        meta: { perm: ["partner.settings.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }, { kind: "query" }],
      },
      {
        method: "post",
        path: "webhook-deliveries/:id/replay",
        handler: "replay",
        status: 200,
        meta: { perm: ["partner.settings.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "sim/partners/:code/webhook",
        handler: "simInbox",
        status: 200,
        meta: { public: true, demoOnly: true },
        args: [{ kind: "param", name: "code" }, { kind: "headers" }, { kind: "body" }],
      },
    ];
  }
  constructor(db, svc, scope, audit) {
    this.db = db;
    this.svc = svc;
    this.scope = scope;
    this.audit = audit;
  }
  async list(p, g, id, q) {
    const partner = await this.db.m.Partner.findOne(
      /^[a-f0-9]{24}$/i.test(id) ? { _id: id } : { code: id.toUpperCase() },
    ).lean();
    if (!partner) throw new AppError("NOT_FOUND", "Partner not found.");
    await this.scope.assertIn(p, g, "partner", partner, "Partner");
    const f = { partnerId: partner._id };
    if (q.status) f.status = q.status;
    const page = await paginate(this.db.m.WebhookDelivery, f, {
      page: Number(q.page ?? 1),
      pageSize: Number(q.pageSize ?? 25),
      sort: "-createdAt",
    });
    const since = new Date(Date.now() - 7 * 86400_000);
    const stats = await this.db.m.WebhookDelivery.aggregate([
      { $match: { partnerId: partner._id, createdAt: { $gte: since } } },
      { $group: { _id: "$status", n: { $sum: 1 } } },
    ]);
    const by = Object.fromEntries(stats.map((s) => [s._id, s.n]));
    const attempted = (by.DELIVERED ?? 0) + (by.FAILED ?? 0) + (by.DEAD ?? 0);
    return { ...page, stats: { ...by, successRate: attempted ? (by.DELIVERED ?? 0) / attempted : null } };
  }
  async replay(p, g, id) {
    const d = await this.db.m.WebhookDelivery.findById(id).lean();
    if (!d) throw new AppError("NOT_FOUND", "Delivery not found.");
    await this.scope.assertIn(p, g, "manifest", d, "Delivery");
    const r = await this.svc.replay(id);
    await this.audit.log(p, { action: "webhook.replay", object: { kind: "webhook", id, code: d.eventId } });
    return r;
  }
  /** Fake partner endpoint (11 §3): stores what the simulated partner received and verifies the signature. */
  async simInbox(code, headers, body) {
    const partner = await this.db.m.Partner.findOne({ code: code.toUpperCase() }).lean();
    let valid = false;
    if (partner) {
      const ts = headers["x-saarvyn-timestamp"] ?? "";
      const sigs = (headers["x-saarvyn-signature"] ?? "").split(",");
      const raw = JSON.stringify(body);
      for (const secret of this.svc.secretsFor(partner)) {
        const expected = `sha256=${hmacHex(secret, `${ts}.${raw}`)}`;
        if (sigs.some((s) => safeEqual(s.trim(), expected))) valid = true;
      }
      if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) valid = false;
    }
    // FKP's fake endpoint answers 500 for one event type in the demo so the dead letter and replay are visible.
    const failing = (await this.db.m.Settings.findById("company").select("simulator").lean())?.simulator;
    const fail = failing?.failingPartners?.includes(code.toUpperCase());
    await this.db.m.SimPartnerInbox.create({
      partnerCode: code.toUpperCase(),
      headers: {
        event: headers["x-saarvyn-event"],
        eventId: headers["x-saarvyn-event-id"],
        timestamp: headers["x-saarvyn-timestamp"],
      },
      payload: body,
      signatureValid: valid,
      receivedAt: new Date(),
    });
    if (fail) throw new AppError("DEPENDENCY_UNAVAILABLE", "Simulated partner outage.");
    return { received: true, signatureValid: valid };
  }
}
void config;
void istDate;
