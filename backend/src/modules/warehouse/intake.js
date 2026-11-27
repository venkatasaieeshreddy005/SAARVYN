/**
 * Warehouse intake: what the warehouse expects and what it enters by hand.
 *
 * - Expected arrivals: parcels expected per partner for today and the next 3 days. The AI blends them with its own
 *   forecast when it plans slots, and a difference between expected and received opens an incident.
 * - New parcels: the operator enters a parcel with the customer's name, contact and address. SAARVYN gives it the next
 *   ID (shown before saving), and it waits in the branch manager's approval list. Once approved it is received,
 *   enters planning, and the customer is asked to choose a delivery window.
 */
import { addDays, cityOf, counterKey, earliestDeliveryDate, istDate, parcelCode, pinInfo } from "@saarvyn/shared";
import { z } from "zod";
import { AuditService, DB } from "../../common/core.js";
import { AppError, forbidden } from "../../common/errors.js";
import { idOr } from "../../common/util.js";
import { IngestService } from "../manifests/ingest.service.js";
import { IncidentsCore } from "../parcels/parcels.js";
import { ParcelStateService } from "../parcels/state.service.js";
import { RealtimeService } from "../realtime/realtime.js";

const SIZES = {
  S: { weightGrams: 1000, lengthCm: 25, widthCm: 20, heightCm: 10 },
  M: { weightGrams: 4000, lengthCm: 40, widthCm: 30, heightCm: 20 },
  L: { weightGrams: 12000, lengthCm: 70, widthCm: 50, heightCm: 40 },
};
const phone = z.string().trim().regex(/^(\+?91)?[6-9]\d{9}$/, "Enter a 10 digit mobile number");

export const intakeBody = z
  .object({
    partnerCode: z.string().trim().min(2).max(10),
    customer: z
      .object({
        name: z.string().trim().min(2).max(80),
        email: z.string().trim().email("Enter a valid email"),
        phone,
      })
      .strict(),
    address: z
      .object({
        line1: z.string().trim().min(3).max(120),
        line2: z.string().trim().max(120).optional(),
        pin: z.string().regex(/^\d{6}$/, "PIN code is 6 digits"),
      })
      .strict(),
    size: z.enum(["S", "M", "L"]),
    fragile: z.boolean().default(false),
    codAmountPaise: z.number().int().min(0).max(10_000_000).default(0),
    declaredValuePaise: z.number().int().min(0).max(100_000_000).default(100000),
  })
  .strict();
export const approvalBody = z
  .object({
    parcelIds: z.array(z.string()).min(1).max(200),
    decision: z.enum(["APPROVE", "REJECT"]),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export const expectedBody = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    partnerCode: z.string().trim().min(2).max(10),
    expectedCount: z.number().int().min(0).max(100000),
  })
  .strict();

const normPhone = (p) => {
  const d = p.replace(/[^\d]/g, "");
  return d.length === 10 ? `+91${d}` : `+${d}`;
};

export class IntakeService {
  static {
    this.inject = [DB, IngestService, ParcelStateService, IncidentsCore, AuditService, RealtimeService];
  }
  constructor(db, ingest, state, incidents, audit, rt) {
    this.db = db;
    this.ingest = ingest;
    this.state = state;
    this.incidents = incidents;
    this.audit = audit;
    this.rt = rt;
  }

  async branchOf(p, branchId) {
    const id = p.actingBranchId ?? p.branchId ?? branchId;
    if (!id) throw new AppError("VALIDATION_FAILED", "Choose a branch.");
    const b = await this.db.m.Branch.findOne(idOr(String(id))).lean();
    if (!b) throw new AppError("NOT_FOUND", "Branch not found.");
    if ((p.branchId || p.actingBranchId) && String(b._id) !== String(p.actingBranchId ?? p.branchId)) throw forbidden();
    return b;
  }

  /** The ID the next new parcel will get (it is only taken when the parcel is saved). */
  async nextId(b) {
    const year = Number(istDate().slice(0, 4));
    const city = cityOf(b.code);
    const c = await this.db.m.Counter.findById(counterKey.parcel(city, year)).lean();
    return parcelCode(city, year, (c?.seq ?? 0) + 1);
  }

