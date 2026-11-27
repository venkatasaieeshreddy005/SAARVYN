import * as S from "@saarvyn/shared";
import { zoneOfPin, zonesOfBranch } from "@saarvyn/shared";
import {
  FEW_LEFT_RATIO,
  WINDOWS,
  WINDOW_IDS,
  addDays,
  cityOf,
  counterKey,
  formatDay,
  istDate,
  returnCode,
  windowClosedForBooking,
} from "@saarvyn/shared";
import { z } from "zod";
import { AuditService, CounterService, DB, ScopeService } from "../../common/core.js";
import { codeHash, randomDigits } from "../../common/crypto.js";

import { AppError } from "../../common/errors.js";
import { idOr, paginate } from "../../common/util.js";
import { DecisionsService } from "../ai/decisions.service.js";
import { SieClient } from "../ai/sie.client.js";
import { IngestService } from "../manifests/ingest.service.js";
import { NotificationsService, guestLink } from "../notifications/notifications.service.js";
import { ParcelsService } from "../parcels/parcels.js";
import { ParcelStateService } from "../parcels/state.service.js";
export class ReturnsService {
  static {
    this.inject = [
      DB,
      CounterService,
      ParcelStateService,
      NotificationsService,
      IngestService,
      AuditService,
      SieClient,
      DecisionsService,
    ];
  }
  constructor(db, counters, state, notify, ingest, audit, sie, decisions) {
    this.db = db;
    this.counters = counters;
    this.state = state;
    this.notify = notify;
    this.ingest = ingest;
    this.audit = audit;
    this.sie = sie;
    this.decisions = decisions;
  }
  /** Returns are partner initiated only (D-10), for a DELIVERED parcel within returnWindowDays. */
  async create(by, partnerId, input) {
    const parcel = await this.db.m.Parcel.findOne({
      partnerId,
      $or: [idOr(input.parcelIdOrTracking), { partnerTrackingId: input.parcelIdOrTracking }],
    }).lean();
    if (!parcel) throw new AppError("NOT_FOUND", "Shipment not found.");
    if (parcel.status !== "DELIVERED")
      throw new AppError("CONFLICT", "Returns can be created only for delivered shipments.");
    const partner = await this.db.m.Partner.findById(partnerId).lean();
    const windowDays = partner?.sla?.returnWindowDays ?? 10;
    if (parcel.deliveredAt && Date.now() - parcel.deliveredAt.getTime() > windowDays * 86400_000)
      throw new AppError("CONFLICT", `The return window of ${windowDays} days has passed.`);
    const partnerReturnId = input.partnerReturnId ?? `${partner.code}-RET-${Date.now().toString(36).toUpperCase()}`;
    const existing = await this.db.m.ReturnRequest.findOne({ partnerId, partnerReturnId }).lean();
    if (existing) return this.view(existing);
    if (
      await this.db.m.ReturnRequest.exists({
        originalParcelId: parcel._id,
        status: { $nin: ["CANCELLED", "HANDED_TO_PARTNER"] },
      })
    )
      throw new AppError("CONFLICT", "A return is already open for this shipment.");
    const branch = await this.db.m.Branch.findById(parcel.branchId).lean();
    const cust = await this.db.m.Customer.findById(parcel.customerId).lean();
    let exchangeParcelId;
    if (input.exchange || input.withExchange) {
      const addr = cust?.addresses?.find((a) => a.id === parcel.addressId) ?? cust?.addresses?.[0];
      const ex = input.exchange ?? {
        trackingId: `${parcel.partnerTrackingId}-X`,
        orderId: parcel.partnerOrderId ?? parcel.partnerTrackingId,
        parcel: {
          weightGrams: parcel.weightGrams ?? 500,
          lengthCm: parcel.dims?.[0] ?? 30,
          widthCm: parcel.dims?.[1] ?? 20,
          heightCm: parcel.dims?.[2] ?? 10,
          fragile: !!parcel.fragile,
          declaredValuePaise: parcel.declaredValuePaise ?? 0,
          codAmountPaise: 0,
        },
        promisedBy: addDays(istDate(), 3),
      };
      const res = await this.ingest.ingest(
        partnerId,
        {
          branchCode: branch.code,
          shipments: [
            {
              trackingId: ex.trackingId,
              orderId: ex.orderId,
              customer: { name: cust.name, email: cust.email, phone: cust.phone },
              address: {
                line1: addr.line1,
                line2: addr?.line2 ?? undefined,
                locality: addr.locality,
                city: addr.city,
                pin: addr.pin,
                lat: addr?.location?.coordinates[1],
                lng: addr?.location?.coordinates[0],
              },
              parcel: ex.parcel,
              promisedBy: ex.promisedBy,
            },
          ],
        },
        {
          source: by.kind === "PARTNER_KEY" ? "API" : "CSV",
          idempotencyKey: `exchange:${partnerReturnId}`,
          actor: by,
          isDemo: !!parcel.isDemo,
        },
      );
      if (!res.accepted) throw new AppError("VALIDATION_FAILED", `Exchange item rejected: ${res.rejected[0]?.message}`);
      exchangeParcelId = (await this.db.m.Parcel.findOne({ code: res.shipments[0].saarvynId }).select("_id").lean())
        ._id;
    }
    const year = Number(istDate().slice(0, 4));
    const seq = await this.counters.next(counterKey.return(cityOf(branch.code), year));
    const code = returnCode(cityOf(branch.code), year, seq);
    const pickup = randomDigits(6);
    const [r] = await this.db.m.ReturnRequest.create([
      {
        code,
        partnerId,
        originalParcelId: parcel._id,
        exchangeParcelId,
        customerId: parcel.customerId,
        branchId: parcel.branchId,
        pickupLocation: parcel.deliveryLocation,
        pin: parcel.pin,
        reason: input.reason,
        status: "REQUESTED",
        partnerReturnId,
        pickupCode: { hash: "pending", expiresAt: new Date(Date.now() + 14 * 86400_000), tries: 0 },
        isDemo: !!parcel.isDemo,
      },
    ]);
    await this.db.m.ReturnRequest.updateOne(
      { _id: r._id },
      { $set: { "pickupCode.hash": codeHash(pickup, String(r._id)) } },
    );
    ReturnsService.lastCodes.set(String(r._id), pickup);
    await this.state.transitionReturn({ returnId: r._id, to: "AWAITING_SLOT", actor: by });
    if (cust && cust.status !== "DELETED")
      await this.notify.email(
        cust.email,
        "return_pickup_invite",
        {
          partnerName: partner?.name,
          returnCode: code,
          pickupCode: pickup,
          link: `${guestLink(parcel._id, cust._id, cust.tokenVersion ?? 0)}?return=${r._id}`,
        },
        { isDemo: !!parcel.isDemo },
      );
    if (exchangeParcelId)
      await this.db.m.Parcel.updateOne({ _id: exchangeParcelId }, { $set: { combineGroupId: `EXC-${code}` } });
    return this.view(await this.db.m.ReturnRequest.findById(r._id).lean());
  }
  /** Test and simulator hook: plain pickup codes are never returned by any API. */
  static {
    this.lastCodes = new Map();
  }
  view(r) {
    const { pickupCode, ...rest } = r;
    return { ...rest, id: String(r._id), pickupCodeVerified: !!pickupCode?.verifiedAt };
  }
  async list(p, g, f, q) {
    const filter = { ...f };
    if (q.status) filter.status = { $in: q.status.split(",") };
    if (q.q) filter.$or = [{ code: q.q.toUpperCase() }, { partnerReturnId: q.q }];
    const page = await paginate(
      this.db.m.ReturnRequest,
      filter,
      { page: Number(q.page ?? 1), pageSize: Number(q.pageSize ?? 25), sort: q.sort ?? "-createdAt" },
      ["createdAt", "pickupDate", "status"],
      "-pickupCode",
    );
    const parcels = new Map(
      (
        await this.db.m.Parcel.find({
          _id: { $in: page.items.flatMap((i) => [i.originalParcelId, i.exchangeParcelId].filter(Boolean)) },
        })
          .select("code partnerTrackingId")
          .lean()
      ).map((x) => [String(x._id), x]),
    );
    void p;
    void g;
    return {
      ...page,
      items: page.items.map((i) => ({
        ...i,
        id: String(i._id),
        originalParcel: parcels.get(String(i.originalParcelId)),
        exchangeParcel: i.exchangeParcelId ? parcels.get(String(i.exchangeParcelId)) : null,
      })),
    };
  }
  /** Pickup windows use the same slots at 1 unit per pickup (BR-21). */
  async slotOptions(r) {
    const branch = await this.db.m.Branch.findById(r.branchId).lean();
    const cust = await this.db.m.Customer.findById(r.customerId).select("preferences").lean();
    const tomorrow = addDays(istDate(), 1);
    const plans = await this.db.m.SlotPlan.find({
      branchId: r.branchId,
      date: { $gte: tomorrow, $lte: addDays(tomorrow, 6) },
      status: "OPEN",
    })
      .sort({ date: 1 })
      .lean();
    const prefs = cust?.preferences?.windows ?? [];
    let recommended = prefs;
    try {
      const env = await this.sie.call("/returns/recommend", { prefWindows: prefs, exchange: !!r.exchangeParcelId });
      recommended = env.decision.recommendations.find((x) => x.action === "SUGGEST_WINDOWS")?.windows ?? prefs;
    } catch {
      /* AI-23 fallback: profile windows */
    }
    const days = [];
    for (const plan of plans) {
      const slots = await this.db.m.DeliverySlot.find({
        planId: plan._id,
        zone: zoneOfPin(zonesOfBranch(branch), r.pin),
      }).lean();
      const windows = (branch?.slotSettings?.windowsEnabled ?? WINDOW_IDS).flatMap((w) => {
        const s = slots.find((x) => x.window === w);
        if (!s) return [];
        const free = (s.capacityUnits ?? 0) - (s.reservedUnits ?? 0);
        const state =
          windowClosedForBooking(new Date(), plan.date, w) || s.status !== "OPEN" || free < 1
            ? "FULL"
            : free - 1 <= (s.capacityUnits ?? 0) * FEW_LEFT_RATIO
              ? "FEW_LEFT"
              : "AVAILABLE";
        return [
          {
            window: w,
            label: WINDOWS[w].label,
            state,
            ...(state !== "FULL" ? { slotId: String(s._id) } : {}),
            recommended: recommended.includes(w) && state !== "FULL",
          },
        ];
      });
      days.push({ date: plan.date, label: formatDay(plan.date), windows });
    }
    return { return: r.code, units: 1, days };
  }
  async reserve(by, r, date, window) {
    if (!["AWAITING_SLOT", "SCHEDULED"].includes(r.status))
      throw new AppError("CONFLICT", "This pickup cannot be scheduled now.");
    if (windowClosedForBooking(new Date(), date, window))
      throw new AppError("SLOT_FULL", "That window is closed for booking.");
    const plan = await this.db.m.SlotPlan.findOne({ branchId: r.branchId, date, status: "OPEN" }).lean();
    if (!plan) throw new AppError("SLOT_FULL", "No windows are open for that date yet.");
    const out = await this.db.tx(async (s) => {
      if (r.reservationId) {
        const old = await this.db.m.SlotReservation.findOneAndUpdate(
          { _id: r.reservationId, status: "ACTIVE" },
          { $set: { status: "RELEASED", releasedReason: "RESCHEDULE" } },
          { session: s },
        );
        if (old)
          await this.db.m.DeliverySlot.updateOne(
            { _id: old.slotId },
            { $inc: { reservedUnits: -(old.units ?? 1), version: 1 } },
            { session: s },
          );
        await this.state.transitionReturn({ returnId: r._id, to: "AWAITING_SLOT", actor: by }, s);
      }
      const slot = await this.db.m.DeliverySlot.findOneAndUpdate(
        {
          planId: plan._id,
          window,
          zone: zoneOfPin(
            zonesOfBranch(await this.db.m.Branch.findById(r.branchId).select("code zones pinCodes").lean()),
            r.pin,
          ),
          status: "OPEN",
          $expr: { $lte: [{ $add: ["$reservedUnits", 1] }, "$capacityUnits"] },
        },
        { $inc: { reservedUnits: 1, version: 1 } },
        { new: true, session: s },
      );
      if (!slot) throw new AppError("SLOT_FULL", "That window just filled up.");
      const [res] = await this.db.m.SlotReservation.create(
        [
          {
            slotId: slot._id,
            returnId: r._id,
            customerId: r.customerId,
            units: 1,
            status: "ACTIVE",
            source: by.role === "CUSTOMER" || by.kind === "GUEST" ? "CUSTOMER" : "SUPPORT",
            date,
            window,
            isDemo: !!r.isDemo,
          },
        ],
        { session: s },
      );
      await this.state.transitionReturn(
        { returnId: r._id, to: "SCHEDULED", actor: by, set: { pickupDate: date, window, reservationId: res._id } },
        s,
      );
      // Exchanges: the replacement goes in the same window and stop (04 §8).
      if (r.exchangeParcelId)
        await this.db.m.Parcel.updateOne(
          { _id: r.exchangeParcelId },
          { $set: { deliveryDate: date, window } },
          { session: s },
        );
      const c = await this.db.m.Customer.findById(r.customerId).session(s).lean();
      if (c)
        await this.notify.email(
          c.email,
          "return_pickup_confirmed",
          { returnCode: r.code, date, window },
          { session: s, isDemo: !!r.isDemo },
        );
      return res;
    });
    return {
      reservationId: String(out._id),
      status: "SCHEDULED",
      date,
      window,
      message: `Pickup booked for ${formatDay(date)}, ${WINDOWS[window].label}.`,
    };
  }
  async cancel(by, r, reason) {
    if (!["REQUESTED", "AWAITING_SLOT", "SCHEDULED", "ASSIGNED"].includes(r.status))
      throw new AppError("CONFLICT", "This return can no longer be cancelled.");
    await this.db.tx(async (s) => {
      if (r.reservationId) {
        const old = await this.db.m.SlotReservation.findOneAndUpdate(
          { _id: r.reservationId, status: "ACTIVE" },
          { $set: { status: "RELEASED", releasedReason: "CANCELLED" } },
          { session: s },
        );
        if (old)
          await this.db.m.DeliverySlot.updateOne(
            { _id: old.slotId },
            { $inc: { reservedUnits: -1, version: 1 } },
            { session: s },
          );
      }
      await this.db.m.Assignment.updateMany(
        { returnId: r._id, status: "ACTIVE" },
        { $set: { status: "CANCELLED" } },
        { session: s },
      );
      await this.state.transitionReturn({ returnId: r._id, to: "CANCELLED", actor: by, reason }, s);
    });
    return { status: "CANCELLED" };
  }
  /** AI-23 recommendations for the branch returns page. */
  async recommendations(branchId) {
    const waiting =
      (await this.db.m.Parcel.countDocuments({ branchId, status: "RTO_PENDING" })) +
      (await this.db.m.ReturnRequest.countDocuments({ branchId, status: "RECEIVED_AT_HUB" }));
    const last = await this.db.m.ReturnRequest.findOne({ branchId, status: "HANDED_TO_PARTNER" })
      .sort({ handedOverAt: -1 })
      .lean();
    const hours = last?.handedOverAt ? (Date.now() - last.handedOverAt.getTime()) / 3600_000 : 999;
    try {
      const env = await this.sie.call("/returns/recommend", {
        parcelsWaitingForPartner: waiting,
        hoursSinceLastHandover: hours,
      });
      return { ...env.decision, explanation: env.explanation, fallbackUsed: env.fallbackUsed };
    } catch {
      return {
        recommendations:
          waiting >= 20 || hours >= 48
            ? [
                {
                  action: "BATCH_HANDOVER",
                  text: `${waiting} parcels waiting for partners: schedule a handover batch.`,
                },
              ]
            : [],
        fallbackUsed: true,
      };
    }
  }
}
export class ReturnsController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [ReturnsService, DB, ScopeService];
  }
  static {
    this.classMeta = { tags: ["returns"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "returns",
        handler: "list",
        meta: { perm: ["return.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "get",
        path: "returns/recommendations",
        handler: "recs",
        meta: { perm: ["return.view"] },
        args: [{ kind: "me" }, { kind: "grant" }],
      },
      {
        method: "get",
        path: "returns/:id",
        handler: "get",
        meta: { perm: ["return.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "returns",
        handler: "create",
        meta: { perm: ["return.create"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.portalReturnBody }],
      },
      {
        method: "post",
        path: "returns/:id/cancel",
        handler: "cancel",
        status: 200,
        meta: { perm: ["return.create"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.reasonBody },
        ],
      },
      {
        method: "get",
        path: "returns/:id/slot-options",
        handler: "options",
        meta: { perm: ["customer.self"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "returns/:id/reservation",
        handler: "reserve",
        meta: { perm: ["customer.self", "slot.reserve"], idempotent: { required: false } },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.reservationBody },
        ],
      },
    ];
  }
  constructor(svc, db, scope) {
    this.svc = svc;
    this.db = db;
    this.scope = scope;
  }
  async scoped(p, g, id) {
    const r = await this.db.m.ReturnRequest.findOne(idOr(id)).lean();
    await this.scope.assertIn(p, g, "return", r, "Return");
    return r;
  }
  async list(p, g, q) {
    return this.svc.list(p, g, await this.scope.filter(p, g, "return"), q);
  }
  async recs(p, g) {
    const f = await this.scope.filter(p, g, "return");
    if (!f.branchId) return { recommendations: [] };
    return this.svc.recommendations(f.branchId);
  }
  async get(p, g, id) {
    const r = await this.scoped(p, g, id);
    const events = await this.db.m.ParcelEvent.find({ returnId: r._id }).sort({ at: 1 }).lean();
    const [orig, ex] = await Promise.all([
      this.db.m.Parcel.findById(r.originalParcelId).select("code partnerTrackingId").lean(),
      r.exchangeParcelId ? this.db.m.Parcel.findById(r.exchangeParcelId).select("code status").lean() : null,
    ]);
    return { ...this.svc.view(r), events, originalParcel: orig, exchangeParcel: ex };
  }
  create(p, b) {
    return this.svc.create(p, p.partnerId, {
      partnerReturnId: b.partnerReturnId,
      parcelIdOrTracking: b.parcelId,
      reason: b.reason,
      withExchange: b.withExchange,
    });
  }
  async cancel(p, g, id, b) {
    return this.svc.cancel(p, await this.scoped(p, g, id), b.reason);
  }
  async options(p, g, id) {
    return this.svc.slotOptions(await this.scoped(p, g, id));
  }
  async reserve(p, g, id, b) {
    return this.svc.reserve(p, await this.scoped(p, g, id), b.date, b.window);
  }
}
/** Partner API `/partner-api/v1` (06 §4): X-Api-Key, Idempotency-Key required on POST. */
export class PartnerApiController {
  static {
    this.prefix = "partner-api/v1";
  }
  static {
    this.inject = [DB, IngestService, ReturnsService, ParcelsService];
  }
  static {
    this.classMeta = { tags: ["partner-api"] };
  }
  static {
    this.routes = [
      {
        method: "post",
        path: "manifests",
        handler: "manifests",
        meta: {
          partnerApi: true,
          idempotent: { required: true },
          rate: { name: "partner-api", limit: 600, windowSec: 60, by: "apiKey" },
        },
        args: [{ kind: "me" }, { kind: "req" }, { kind: "body" }],
      },
      {
        method: "get",
        path: "shipments/:trackingId",
        handler: "shipment",
        meta: { partnerApi: true, rate: { name: "partner-api", limit: 600, windowSec: 60, by: "apiKey" } },
        args: [{ kind: "me" }, { kind: "param", name: "trackingId" }],
      },
      {
        method: "post",
        path: "shipments/:trackingId/cancel",
        handler: "cancel",
        status: 200,
        meta: { partnerApi: true, idempotent: { required: true } },
        args: [{ kind: "me" }, { kind: "param", name: "trackingId" }, { kind: "body" }],
      },
      {
        method: "post",
        path: "returns",
        handler: "createReturn",
        meta: { partnerApi: true, idempotent: { required: true } },
        args: [{ kind: "me" }, { kind: "body" }],
      },
      {
        method: "get",
        path: "returns/:partnerReturnId",
        handler: "getReturn",
        meta: { partnerApi: true },
        args: [{ kind: "me" }, { kind: "param", name: "partnerReturnId" }],
      },
      { method: "get", path: "branches/coverage", handler: "coverage", meta: { partnerApi: true }, args: [] },
    ];
  }
  constructor(db, ingest, returns, parcels) {
    this.db = db;
    this.ingest = ingest;
    this.returns = returns;
    this.parcels = parcels;
  }
  async manifests(p, req, body) {
    const b = S.manifestBody.parse(body);
    return this.ingest.ingest(p.partnerId, b, {
      source: "API",
      idempotencyKey: String(req.headers["idempotency-key"]),
      actor: p,
      isDemo: (await this.db.m.Partner.findById(p.partnerId).select("isDemo").lean())?.isDemo ?? false,
    });
  }
  async shipment(p, tid) {
    const parcel = await this.db.m.Parcel.findOne({ partnerId: p.partnerId, partnerTrackingId: tid }).lean();
    if (!parcel) throw new AppError("NOT_FOUND", "Shipment not found.");
    const t = await this.parcels.timeline(parcel, p);
    return {
      trackingId: parcel.partnerTrackingId,
      saarvynId: parcel.code,
      orderId: parcel.partnerOrderId,
      status: parcel.status,
      class: parcel.class,
      window: parcel.deliveryDate ? { date: parcel.deliveryDate, window: parcel.window } : null,
      deliveredAt: parcel.deliveredAt,
      onTime: parcel.onTime,
      events: t.events.map((e) => ({ type: e.type, from: e.from, to: e.to, at: e.at })),
      attempts: t.attempts,
    };
  }
  async cancel(p, tid, body) {
    const parcel = await this.db.m.Parcel.findOne({ partnerId: p.partnerId, partnerTrackingId: tid }).lean();
    if (!parcel) throw new AppError("NOT_FOUND", "Shipment not found.");
    const reason =
      z
        .object({ reason: z.string().max(300).optional() })
        .strict()
        .parse(body ?? {}).reason ?? "Partner cancelled";
    return this.parcels.cancel(p, parcel, reason);
  }
  async createReturn(p, body) {
    const b = S.partnerReturnBody.parse(body);
    return this.returns.create(p, p.partnerId, {
      partnerReturnId: b.partnerReturnId,
      parcelIdOrTracking: b.trackingId,
      reason: b.reason,
      exchange: b.exchange ?? null,
    });
  }
  async getReturn(p, id) {
    const r = await this.db.m.ReturnRequest.findOne({ partnerId: p.partnerId, partnerReturnId: id }).lean();
    if (!r) throw new AppError("NOT_FOUND", "Return not found.");
    return {
      partnerReturnId: r.partnerReturnId,
      returnId: r.code,
      status: r.status,
      pickupDate: r.pickupDate,
      window: r.window,
      condition: r.condition,
    };
  }
  async coverage() {
    const branches = await this.db.m.Branch.find({ status: "ACTIVE" }).select("code city").lean();
    const pins = await this.db.m.PinCode.find({ active: true, branchId: { $in: branches.map((b) => b._id) } })
      .select("pin locality branchId")
      .lean();
    return {
      branches: branches.map((b) => ({
        code: b.code,
        city: b.city,
        pins: pins
          .filter((p) => String(p.branchId) === String(b._id))
          .map((p) => ({ pin: p.pin, locality: p.locality })),
      })),
    };
  }
}
/** Partner portal and staff manifest endpoints. */
export class ManifestsController {
  static {
    this.prefix = "manifests";
  }
  static {
    this.inject = [DB, IngestService, ScopeService, AuditService];
  }
  static {
    this.classMeta = { tags: ["manifests"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "",
        handler: "list",
        meta: { perm: ["manifest.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "get",
        path: ":id",
        handler: "get",
        meta: { perm: ["manifest.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "preview",
        handler: "preview",
        status: 200,
        meta: { perm: ["manifest.submit"] },
        args: [{ kind: "me" }, { kind: "body" }],
      },
      {
        method: "post",
        path: "",
        handler: "submit",
        meta: { perm: ["manifest.submit"], idempotent: { required: true } },
        args: [{ kind: "me" }, { kind: "req" }, { kind: "body" }],
      },
    ];
  }
  constructor(db, ingest, scope, audit) {
    this.db = db;
    this.ingest = ingest;
    this.scope = scope;
    this.audit = audit;
  }
  async list(p, g, q) {
    const f = await this.scope.filter(p, g, "manifest");
    if (q.status) f.status = { $in: q.status.split(",") };
    const page = await paginate(
      this.db.m.Manifest,
      f,
      { page: Number(q.page ?? 1), pageSize: Number(q.pageSize ?? 25), sort: q.sort ?? "-submittedAt" },
      ["submittedAt", "code", "status"],
      "-response",
    );
    const partners = new Map(
      (await this.db.m.Partner.find({}).select("code name").lean()).map((x) => [String(x._id), x]),
    );
    return {
      ...page,
      items: page.items.map((m) => ({ ...m, id: String(m._id), partner: partners.get(String(m.partnerId)) })),
    };
  }
  async get(p, g, id) {
    const m = await this.db.m.Manifest.findOne(idOr(id)).lean();
    await this.scope.assertIn(p, g, "manifest", m, "Manifest");
    const parcels = await this.db.m.Parcel.find({ manifestId: m._id })
      .select("code partnerTrackingId status class pin weightGrams zone receivedAt")
      .sort({ code: 1 })
      .lean();
    return { ...m, id: String(m._id), parcels };
  }
  /** CSV upload: rows parsed by the portal; preview validates without creating anything. */
  async preview(p, body) {
    const b = S.manifestBody.parse(body);
    const branch = await this.db.m.Branch.findOne({ code: b.branchCode }).lean();
    const pins = new Set(
      (await this.db.m.PinCode.find({ branchId: branch?._id, active: true }).lean()).map((x) => x.pin),
    );
    const rows = await Promise.all(
      b.shipments.map(async (row, i) => {
        const r = S.shipmentInput.safeParse(row);
        if (!r.success)
          return {
            row: i + 1,
            ok: false,
            code: "INVALID_FIELD",
            message: r.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; "),
          };
        if (!pins.has(r.data.address.pin))
          return { row: i + 1, ok: false, code: "PIN_NOT_SERVED", message: `PIN ${r.data.address.pin} is not served` };
        if (branch?.status === "PAUSED")
          return { row: i + 1, ok: false, code: "BRANCH_PAUSED", message: "Branch is paused" };
        const cls = S.classify(r.data.parcel.weightGrams, [
          r.data.parcel.lengthCm,
          r.data.parcel.widthCm,
          r.data.parcel.heightCm,
        ]);
        if (!cls) return { row: i + 1, ok: false, code: "OVERWEIGHT", message: "Above 20 kg or 100 cm" };
        if (await this.db.m.Parcel.exists({ partnerId: p.partnerId, partnerTrackingId: r.data.trackingId }))
          return { row: i + 1, ok: false, code: "DUPLICATE_TRACKING_ID", message: "Tracking ID already exists" };
        return { row: i + 1, ok: true, trackingId: r.data.trackingId, class: cls };
      }),
    );
    return { rows, valid: rows.filter((r) => r.ok).length, invalid: rows.filter((r) => !r.ok).length };
  }
  async submit(p, req, body) {
    const b = S.manifestBody.parse(body);
    const partner = await this.db.m.Partner.findById(p.partnerId).select("isDemo").lean();
    const res = await this.ingest.ingest(p.partnerId, b, {
      source: "CSV",
      idempotencyKey: String(req.headers["idempotency-key"]),
      actor: p,
      isDemo: !!partner?.isDemo,
    });
    await this.audit.log(p, {
      action: "manifest.submit",
      object: { kind: "manifest", id: res.manifestId, code: res.manifest },
      after: { accepted: res.accepted, rejected: res.rejected.length },
    });
    return res;
  }
}
void S.istDate;
