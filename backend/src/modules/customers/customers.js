import * as S from "@saarvyn/shared";
import {
  DATA_REQUEST_TYPES,
  PRIVACY_NOTICE_VERSION,
  TERMINAL_PARCEL_STATUSES,
  addDays,
  counterKey,
  dataRequestCode,
  istDate,
} from "@saarvyn/shared";
import { z } from "zod";
import { config } from "../../config.js";
import { AuditService, CounterService, DB, LocalDiskStorage } from "../../common/core.js";
import { randomDigits, sha256, verifyGuest } from "../../common/crypto.js";

import { AppError, forbidden } from "../../common/errors.js";
import { escapeRegex, idOr } from "../../common/util.js";
import { geo } from "../../db/schemas.js";
import { AuthService } from "../identity/auth.service.js";

import { NotificationsService, guestLink } from "../notifications/notifications.service.js";
import { OtpService } from "../parcels/otp.service.js";
import { ParcelsService } from "../parcels/parcels.js";
import { ReturnsService } from "../returns/returns.js";

import { SchedulingService } from "../scheduling/scheduling.service.js";
export class CustomersService {
  static {
    this.inject = [DB, ParcelsService, AuditService, CounterService, NotificationsService, LocalDiskStorage];
  }
  constructor(db, parcels, audit, counters, notify, storage) {
    this.db = db;
    this.parcels = parcels;
    this.audit = audit;
    this.counters = counters;
    this.notify = notify;
    this.storage = storage;
  }
  async customer(id) {
    const c = await this.db.m.Customer.findById(id).lean();
    if (!c || c.status === "DELETED") throw new AppError("NOT_FOUND", "Customer not found.");
    return c;
  }
  /** /app My parcels grouped: choose a window, scheduled, out for delivery (OTP large), delivered 30 days, returns. */
  async myParcels(p) {
    const since = new Date(Date.now() - 30 * 86400_000);
    const list = await this.db.m.Parcel.find({
      customerId: p.customerId,
      $or: [{ status: { $nin: TERMINAL_PARCEL_STATUSES } }, { closedAt: { $gte: since } }],
    })
      .sort({ updatedAt: -1 })
      .lean();
    const partners = new Map(
      (
        await this.db.m.Partner.find({ _id: { $in: list.map((x) => x.partnerId) } })
          .select("name code")
          .lean()
      ).map((x) => [String(x._id), x]),
    );
    const views = await Promise.all(
      list.map(async (x) => {
        const [v, eta] = await Promise.all([
          this.parcels.view(x, p),
          x.status === "OUT_FOR_DELIVERY" ? this.eta(x) : Promise.resolve(null),
        ]);
        const otp = x.status === "OUT_FOR_DELIVERY" ? OtpService.reveal(x.otp) : null;
        return { ...v, partnerName: partners.get(String(x.partnerId))?.name, otp, eta };
      }),
    );
    const returns = await this.db.m.ReturnRequest.find({
      customerId: p.customerId,
      status: { $nin: ["HANDED_TO_PARTNER", "CANCELLED"] },
    })
      .select("-pickupCode")
      .lean();
    const cust = await this.db.m.Customer.findById(p.customerId).select("prioritySlotCredit").lean();
    return {
      chooseWindow: views.filter((v) => v.status === "AWAITING_SLOT"),
      scheduled: views.filter((v) =>
        ["SCHEDULED", "ASSIGNED", "RECEIVED", "MANIFESTED", "COLLECTED", "AT_HUB_AFTER_ATTEMPT", "ON_HOLD"].includes(
          String(v.status),
        ),
      ),
      outForDelivery: views.filter((v) => ["OUT_FOR_DELIVERY", "ATTEMPT_FAILED"].includes(String(v.status))),
      delivered: views.filter((v) =>
        ["DELIVERED", "RTO_PENDING", "RTO_HANDED_OVER", "CANCELLED"].includes(String(v.status)),
      ),
      returns: returns.map((r) => ({ ...r, id: String(r._id) })),
      prioritySlotCredit: cust?.prioritySlotCredit ?? 0,
    };
  }
  async eta(x) {
    const a = await this.db.m.Assignment.findOne({ parcelId: x._id, status: "ACTIVE" }).lean();
    if (!a) return null;
    const route = await this.db.m.Route.findOne({
      agentId: a.agentId,
      date: x.deliveryDate,
      "stops.parcelIds": x._id,
    }).lean();
    if (!route) return null;
    const mine = route.stops.find((s) => (s.parcelIds ?? []).map(String).includes(String(x._id)));
    const current = route.stops.find((s) => s.status === "PENDING" || s.status === "ARRIVED");
    if (!mine || !current) return null;
    const away = (mine.seq ?? 0) - (current.seq ?? 0);
    if (away > 3 || away < 0) return { stopsAway: away > 3 ? away : null, eta: null, pin: null };
    const loc = await this.db.m.AgentLocation.findOne({ agentId: a.agentId }).sort({ at: -1 }).lean();
    const pin = loc?.location
      ? { lat: S.roundCoord(loc.location.coordinates[1], 200), lng: S.roundCoord(loc.location.coordinates[0], 200) }
      : null;
    return { stopsAway: away, eta: mine.etaStart, pin };
  }
  async updateProfile(p, b) {
    await this.db.m.Customer.updateOne({ _id: p.customerId }, { $set: b });
    if (b.name) await this.db.m.User.updateOne({ _id: p.userId }, { $set: { name: b.name } });
    return this.profile(p);
  }
  async profile(p) {
    const c = await this.customer(p.customerId);
    return {
      code: c.code,
      name: c.name,
      email: c.email,
      phone: c.phone,
      status: c.status,
      preferences: c.preferences,
      addresses: c.addresses?.map((a) => ({ ...a, location: undefined })),
      consents: c.consents,
    };
  }
  async updatePreferences(customerId, b) {
    const set = {};
    for (const [k, v] of Object.entries(b)) set[`preferences.${k}`] = v;
    await this.db.m.Customer.updateOne({ _id: customerId }, { $set: set });
    return (await this.customer(customerId)).preferences;
  }
  async addAddress(p, b) {
    const c = await this.customer(p.customerId);
    const pin = await this.db.m.PinCode.findOne({ pin: b.pin, active: true }).lean();
    if (!pin)
      throw new AppError("VALIDATION_FAILED", "We do not deliver to that PIN code yet.", {
        fieldErrors: { pin: ["Not served"] },
      });
    const id = `a${(c.addresses?.length ?? 0) + 1}${Date.now().toString(36).slice(-3)}`;
    if (b.isDefault) await this.db.m.Customer.updateOne({ _id: c._id }, { $set: { "addresses.$[].isDefault": false } });
    await this.db.m.Customer.updateOne({ _id: c._id }, { $push: { addresses: { id, ...b, location: pin.centroid } } });
    return { id };
  }
  /** D-29: an address attached to an active parcel may only change within the same branch's PIN codes. */
  async editAddress(p, id, b) {
    const c = await this.customer(p.customerId);
    const addr = c.addresses?.find((a) => a.id === id);
    if (!addr) throw new AppError("NOT_FOUND", "Address not found.");
    const active = await this.db.m.Parcel.find({
      customerId: c._id,
      addressId: id,
      status: { $nin: TERMINAL_PARCEL_STATUSES },
    }).lean();
    const newPin = b.pin ?? addr.pin;
    const pinDoc = await this.db.m.PinCode.findOne({ pin: newPin, active: true }).lean();
    if (!pinDoc)
      throw new AppError("VALIDATION_FAILED", "We do not deliver to that PIN code yet.", {
        fieldErrors: { pin: ["Not served"] },
      });
    for (const x of active) {
      if (["OUT_FOR_DELIVERY", "ATTEMPT_FAILED"].includes(x.status))
        throw new AppError("CONFLICT", `Parcel ${x.code} is already out for delivery. The address cannot change now.`);
      if (String(pinDoc.branchId) !== String(x.branchId))
        throw new AppError("CONFLICT", "The new address must be served by the same city branch as your active parcel.");
    }
    const set = {};
    for (const [k, v] of Object.entries(b)) if (k !== "isDefault") set[`addresses.$.${k}`] = v;
    if (b.pin) set["addresses.$.location"] = pinDoc.centroid;
    await this.db.m.Customer.updateOne({ _id: c._id, "addresses.id": id }, { $set: set });
    for (const x of active)
      await this.db.m.Parcel.updateOne({ _id: x._id }, { $set: { pin: newPin, deliveryLocation: pinDoc.centroid } });
    await this.audit.log(p, {
      action: "customer.address.edit",
      object: { kind: "customer", id: String(c._id), code: c.code },
      after: { pin: newPin, parcelsUpdated: active.length },
    });
    return { updated: true, parcelsUpdated: active.length };
  }
  async deleteAddress(p, id) {
    const c = await this.customer(p.customerId);
    if (
      await this.db.m.Parcel.exists({
        customerId: c._id,
        addressId: id,
        status: { $nin: TERMINAL_PARCEL_STATUSES },
      })
    )
      throw new AppError("CONFLICT", "This address is used by an active parcel.");
    await this.db.m.Customer.updateOne({ _id: c._id }, { $pull: { addresses: { id } } });
    return { deleted: true };
  }
  /** DPDP access: JSON export of all personal data. */
  async exportData(customerId) {
    const c = await this.customer(customerId);
    const [parcels, returns, tickets, consents] = await Promise.all([
      this.db.m.Parcel.find({ customerId: c._id })
        .select("code status partnerTrackingId deliveryDate window deliveredAt pin createdAt")
        .lean(),
      this.db.m.ReturnRequest.find({ customerId: c._id }).select("code status reason pickupDate").lean(),
      this.db.m.SupportTicket.find({ customerId: c._id }).select("code subject status messages createdAt").lean(),
      this.db.m.ConsentRecord.find({ "subject.id": String(c._id) }).lean(),
    ]);
    return {
      exportedAt: new Date().toISOString(),
      profile: {
        code: c.code,
        name: c.name,
        email: c.email,
        phone: c.phone,
        addresses: c.addresses,
        preferences: c.preferences,
      },
      parcels,
      returns,
      tickets,
      consents,
    };
  }
  async dataRequest(input, by) {
    const year = Number(istDate().slice(0, 4));
    const seq = await this.counters.next(counterKey.dataRequest(year));
    const code = dataRequestCode(year, seq);
    const due = addDays(istDate(), 30);
    let exportKey;
    let status = "RECEIVED";
    if (input.type === "ACCESS" && input.customerId) {
      exportKey = `exports/${code}.json`;
      await this.storage.put(exportKey, Buffer.from(JSON.stringify(await this.exportData(input.customerId), null, 2)));
      status = "COMPLETED";
    }
    if (input.type === "ERASURE" && input.customerId)
      await this.db.m.Customer.updateOne({ _id: input.customerId }, { $set: { status: "DELETION_REQUESTED" } });
    if (input.type === "WITHDRAW_CONSENT" && input.customerId)
      await this.db.m.Customer.updateOne(
        { _id: input.customerId, "consents.withdrawnAt": null },
        { $set: { "consents.$[].withdrawnAt": new Date() } },
      );
    const [dr] = await this.db.m.DataRequest.create([
      {
        code,
        customerId: input.customerId,
        email: input.email,
        type: input.type,
        status,
        dueAt: new Date(`${due}T23:59:59+05:30`),
        notes: input.notes,
        exportKey,
      },
    ]);
    await this.notify.email(input.email, "data_request_received", {
      code,
      typeLabel: input.type.toLowerCase().replace(/_/g, " "),
      dueDate: due,
    });
    if (exportKey) await this.notify.email(input.email, "data_export_ready", {});
    if (by)
      await this.audit.log(by, {
        action: "dataRequest.create",
        object: { kind: "data_request", id: String(dr._id), code },
      });
    return {
      code,
      status,
      dueAt: dr.dueAt,
      downloadUrl: exportKey ? `/api/v1/me/data-requests/${dr._id}/download` : undefined,
    };
  }
  /** 12 §4 erasure after all parcels are closed: tombstones, PIN kept for accounting. */
  async erase(customerId) {
    const c = await this.customer(customerId);
    if (await this.db.m.Parcel.exists({ customerId: c._id, status: { $nin: TERMINAL_PARCEL_STATUSES } }))
      throw new AppError("CONFLICT", "The customer still has open parcels; erase after they close.");
    await this.db.m.Customer.updateOne(
      { _id: c._id },
      {
        $set: {
          name: "Deleted customer",
          email: `deleted+${sha256(c.email).slice(0, 16)}@tombstone.invalid`,
          phone: `hash:${sha256(c.phone ?? "").slice(0, 16)}`,
          status: "DELETED",
          addresses: (c.addresses ?? []).map((a) => ({ id: a.id, label: "Removed", pin: a.pin, isDefault: false })),
          preferences: { windows: [], avoidDays: [], alternateRecipients: [], combineDeliveries: false },
        },
        $inc: { tokenVersion: 1 },
      },
    );
    await this.db.m.User.updateMany(
      { customerId: c._id },
      {
        $set: { status: "DEACTIVATED", email: `deleted+${String(c._id)}@tombstone.invalid` },
        $inc: { tokenVersion: 1 },
      },
    );
    return { erased: true };
  }
}
/* ------------------------------------------------------------------ controllers */
export class MeController {
  static {
    this.prefix = "me";
  }
  static {
    this.inject = [CustomersService, DB, LocalDiskStorage];
  }
  static {
    this.classMeta = { tags: ["customer"] };
  }
  static {
    this.routes = [
      { method: "get", path: "parcels", handler: "parcels", meta: { perm: ["customer.self"] }, args: [{ kind: "me" }] },
      { method: "get", path: "returns", handler: "returns", meta: { perm: ["customer.self"] }, args: [{ kind: "me" }] },
      { method: "get", path: "profile", handler: "profile", meta: { perm: ["customer.self"] }, args: [{ kind: "me" }] },
      {
        method: "patch",
        path: "profile",
        handler: "updateProfile",
        meta: { perm: ["customer.self"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.profileBody }],
      },
      {
        method: "get",
        path: "preferences",
        handler: "preferences",
        meta: { perm: ["customer.self"] },
        args: [{ kind: "me" }],
      },
      {
        method: "patch",
        path: "preferences",
        handler: "updatePreferences",
        meta: { perm: ["customer.self"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.preferencesBody }],
      },
      {
        method: "get",
        path: "addresses",
        handler: "addresses",
        meta: { perm: ["customer.self"] },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "addresses",
        handler: "add",
        meta: { perm: ["customer.self"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.addressBody }],
      },
      {
        method: "patch",
        path: "addresses/:id",
        handler: "edit",
        meta: { perm: ["customer.self"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.patchAddressBody }],
      },
      {
        method: "delete",
        path: "addresses/:id",
        handler: "remove",
        meta: { perm: ["customer.self"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "data-export",
        handler: "export",
        status: 200,
        meta: { perm: ["customer.self"] },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "data-requests",
        handler: "request",
        meta: { perm: ["customer.self"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.dataRequestBody }],
      },
      {
        method: "get",
        path: "data-requests",
        handler: "requests",
        meta: { perm: ["customer.self"] },
        args: [{ kind: "me" }],
      },
      {
        method: "get",
        path: "data-requests/:id/download",
        handler: "download",
        meta: { perm: ["customer.self"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "res" }],
      },
    ];
  }
  constructor(svc, db, storage) {
    this.svc = svc;
    this.db = db;
    this.storage = storage;
  }
  parcels(p) {
    return this.svc.myParcels(p);
  }
  async returns(p) {
    return {
      items: await this.db.m.ReturnRequest.find({ customerId: p.customerId })
        .select("-pickupCode")
        .sort({ createdAt: -1 })
        .lean(),
    };
  }
  profile(p) {
    return this.svc.profile(p);
  }
  updateProfile(p, b) {
    return this.svc.updateProfile(p, b);
  }
  async preferences(p) {
    return (await this.svc.customer(p.customerId)).preferences;
  }
  updatePreferences(p, b) {
    return this.svc.updatePreferences(p.customerId, b);
  }
  async addresses(p) {
    const c = await this.svc.customer(p.customerId);
    const active = await this.db.m.Parcel.distinct("addressId", {
      customerId: c._id,
      status: { $nin: TERMINAL_PARCEL_STATUSES },
    });
    return { items: (c.addresses ?? []).map((a) => ({ ...a, location: undefined, inUse: active.includes(a.id) })) };
  }
  add(p, b) {
    return this.svc.addAddress(p, b);
  }
  edit(p, id, b) {
    return this.svc.editAddress(p, id, b);
  }
  remove(p, id) {
    return this.svc.deleteAddress(p, id);
  }
  async export(p) {
    const c = await this.svc.customer(p.customerId);
    return this.svc.dataRequest(
      { customerId: String(c._id), email: c.email, type: "ACCESS", notes: "Self service export" },
      p,
    );
  }
  async request(p, b) {
    const c = await this.svc.customer(p.customerId);
    return this.svc.dataRequest({ customerId: String(c._id), email: c.email, type: b.type, notes: b.notes }, p);
  }
  async requests(p) {
    const items = await this.db.m.DataRequest.find({ customerId: p.customerId }).sort({ createdAt: -1 }).lean();
    const consents = await this.db.m.ConsentRecord.find({ "subject.id": p.customerId }).sort({ at: -1 }).lean();
    return { items, consents };
  }
  async download(p, id, res) {
    const dr = await this.db.m.DataRequest.findById(id).lean();
    if (!dr || String(dr.customerId) !== p.customerId || !dr.exportKey)
      throw new AppError("NOT_FOUND", "Export not found.");
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename=${dr.code}.json`);
    res.send(await this.storage.get(dr.exportKey));
  }
}
export class GuestController {
  static {
    this.prefix = "guest/:token";
  }
  static {
    this.inject = [DB, ParcelsService, SchedulingService, CustomersService, AuthService, ReturnsService];
  }
  static {
    this.classMeta = { tags: ["guest"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "",
        handler: "view",
        meta: { guest: ["view"] },
        args: [{ kind: "me" }, { kind: "query", name: "return" }],
      },
      {
        method: "post",
        path: "reservation",
        handler: "reserve",
        meta: { guest: ["schedule"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "body" }],
      },
      {
        method: "post",
        path: "preferences",
        handler: "preferences",
        status: 200,
        meta: { guest: ["view"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.guestPreferencesBody }],
      },
      {
        method: "post",
        path: "claim",
        handler: "claim",
        status: 200,
        meta: { guest: ["view"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.guestClaimBody }],
      },
    ];
  }
  constructor(db, parcels, scheduling, customers, auth, returns) {
    this.db = db;
    this.parcels = parcels;
    this.scheduling = scheduling;
    this.customers = customers;
    this.auth = auth;
    this.returns = returns;
  }
  async view(p, returnId) {
    const parcel = await this.parcels.find(p.guest.parcelId);
    const v = await this.parcels.view(parcel, p);
    const timeline = await this.parcels.timeline(parcel, p);
    const c = await this.customers.customer(p.guest.customerId);
    const partner = await this.db.m.Partner.findById(parcel.partnerId).select("name").lean();
    const options = ["AWAITING_SLOT", "SCHEDULED"].includes(parcel.status)
      ? await this.scheduling.slotOptions(parcel, parcel.status === "SCHEDULED")
      : null;
    const otp =
      parcel.status === "OUT_FOR_DELIVERY" && p.guest.scope.includes("otp") ? OtpService.reveal(parcel.otp) : null;
    const others = await this.db.m.Parcel.find({
      customerId: c._id,
      _id: { $ne: parcel._id },
      status: "AWAITING_SLOT",
      earliestDate: parcel.earliestDate,
    })
      .select("code")
      .lean();
    const ret = returnId
      ? await this.db.m.ReturnRequest.findOne({ _id: returnId, customerId: c._id }).select("-pickupCode").lean()
      : null;
    const consented = (c.consents ?? []).some((x) => x.type === "PRIVACY_NOTICE" && !x.withdrawnAt);
    return {
      parcel: v,
      partnerName: partner?.name,
      timeline: { events: timeline.events, attempts: timeline.attempts },
      options,
      otp,
      combineCandidates: c.preferences?.combineDeliveries || others.length ? others.map((o) => o.code) : [],
      preferences: {
        gateInstructions: parcel.gateInstructions ?? c.preferences?.gateInstructions,
        alternateRecipients: c.preferences?.alternateRecipients ?? [],
      },
      return: ret ? { ...ret, options: await this.returns.slotOptions(ret) } : null,
      claimed: c.status === "ACTIVE",
      consented,
      eta: parcel.status === "OUT_FOR_DELIVERY" ? await this.customers.eta(parcel) : null,
      autoAssignedNote:
        parcel.windowSource === "AUTO" && parcel.status === "SCHEDULED"
          ? `We picked ${S.WINDOWS[parcel.window].label} for you. You can change it until 8 PM ${S.formatDay(addDays(parcel.deliveryDate, -1))}.`
          : null,
    };
  }
  async consent(customerId, ip) {
    const c = await this.customers.customer(customerId);
    if (!(c.consents ?? []).some((x) => x.type === "PRIVACY_NOTICE" && !x.withdrawnAt)) {
      await this.db.m.Customer.updateOne(
        { _id: c._id },
        { $push: { consents: { type: "PRIVACY_NOTICE", version: PRIVACY_NOTICE_VERSION, grantedAt: new Date() } } },
      );
      await this.db.m.ConsentRecord.create({
        subject: { kind: "CUSTOMER", id: customerId },
        type: "PRIVACY_NOTICE",
        version: PRIVACY_NOTICE_VERSION,
        granted: true,
        at: new Date(),
        ip,
      });
    }
  }
  async reserve(p, body) {
    const b = S.reservationBody.extend({ returnId: z.string().optional() }).strict().parse(body);
    await this.consent(p.guest.customerId, p.ip);
    if (b.returnId) {
      const r = await this.db.m.ReturnRequest.findOne({ _id: b.returnId, customerId: p.guest.customerId }).lean();
      if (!r) throw new AppError("NOT_FOUND", "Return not found.");
      return this.returns.reserve(p, r, b.date, b.window);
    }
    const parcel = await this.parcels.find(p.guest.parcelId);
    return this.scheduling.reserve(p, parcel, { date: b.date, window: b.window }, "CUSTOMER");
  }
  async preferences(p, b) {
    const parcel = await this.parcels.find(p.guest.parcelId);
    if (b.consent) await this.consent(p.guest.customerId, p.ip);
    const set = {};
    if (b.gateInstructions !== undefined) set.gateInstructions = b.gateInstructions;
    if (b.alternateRecipient) set.alternateRecipient = b.alternateRecipient;
    if (Object.keys(set).length) {
      if (["DELIVERED", "RTO_HANDED_OVER", "CANCELLED", "LOST"].includes(parcel.status))
        throw new AppError("CONFLICT", "This delivery is closed.");
      await this.db.m.Parcel.updateOne({ _id: parcel._id }, { $set: set });
    }
    if (b.alternateRecipient)
      await this.db.m.Customer.updateOne(
        { _id: p.guest.customerId, "preferences.alternateRecipients.2": { $exists: false } },
        { $addToSet: { "preferences.alternateRecipients": b.alternateRecipient } },
      );
    let combined = null;
    if (b.combine) {
      const others = await this.db.m.Parcel.find({
        customerId: p.guest.customerId,
        _id: { $ne: parcel._id },
        status: "AWAITING_SLOT",
        earliestDate: parcel.earliestDate,
      })
        .select("_id")
        .lean();
      if (others.length)
        combined = await this.scheduling.combine(
          p,
          parcel,
          others.map((o) => String(o._id)),
        );
    }
    return { saved: true, combined };
  }
  async claim(p, b) {
    const user = await this.auth.ensureCustomerUser(p.guest.customerId);
    if (b.password) {
      this.auth.checkPolicy(b.password, user.username);
      const { hashPassword } = await import("../../common/crypto.js");
      await this.db.m.User.updateOne(
        { _id: user._id },
        { $set: { passwordHash: await hashPassword(b.password), status: "ACTIVE" } },
      );
    }
    await this.db.m.Customer.updateOne(
      { _id: p.guest.customerId, status: "UNCLAIMED" },
      { $set: { status: "ACTIVE" } },
    );
    await this.auth.magicLink(user.email);
    return { claimed: true, username: user.username, message: "We emailed you a sign in link." };
  }
}
export class PublicController {
  static {
    this.prefix = "public";
  }
  static {
    this.inject = [DB, NotificationsService, CustomersService, CounterService];
  }
  static {
    this.classMeta = { tags: ["public"] };
  }
  static {
    this.routes = [
      {
        method: "post",
        path: "track",
        handler: "track",
        status: 200,
        meta: { public: true, rate: { name: "track", limit: 20, windowSec: 60, by: "ip" } },
        args: [{ kind: "zbody", schema: S.publicTrackBody }],
      },
      {
        method: "post",
        path: "track/send-link",
        handler: "sendLink",
        status: 202,
        meta: { public: true, rate: { name: "track-link", limit: 5, windowSec: 300, by: "ip" } },
        args: [{ kind: "zbody", schema: S.publicTrackBody }],
      },
      {
        method: "post",
        path: "leads",
        handler: "lead",
        status: 201,
        meta: { public: true, rate: { name: "leads", limit: 5, windowSec: 600, by: "ip" } },
        args: [{ kind: "zbody", schema: S.leadBody }],
      },
      {
        method: "post",
        path: "contact",
        handler: "contact",
        status: 201,
        meta: { public: true, rate: { name: "contact", limit: 5, windowSec: 600, by: "ip" } },
        args: [{ kind: "zbody", schema: S.contactBody }],
      },
      { method: "get", path: "network-stats", handler: "stats", meta: { public: true }, args: [] },
      {
        method: "post",
        path: "data-requests/code",
        handler: "code",
        status: 202,
        meta: { public: true, rate: { name: "dr-code", limit: 3, windowSec: 600, by: "ip" } },
        args: [{ kind: "body" }],
      },
      {
        method: "post",
        path: "data-requests",
        handler: "dataRequest",
        status: 201,
        meta: { public: true, rate: { name: "dr", limit: 5, windowSec: 600, by: "ip" } },
        args: [{ kind: "zbody", schema: S.publicDataRequestBody }],
      },
      {
        method: "get",
        path: "unsubscribe",
        handler: "unsubscribe",
        meta: { public: true },
        args: [{ kind: "query", name: "u" }, { kind: "res" }],
      },
      {
        method: "get",
        path: "guest-check",
        handler: "guestCheck",
        meta: { public: true },
        args: [{ kind: "query", name: "token" }],
      },
    ];
  }
  constructor(db, notify, customers, counters) {
    this.db = db;
    this.notify = notify;
    this.customers = customers;
    this.counters = counters;
    /** Live network strip on the landing page (cached 60 s), labelled simulated. */
    this.cache = null;
  }
  async findForTrack(code, phoneLast4, email) {
    const c = code.trim();
    const parcels = await this.db.m.Parcel.find({
      $or: [{ code: c.toUpperCase() }, { partnerTrackingId: c }, { partnerOrderId: c }],
    })
      .limit(10)
      .lean();
    const out = [];
    for (const x of parcels) {
      const cust = await this.db.m.Customer.findById(x.customerId).select("phone email tokenVersion").lean();
      if (!cust) continue;
      if ((phoneLast4 && cust.phone?.endsWith(phoneLast4)) || (email && cust.email === email.toLowerCase()))
        out.push({ x, cust });
    }
    return out;
  }
  /** Public tracking (D-35): code + last 4 digits of phone (or email). Never shows OTP. Rate limited. */
  async track(b) {
    const found = await this.findForTrack(b.code, b.phoneLast4, b.email);
    if (!found.length)
      throw new AppError(
        "NOT_FOUND",
        "We could not find a parcel with those details. Check the code and the last 4 digits of the phone number.",
      );
    const items = [];
    for (const { x } of found) {
      const events = await this.db.m.ParcelEvent.find({ parcelId: x._id, to: { $ne: null } })
        .sort({ at: 1 })
        .select("type to at")
        .lean();
      const attempts = await this.db.m.DeliveryAttempt.find({ parcelIds: x._id })
        .select("outcome failureReason finishedAt")
        .lean();
      const partner = await this.db.m.Partner.findById(x.partnerId).select("name").lean();
      items.push({
        code: x.code,
        partnerName: partner?.name,
        status: x.status,
        statusLabel: S.PARCEL_STATUS_LABEL[x.status],
        deliveryDate: x.deliveryDate,
        window: x.window,
        windowLabel: x.window ? S.WINDOWS[x.window].label : null,
        attempts: attempts.map((a) => ({
          outcome: a.outcome,
          reason: a.failureReason ? S.FAILURE_REASON_LABEL[a.failureReason] : null,
          at: a.finishedAt,
        })),
        timeline: events.map((e) => ({ status: e.to, label: S.PARCEL_STATUS_LABEL[e.to], at: e.at })),
        latest: events[events.length - 1] ?? null,
      });
    }
    return { items };
  }
  async sendLink(b) {
    const found = await this.findForTrack(b.code, b.phoneLast4, b.email);
    for (const { x, cust } of found.slice(0, 1)) {
      await this.notify.email(cust.email, "slot_confirmed", {
        parcelCode: x.code,
        date: x.deliveryDate,
        window: x.window,
        link: guestLink(x._id, cust._id, cust.tokenVersion ?? 0),
      });
    }
    return {
      ok: true,
      message: "If the details match, we emailed a link to manage this delivery to the address on file.",
    };
  }
  async lead(b) {
    const [l] = await this.db.m.PartnerLead.create([
      {
        name: b.name,
        email: b.email,
        company: b.company,
        monthlyParcels: b.monthlyParcels,
        cities: b.cities ?? [],
        message: b.message,
        kind: "DEMO",
        consentAt: new Date(),
        status: "NEW",
      },
    ]);
    await this.db.m.ConsentRecord.create({
      subject: { kind: "LEAD", id: String(l._id) },
      type: "CONTACT_FORM",
      version: PRIVACY_NOTICE_VERSION,
      granted: true,
      at: new Date(),
    });
    const admins = await this.db.m.User.find({ role: { $in: ["SUPER_ADMIN", "OPS_ADMIN"] }, status: "ACTIVE" })
      .select("email _id")
      .lean();
    for (const a of admins)
      await this.notify.email(a.email, "lead_received", {
        name: b.name,
        company: b.company,
        monthlyParcels: b.monthlyParcels ? S.MONTHLY_PARCEL_BAND_LABEL[b.monthlyParcels] : undefined,
        message: b.message,
      });
    await this.notify.inApp(
      admins.map((a) => a._id),
      { kind: "INFO", title: `New partner lead: ${b.company}`, link: "/admin/leads" },
    );
    return {
      ok: true,
      message: `Thanks, ${b.name.split(" ")[0]}. We will reply to ${b.email} within one working day.`,
    };
  }
  async contact(b) {
    const [l] = await this.db.m.PartnerLead.create([
      {
        name: b.name,
        email: b.email,
        company: b.company,
        message: b.message,
        kind: "CONTACT",
        consentAt: new Date(),
        status: "NEW",
      },
    ]);
    await this.db.m.ConsentRecord.create({
      subject: { kind: "LEAD", id: String(l._id) },
      type: "CONTACT_FORM",
      version: PRIVACY_NOTICE_VERSION,
      granted: true,
      at: new Date(),
    });
    return {
      ok: true,
      message: `Thanks, ${b.name.split(" ")[0]}. We will reply to ${b.email} within one working day.`,
    };
  }
  async stats() {
    if (this.cache && Date.now() - this.cache.at < 60_000) return this.cache.v;
    const today = istDate();
    const start = S.istToUtc(today, "00:00");
    const [delivered, onTime, agents, branches] = await Promise.all([
      this.db.m.Parcel.countDocuments({ status: "DELIVERED", deliveredAt: { $gte: start } }),
      this.db.m.Parcel.countDocuments({ status: "DELIVERED", onTime: true, deliveredAt: { $gte: start } }),
      this.db.m.Employee.countDocuments({ role: "DELIVERY_AGENT", status: "ACTIVE" }),
      this.db.m.Branch.find({ status: { $in: ["ACTIVE", "PLANNED"] } })
        .select("city status")
        .lean(),
    ]);
    const last30 = await this.db.m.Parcel.aggregate([
      { $match: { status: "DELIVERED", deliveredAt: { $gte: new Date(Date.now() - 30 * 86400_000) } } },
      { $group: { _id: null, n: { $sum: 1 }, on: { $sum: { $cond: ["$onTime", 1, 0] } } } },
    ]);
    const v = {
      simulated: true,
      cities: branches.filter((b) => b.status === "ACTIVE").length,
      plannedCities: branches.filter((b) => b.status === "PLANNED").length,
      agents,
      deliveredToday: delivered,
      onTimeRateToday: delivered ? onTime / delivered : null,
      onTimeRate30d: last30[0]?.n ? last30[0].on / last30[0].n : null,
      asOf: new Date().toISOString(),
    };
    this.cache = { at: Date.now(), v };
    return v;
  }
  /** /legal/data-requests: identity check by email code, then the request is logged. */
  async code(body) {
    const { email } = z.object({ email: S.zEmail }).strict().parse(body);
    const code = randomDigits(6);
    await this.db.m.AuthToken.create({
      kind: "DATA_REQUEST_CODE",
      tokenHash: sha256(`${email}:${code}`),
      email,
      expiresAt: new Date(Date.now() + 15 * 60_000),
    });
    await this.notify.email(email, "reauth_code", { code });
    return { ok: true, message: "If the email is valid, a code is on its way." };
  }
  async dataRequest(b) {
    if (!b.emailCode)
      throw new AppError("VALIDATION_FAILED", "Enter the code we emailed you.", {
        fieldErrors: { emailCode: ["Required"] },
      });
    const t = await this.db.m.AuthToken.findOneAndUpdate(
      {
        kind: "DATA_REQUEST_CODE",
        tokenHash: sha256(`${b.email}:${b.emailCode}`),
        usedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { $set: { usedAt: new Date() } },
    );
    if (!t)
      throw new AppError("VALIDATION_FAILED", "That code did not match or has expired.", {
        fieldErrors: { emailCode: ["Did not match"] },
      });
    const c = await this.db.m.Customer.findOne({ email: b.email }).lean();
    if (!DATA_REQUEST_TYPES.includes(b.type)) throw forbidden();
    return this.customers.dataRequest({
      customerId: c ? String(c._id) : undefined,
      email: b.email,
      type: b.type,
      notes: b.notes,
    });
  }
  async unsubscribe(u, res) {
    const user = u ? await this.db.m.User.findOne({ _id: /^[a-f0-9]{24}$/.test(u) ? u : undefined }).lean() : null;
    if (user?.customerId)
      await this.db.m.Customer.updateOne(
        { _id: user.customerId },
        { $set: { "preferences.emailOptIn.reports": false } },
      );
    if (user)
      await this.db.m.Branch.updateMany(
        { managerUserId: user._id },
        { $set: { "notificationPrefs.dailyReportEmail": false } },
      );
    res.setHeader("Content-Type", "text/html");
    res.send(
      `<!doctype html><html lang="en-IN"><body style="font-family:sans-serif;padding:32px"><h1>You are unsubscribed</h1><p>You will no longer receive report emails.</p><a href="${config().WEB_ORIGIN}">Back to SAARVYN</a></body></html>`,
    );
  }
  guestCheck(token) {
    return { valid: !!(token && verifyGuest(token)) };
  }
}
void escapeRegex;
void idOr;
void geo;
void counterKey;