  /** Everything the intake page needs: next ID, partners, the branch's PIN codes and recent entries. */
  async overview(p) {
    const b = await this.branchOf(p);
    const [partners, pins, recent] = await Promise.all([
      this.db.m.Partner.find({ status: { $ne: "DEACTIVATED" } }).select("code name").lean(),
      this.db.m.PinCode.find({ branchId: b._id, active: true }).select("pin").lean(),
      this.db.m.Parcel.find({ branchId: b._id, "approval.status": { $exists: true } })
        .sort({ createdAt: -1 })
        .limit(25)
        .select("code status approval pin class codAmountPaise createdAt partnerId")
        .lean(),
    ]);
    const pname = new Map(partners.map((x) => [String(x._id), x.name]));
    return {
      branch: { id: String(b._id), code: b.code, city: b.city },
      nextId: await this.nextId(b),
      partners: partners.map((x) => ({ code: x.code, name: x.name })),
      pins: pins.map((x) => ({ pin: x.pin, locality: pinInfo(x.pin)?.locality ?? x.pin })).sort((a, z2) => a.pin.localeCompare(z2.pin)),
      recent: recent.map((x) => ({
        id: String(x._id),
        code: x.code,
        status: x.status,
        approval: x.approval?.status,
        reason: x.approval?.reason,
        pin: x.pin,
        class: x.class,
        cod: x.codAmountPaise ?? 0,
        partner: pname.get(String(x.partnerId)),
        at: x.createdAt,
      })),
    };
  }

  async create(p, body) {
    const b = await this.branchOf(p);
    const partner = await this.db.m.Partner.findOne({ code: body.partnerCode.toUpperCase() }).lean();
    if (!partner) throw new AppError("VALIDATION_FAILED", "Choose a partner.", { fieldErrors: { partnerCode: ["Unknown partner"] } });
    const info = pinInfo(body.address.pin);
    const tracking = `WH-${b.code}-${Date.now().toString(36).toUpperCase()}`;
    const res = await this.ingest.ingest(
      partner._id,
      {
        branchCode: b.code,
        handover: "DROP_AT_SAARVYN",
        shipments: [
          {
            trackingId: tracking,
            orderId: tracking,
            customer: { name: body.customer.name, email: body.customer.email.toLowerCase(), phone: normPhone(body.customer.phone) },
            address: {
              line1: body.address.line1,
              ...(body.address.line2 ? { line2: body.address.line2 } : {}),
              locality: info?.locality ?? b.city,
              city: b.city,
              pin: body.address.pin,
            },
            parcel: { ...SIZES[body.size], fragile: body.fragile, declaredValuePaise: body.declaredValuePaise, codAmountPaise: body.codAmountPaise },
            promisedBy: addDays(istDate(), 3),
          },
        ],
      },
      {
        source: "WAREHOUSE",
        idempotencyKey: tracking,
        actor: p,
        isDemo: !!b.isDemo,
        approval: { status: "PENDING", requestedBy: p.userId, requestedAt: new Date() },
      },
    );
    if (!res.accepted) {
      const r = res.rejected[0];
      throw new AppError("VALIDATION_FAILED", r?.message ?? "The parcel could not be added.", {
        fieldErrors: r?.code === "PIN_NOT_SERVED" ? { "address.pin": [r.message] } : {},
      });
    }
    const code = res.shipments[0].saarvynId;
    await this.audit.log(p, { action: "parcel.intake", object: { kind: "parcel", code }, branchId: b._id });
    this.rt.emit(`branch:${b._id}`, "parcel.updated", { type: "approval", id: code, patch: { pending: true } });
    return { code, status: "MANIFESTED", approval: "PENDING", nextId: await this.nextId(b) };
  }

  /** Any parcel of the branch by its SAARVYN ID, with the customer and address. */
  async lookup(p, code) {
    const b = await this.branchOf(p);
    const x = await this.db.m.Parcel.findOne({ code: String(code).toUpperCase().trim(), branchId: b._id }).lean();
    if (!x) throw new AppError("NOT_FOUND", `No parcel ${code} in ${b.city}.`);
    const [c, partner] = await Promise.all([
      this.db.m.Customer.findById(x.customerId).select("name email phone addresses").lean(),
      this.db.m.Partner.findById(x.partnerId).select("name").lean(),
    ]);
    const addr = c?.addresses?.find((a) => a.id === x.addressId) ?? c?.addresses?.[0];
    const mask = (ph) => (ph ? `${ph.slice(0, 3)} ***** ${ph.slice(-4)}` : null);
    return {
      code: x.code,
      status: x.status,
      approval: x.approval?.status ?? null,
      partner: partner?.name,
      class: x.class,
      units: x.units,
      fragile: !!x.fragile,
      codAmountPaise: x.codAmountPaise ?? 0,
      window: x.window ?? null,
      deliveryDate: x.deliveryDate ?? null,
      receivedAt: x.receivedAt ?? null,
      customer: c ? { name: c.name, email: c.email, phone: mask(c.phone) } : null,
      address: addr ? { line1: addr.line1, line2: addr.line2, locality: addr.locality, pin: addr.pin } : null,
    };
  }

