import * as S from "@saarvyn/shared";
import {
  cityOf,
  classify,
  counterKey,
  customerCode,
  istDate,
  manifestCode,
  parcelCode,
  pinInfo,
  unitsFor,
} from "@saarvyn/shared";
import { createHash } from "node:crypto";
import { CounterService, DB, OutboxService } from "../../common/core.js";
import { AppError } from "../../common/errors.js";
import { geo } from "../../db/schemas.js";
import { actorDoc } from "../parcels/state.service.js";
/** Deterministic jitter (σ≈400 m) so demo addresses spread around the PIN centroid (04 §13). */
export function jitter(lat, lng, key) {
  const h = createHash("sha256").update(key).digest();
  const u1 = (h.readUInt32BE(0) + 1) / 2 ** 32;
  const u2 = h.readUInt32BE(4) / 2 ** 32;
  const r = Math.sqrt(-2 * Math.log(u1)) * 0.4;
  const dist = Math.min(r, 2.0);
  const ang = 2 * Math.PI * u2;
  return {
    lat: lat + (dist * Math.sin(ang)) / 111,
    lng: lng + (dist * Math.cos(ang)) / (111 * Math.cos((lat * Math.PI) / 180)),
  };
}
export class IngestService {
  static {
    this.inject = [DB, CounterService, OutboxService];
  }
  constructor(db, counters, outbox) {
    this.db = db;
    this.counters = counters;
    this.outbox = outbox;
  }
  /** 04 §13: matched by email (case insensitive) then phone; otherwise created UNCLAIMED. */
  async matchCustomer(c, address, loc, session, isDemo = false) {
    let cust = await this.db.m.Customer.findOne({ email: c.email.toLowerCase() }).session(session ?? null);
    if (!cust) cust = await this.db.m.Customer.findOne({ phone: c.phone }).session(session ?? null);
    const addr = {
      line1: address.line1,
      line2: address.line2,
      locality: address.locality,
      city: address.city,
      pin: address.pin,
      location: geo(loc.lat, loc.lng),
    };
    if (!cust) {
      const seq = await this.counters.next(counterKey.customer(), session);
      const [created] = await this.db.m.Customer.create(
        [
          {
            code: customerCode(seq),
            name: c.name,
            email: c.email.toLowerCase(),
            phone: c.phone,
            status: "UNCLAIMED",
            addresses: [{ id: "a1", label: "Home", ...addr, isDefault: true }],
            isDemo,
          },
        ],
        { session },
      );
      return { customer: created, addressId: "a1" };
    }
    const existing = cust.addresses.find(
      (a) => a.line1?.toLowerCase() === address.line1.toLowerCase() && a.pin === address.pin,
    );
    if (existing) return { customer: cust, addressId: existing.id };
    const id = `a${cust.addresses.length + 1}`;
    await this.db.m.Customer.updateOne(
      { _id: cust._id },
      { $push: { addresses: { id, label: `Address ${cust.addresses.length + 1}`, ...addr, isDefault: false } } },
      { session },
    );
    return { customer: cust, addressId: id };
  }
  async ingest(partnerId, input, opts) {
    const prior = await this.db.m.Manifest.findOne({ partnerId, idempotencyKey: opts.idempotencyKey }).lean();
    if (prior?.response) return prior.response;
    const partner = await this.db.m.Partner.findById(partnerId).lean();
    if (!partner) throw new AppError("NOT_FOUND", "Partner not found.");
    const branch = await this.db.m.Branch.findOne({ code: input.branchCode }).lean();
    if (!branch || !["ACTIVE", "PAUSED"].includes(branch.status))
      throw new AppError("VALIDATION_FAILED", `Branch ${input.branchCode} is not live.`);
    const warehouse = await this.db.m.Warehouse.findOne({ branchId: branch._id, status: "ACTIVE" }).lean();
    const pins = new Set(
      (await this.db.m.PinCode.find({ branchId: branch._id, active: true }).lean()).map((p) => p.pin),
    );
    const centroids = new Map(
      (await this.db.m.PinCode.find({ branchId: branch._id }).lean()).map((p) => [p.pin, p.centroid?.coordinates]),
    );
    const today = istDate();
    const city = cityOf(branch.code);
    const year = Number(today.slice(0, 4));
    const mseq = await this.counters.next(counterKey.manifest(partner.code, today));
    const code = manifestCode(partner.code, today, mseq);
    const rejected = [];
    const shipments = [];
    const seen = new Set();
    const ok = [];
    for (let i = 0; i < input.shipments.length; i++) {
      const parsed = S.shipmentInput.safeParse(input.shipments[i]);
      const tid = input.shipments[i]?.trackingId;
      if (!parsed.success) {
        const f = parsed.error.issues[0];
        rejected.push({
          row: i + 1,
          trackingId: tid,
          code: "INVALID_FIELD",
          message: `${f.path.join(".")}: ${f.message}`,
        });
        continue;
      }
      const s = parsed.data;
      if (!pins.has(s.address.pin)) {
        rejected.push({
          row: i + 1,
          trackingId: s.trackingId,
          code: "PIN_NOT_SERVED",
          message: `PIN ${s.address.pin} is not served by ${branch.code}`,
        });
        continue;
      }
      if (branch.status === "PAUSED") {
        rejected.push({
          row: i + 1,
          trackingId: s.trackingId,
          code: "BRANCH_PAUSED",
          message: `${branch.city} is paused for new parcels`,
        });
        continue;
      }
      const cls = classify(s.parcel.weightGrams, [s.parcel.lengthCm, s.parcel.widthCm, s.parcel.heightCm]);
      if (!cls) {
        rejected.push({
          row: i + 1,
          trackingId: s.trackingId,
          code: "OVERWEIGHT",
          message: "Above 20 kg or longest side above 100 cm",
        });
        continue;
      }
      if (seen.has(s.trackingId) || (await this.db.m.Parcel.exists({ partnerId, partnerTrackingId: s.trackingId }))) {
        rejected.push({
          row: i + 1,
          trackingId: s.trackingId,
          code: "DUPLICATE_TRACKING_ID",
          message: `Tracking ID ${s.trackingId} already exists`,
        });
        continue;
      }
      seen.add(s.trackingId);
      ok.push({ row: i + 1, s, cls });
    }
    const result = await this.db.tx(async (session) => {
      const [man] = await this.db.m.Manifest.create(
        [
          {
            code,
            partnerId,
            branchId: branch._id,
            source: opts.source,
            expectedCount: ok.length,
            rejectedCount: rejected.length,
            status: "OPEN",
            idempotencyKey: opts.idempotencyKey,
            handover: input.handover,
            isDemo: !!opts.isDemo,
          },
        ],
        { session },
      );
      for (const { s, cls } of ok) {
        const c =
          centroids.get(s.address.pin) ??
          (pinInfo(s.address.pin)
            ? [pinInfo(s.address.pin).lng, pinInfo(s.address.pin).lat]
            : branch.location?.coordinates);
        const loc =
          s.address.lat !== undefined && s.address.lng !== undefined
            ? { lat: s.address.lat, lng: s.address.lng }
            : jitter(c[1], c[0], `${s.address.line1}|${s.address.pin}`);
        const { customer, addressId } = await this.matchCustomer(s.customer, s.address, loc, session, !!opts.isDemo);
        const seq = await this.counters.next(counterKey.parcel(city, year), session);
        const pcode = parcelCode(city, year, seq);
        const [parcel] = await this.db.m.Parcel.create(
          [
            {
              code: pcode,
              partnerId,
              partnerTrackingId: s.trackingId,
              partnerOrderId: s.orderId,
              manifestId: man._id,
              branchId: branch._id,
              warehouseId: warehouse?._id,
              customerId: customer._id,
              addressId,
              deliveryLocation: geo(loc.lat, loc.lng),
              pin: s.address.pin,
              class: cls,
              units: unitsFor(cls),
              weightGrams: s.parcel.weightGrams,
              dims: [s.parcel.lengthCm, s.parcel.widthCm, s.parcel.heightCm],
              fragile: s.parcel.fragile,
              declaredValuePaise: s.parcel.declaredValuePaise,
              codAmountPaise: s.parcel.codAmountPaise,
              promisedBy: s.promisedBy,
              expectedArrival: s.expectedArrival ? new Date(s.expectedArrival) : undefined,
              status: "MANIFESTED",
              ...(opts.approval ? { approval: opts.approval } : {}),
              combineOptIn: !!customer.preferences?.combineDeliveries,
              isDemo: !!opts.isDemo,
            },
          ],
          { session },
        );
        await this.db.m.ParcelEvent.create(
          [
            {
              parcelId: parcel._id,
              type: "parcel.manifested",
              to: "MANIFESTED",
              at: new Date(),
              actor: actorDoc(opts.actor),
              data: { manifest: code, source: opts.source },
            },
          ],
          { session },
        );
        shipments.push({ trackingId: s.trackingId, saarvynId: pcode, class: cls });
      }
      const response = { manifest: code, manifestId: String(man._id), accepted: ok.length, rejected, shipments };
      await this.db.m.Manifest.updateOne({ _id: man._id }, { $set: { response } }, { session });
      await this.outbox.emit(
        {
          type: "manifest.submitted",
          aggregate: { kind: "manifest", id: String(man._id), code },
          branchId: branch._id,
          partnerId,
          actor: opts.actor,
          data: { accepted: ok.length, rejected: rejected.length, source: opts.source },
        },
        session,
      );
      return response;
    });
    return result;
  }
}