  async pending(p, g, branchId) {
    const b = await this.branchOf(p, branchId);
    const xs = await this.db.m.Parcel.find({ branchId: b._id, "approval.status": "PENDING" }).sort({ createdAt: 1 }).lean();
    const [custs, partners, users] = await Promise.all([
      this.db.m.Customer.find({ _id: { $in: xs.map((x) => x.customerId) } }).select("name addresses").lean(),
      this.db.m.Partner.find({}).select("name").lean(),
      this.db.m.User.find({ _id: { $in: xs.map((x) => x.approval?.requestedBy).filter(Boolean) } }).select("name").lean(),
    ]);
    return {
      items: xs.map((x) => {
        const c = custs.find((y) => String(y._id) === String(x.customerId));
        const a = c?.addresses?.find((y) => y.id === x.addressId);
        return {
          id: String(x._id),
          code: x.code,
          partner: partners.find((y) => String(y._id) === String(x.partnerId))?.name,
          customer: c?.name,
          address: a ? `${a.line1}, ${a.locality} ${a.pin}` : x.pin,
          class: x.class,
          codAmountPaise: x.codAmountPaise ?? 0,
          enteredBy: users.find((u) => String(u._id) === String(x.approval?.requestedBy))?.name,
          at: x.approval?.requestedAt,
        };
      }),
    };
  }

  /** Approve: the parcel is received, enters planning and the customer is asked to choose a window. Reject: cancelled. */
  async decide(p, g, body) {
    let done = 0;
    for (const id of body.parcelIds) {
      const x = await this.db.m.Parcel.findOne(idOr(id)).lean();
      if (!x || x.approval?.status !== "PENDING") continue;
      await this.branchOf(p, x.branchId);
      await this.db.tx(async (s) => {
        if (body.decision === "APPROVE") {
          const now = new Date();
          await this.state.transition(
            {
              parcelId: x._id,
              to: "RECEIVED",
              actor: p,
              set: {
                receivedAt: now,
                earliestDate: earliestDeliveryDate(now),
                "approval.status": "APPROVED",
                "approval.decidedBy": p.userId,
                "approval.decidedAt": now,
              },
              data: { approved: true },
              expectFrom: "MANIFESTED",
            },
            s,
          );
          await this.db.m.CustodyEvent.create(
            [
              {
                parcelId: x._id,
                kind: "RECEIVED",
                fromHolder: { type: "PARTNER", id: String(x.partnerId) },
                toHolder: { type: "WAREHOUSE", id: String(x.warehouseId ?? "") },
                scannedBy: x.approval?.requestedBy,
                manual: true,
                at: now,
              },
            ],
            { session: s },
          );
          await this.db.m.Manifest.updateOne({ _id: x.manifestId }, { $inc: { receivedCount: 1 }, $set: { status: "CLOSED" } }, { session: s });
        } else {
          await this.state.transition(
            {
              parcelId: x._id,
              to: "CANCELLED",
              actor: { kind: "SYSTEM", name: "System" },
              reason: body.reason || "Rejected by the branch manager",
              set: {
                "approval.status": "REJECTED",
                "approval.decidedBy": p.userId,
                "approval.decidedAt": new Date(),
                "approval.reason": body.reason || "Rejected by the branch manager",
              },
            },
            s,
          );
        }
      });
      await this.audit.log(p, {
        action: body.decision === "APPROVE" ? "parcel.intake.approve" : "parcel.intake.reject",
        object: { kind: "parcel", id: String(x._id), code: x.code },
        branchId: x.branchId,
        reason: body.reason,
      });
      done++;
    }
    return { done, decision: body.decision };
  }

  /** Expected counts per partner for today and the next 3 days, with what has actually been received. */
  async expected(p, branchId) {
    const b = await this.branchOf(p, branchId);
    const days = [0, 1, 2, 3].map((i) => addDays(istDate(), i));
    const [rows, partners] = await Promise.all([
      this.db.m.ExpectedArrival.find({ branchId: b._id, date: { $in: days } }).lean(),
      this.db.m.Partner.find({ status: { $ne: "DEACTIVATED" } }).select("code name").lean(),
    ]);
    const received = await this.db.m.Parcel.aggregate([
      {
        $match: {
          branchId: b._id,
          receivedAt: { $gte: new Date(`${days[0]}T00:00:00+05:30`), $lt: new Date(`${addDays(days[0], 1)}T00:00:00+05:30`) },
        },
      },
      { $group: { _id: "$partnerId", n: { $sum: 1 } } },
    ]);
    return {
      days,
      partners: partners.map((x) => ({
        code: x.code,
        name: x.name,
        expected: Object.fromEntries(
          days.map((d) => [d, rows.find((r) => String(r.partnerId) === String(x._id) && r.date === d)?.expectedCount ?? null]),
        ),
        receivedToday: received.find((r) => String(r._id) === String(x._id))?.n ?? 0,
      })),
    };
  }

  async setExpected(p, body) {
    const b = await this.branchOf(p);
    if (body.date < istDate() || body.date > addDays(istDate(), 3))
      throw new AppError("VALIDATION_FAILED", "Enter expected counts for today and the next 3 days.");
    const partner = await this.db.m.Partner.findOne({ code: body.partnerCode.toUpperCase() }).lean();
    if (!partner) throw new AppError("NOT_FOUND", "Partner not found.");
    await this.db.m.ExpectedArrival.updateOne(
      { branchId: b._id, partnerId: partner._id, date: body.date },
      { $set: { expectedCount: body.expectedCount, updatedBy: p.userId, isDemo: !!b.isDemo } },
      { upsert: true },
    );
    return { saved: true };
  }

  /** Evening check: a big gap between expected and received today opens an incident for the manager. */
  async checkMismatch() {
    const today = istDate();
    const rows = await this.db.m.ExpectedArrival.find({ date: today, mismatchCheckedAt: null }).lean();
    let opened = 0;
    for (const r of rows) {
      const got = await this.db.m.Parcel.countDocuments({
        branchId: r.branchId,
        partnerId: r.partnerId,
        receivedAt: { $gte: new Date(`${today}T00:00:00+05:30`), $lt: new Date(`${addDays(today, 1)}T00:00:00+05:30`) },
      });
      const diff = got - r.expectedCount;
      if (Math.abs(diff) >= Math.max(5, Math.round(r.expectedCount * 0.1))) {
        const partner = await this.db.m.Partner.findById(r.partnerId).select("name").lean();
        await this.incidents.open({
          type: "ANOMALY",
          severity: Math.abs(diff) >= r.expectedCount * 0.3 ? "HIGH" : "MEDIUM",
          branchId: r.branchId,
          partnerId: r.partnerId,
          note: `${partner?.name ?? "Partner"}: expected ${r.expectedCount} parcels today, received ${got} (${diff > 0 ? "+" : ""}${diff}).`,
          by: { kind: "SYSTEM", name: "System" },
          isDemo: !!r.isDemo,
        });
        opened++;
      }
      await this.db.m.ExpectedArrival.updateOne({ _id: r._id }, { $set: { mismatchCheckedAt: new Date() } });
    }
    return { opened };
  }
}

export class IntakeController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [IntakeService];
  }
  static {
    this.classMeta = { tags: ["warehouse"] };
  }
  static {
    this.routes = [
      { method: "get", path: "warehouse/intake", handler: "overview", meta: { perm: ["parcel.receiveScan"] }, args: [{ kind: "me" }] },
      {
        method: "post",
        path: "warehouse/intake",
        handler: "create",
        meta: { perm: ["parcel.receiveScan"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: intakeBody }],
      },
      {
        method: "get",
        path: "warehouse/intake/lookup/:code",
        handler: "lookup",
        meta: { perm: ["parcel.view"] },
        args: [{ kind: "me" }, { kind: "param", name: "code" }],
      },
      {
        method: "get",
        path: "warehouse/expected",
        handler: "expected",
        meta: { perm: ["parcel.view"] },
        args: [{ kind: "me" }, { kind: "query", name: "branchId" }],
      },
      {
        method: "put",
        path: "warehouse/expected",
        handler: "setExpected",
        meta: { perm: ["parcel.receiveScan"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: expectedBody }],
      },
      {
        method: "get",
        path: "parcels/approvals",
        handler: "pending",
        meta: { perm: ["slotPlan.approve"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query", name: "branchId" }],
      },
      {
        method: "post",
        path: "parcels/approvals",
        handler: "decide",
        status: 200,
        meta: { perm: ["slotPlan.approve"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: approvalBody }],
      },
    ];
  }
  constructor(svc) {
    this.svc = svc;
  }
  overview(p) {
    return this.svc.overview(p);
  }
  create(p, b) {
    return this.svc.create(p, b);
  }
  lookup(p, code) {
    return this.svc.lookup(p, code);
  }
  expected(p, branchId) {
    return this.svc.expected(p, branchId);
  }
  setExpected(p, b) {
    return this.svc.setExpected(p, b);
  }
  pending(p, g, branchId) {
    return this.svc.pending(p, g, branchId);
  }
  decide(p, g, b) {
    return this.svc.decide(p, g, b);
  }
}
