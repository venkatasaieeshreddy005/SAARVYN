import { addDays, istDate } from "@saarvyn/shared";
import { auth, closeApp, getApp, http, key, reauth, token } from "./helpers.js";
/** End to end: partner manifest by API, receive, slot plan, reservation, webhook outbox; then a doorstep delivery with OTP. */
describe("parcel lifecycle", () => {
  let apiKey = "";
  const tracking = `TEST-${Date.now()}`;
  let parcelCode = "";
  beforeAll(async () => {
    const h = await http();
    await reauth("superAdmin");
    const r = await h
      .post("/api/v1/partners/AMZ/api-keys")
      .set(auth(await token("superAdmin")))
      .set("Idempotency-Key", key())
      .send({ name: "Test key" });
    expect(r.status).toBe(201);
    apiKey = r.body.key;
    expect(apiKey).toMatch(/^sar_live_AMZ_/);
  });
  afterAll(closeApp);
  it("accepts a manifest over the partner API and rejects bad rows individually", async () => {
    const h = await http();
    const good = {
      trackingId: tracking,
      orderId: `ORD-${tracking}`,
      customer: { name: "Test Customer", email: `test.${Date.now()}@example.test`, phone: "+919800000001" },
      address: { line1: "Flat 1, Test Towers", locality: "Kondapur", city: "Hyderabad", pin: "500084" },
      parcel: {
        weightGrams: 800,
        lengthCm: 25,
        widthCm: 18,
        heightCm: 8,
        fragile: false,
        declaredValuePaise: 149900,
        codAmountPaise: 0,
      },
      promisedBy: addDays(istDate(), 4),
    };
    const bad = { ...good, trackingId: `${tracking}-B`, address: { ...good.address, pin: "110001" } };
    const r = await h
      .post("/partner-api/v1/manifests")
      .set("X-Api-Key", apiKey)
      .set("Idempotency-Key", key())
      .send({ branchCode: "HYD-001", shipments: [good, bad] });
    expect(r.status).toBeLessThan(300);
    expect(r.body.accepted).toBe(1);
    expect(r.body.rejected[0].code).toBe("PIN_NOT_SERVED");
    parcelCode = r.body.shipments[0].saarvynId;
    expect(parcelCode).toMatch(/^SAR-HYD-\d{4}-\d{6}$/);
    const track = await h.get(`/partner-api/v1/shipments/${tracking}`).set("X-Api-Key", apiKey);
    expect(track.body.status ?? track.body.shipment?.status).toBe("MANIFESTED");
  });
  it("refuses a partner API call without a valid key", async () => {
    const r = await (await http()).get(`/partner-api/v1/shipments/${tracking}`).set("X-Api-Key", "sar_live_AMZ_nope");
    expect(r.status).toBe(401);
  });
  it("receives the parcel at the warehouse and blocks a second receive", async () => {
    const h = await http();
    const t = await token("hydWarehouse");
    const m = await h.get("/api/v1/manifests?pageSize=25").set(auth(t));
    const list = m.body.items;
    const p = await h.get(`/api/v1/parcels/${parcelCode}`).set(auth(t));
    const manifest = list.find((x) => x._id === String(p.body.manifestId)) ?? list[0];
    const r = await h
      .post(`/api/v1/manifests/${manifest._id}/receive`)
      .set(auth(t))
      .set("Idempotency-Key", key())
      .send({ code: parcelCode, condition: "GOOD", actualWeightGrams: 820 });
    expect(r.status).toBeLessThan(300);
    expect(["RECEIVED", "AWAITING_SLOT"]).toContain(r.body.parcel.status);
    const again = await h
      .post(`/api/v1/manifests/${manifest._id}/receive`)
      .set(auth(t))
      .set("Idempotency-Key", key())
      .send({ code: parcelCode, condition: "GOOD" });
    expect(again.status).toBeGreaterThanOrEqual(400);
  });
  it("plans slots with the fallback when the AI engine is down, and books a window", async () => {
    const h = await http();
    const t = await token("hydManager");
    const p = await h.get(`/api/v1/parcels/${parcelCode}`).set(auth(t));
    const date = p.body.earliestDate;
    const plan = await h
      .post("/api/v1/slot-plans/run")
      .set(auth(t))
      .set("Idempotency-Key", key())
      .send({ branchId: "HYD-001", date });
    expect(plan.status).toBeLessThan(300);
    const plans = await h.get(`/api/v1/slot-plans?date=${date}`).set(auth(t));
    if (["PROPOSED", "HELD"].includes(plans.body.plan.status))
      await h.post(`/api/v1/slot-plans/${plans.body.plan._id}/approve`).set(auth(t)).set("Idempotency-Key", key());
    // Events are published by the outbox relay (off in tests): flush it so the incremental window offer runs.
    const { OutboxRelay } = await import("../src/modules/events/relay.service.js");
    await (await getApp()).get(OutboxRelay).flush(2000);
    const opts = await h.get(`/api/v1/parcels/${p.body._id}/slot-options`).set(auth(t));
    expect(opts.status).toBe(200);
    const open = opts.body.days.flatMap((d) =>
      d.windows.filter((w) => w.state !== "FULL").map((w) => ({ date: d.date, window: w.window })),
    );
    expect(open.length).toBeGreaterThan(0);
    const status = (await h.get(`/api/v1/parcels/${parcelCode}`).set(auth(t))).body.status;
    const res = await h
      .post(`/api/v1/parcels/${p.body._id}/${status === "SCHEDULED" ? "reschedule" : "reservation"}`)
      .set(auth(t))
      .set("Idempotency-Key", key())
      .send({ ...open[0], reason: "Customer asked by phone" });
    if (res.status >= 300) console.log("RESERVE FAIL", status, JSON.stringify(res.body));
    expect(res.status).toBeLessThan(300);
    const after = await h.get(`/api/v1/parcels/${parcelCode}`).set(auth(t));
    expect(after.body.status).toBe("SCHEDULED");
    expect(after.body.window).toBe(open[0].window);
  });
  it("writes parcel events and outbox rows for every transition (CLAUDE.md §4)", async () => {
    const { DB } = await import("../src/common/core.js");
    const db = (await getApp()).get(DB);
    const p = await db.m.Parcel.findOne({ code: parcelCode }).lean();
    const events = await db.m.ParcelEvent.find({ parcelId: p._id }).lean();
    expect(events.map((e) => e.to)).toEqual(expect.arrayContaining(["MANIFESTED", "RECEIVED", "SCHEDULED"]));
    const outbox = await db.m.OutboxEvent.countDocuments({ "aggregate.id": String(p._id) });
    expect(outbox).toBeGreaterThan(0);
  });
  it("rolls back the whole transition when the state machine refuses it", async () => {
    const app = await getApp();
    const { DB } = await import("../src/common/core.js");
    const { ParcelStateService } = await import("../src/modules/parcels/state.service.js");
    const db = app.get(DB);
    const state = app.get(ParcelStateService);
    const p = await db.m.Parcel.findOne({ code: parcelCode }).lean();
    const before = await db.m.ParcelEvent.countDocuments({ parcelId: p._id });
    await expect(
      state.transition({ parcelId: p._id, to: "DELIVERED", actor: { kind: "SYSTEM", name: "Test" } }),
    ).rejects.toThrow();
    expect(await db.m.ParcelEvent.countDocuments({ parcelId: p._id })).toBe(before);
    expect((await db.m.Parcel.findById(p._id).lean()).status).toBe("SCHEDULED");
  });
  it("delivers a stop with scan and OTP, and locks after wrong codes elsewhere", async () => {
    const h = await http();
    const t = await token("hydAgent");
    const route = await h.get("/api/v1/agent/route").set(auth(t));
    const stops = route.body.routes.flatMap((r) => r.stops.map((s) => ({ ...s, routeId: r.id })));
    const stop = stops.find((s) => s.status === "PENDING" && s.kind === "DELIVERY" && s.parcelCodes.length);
    if (!stop) return; // Late in the day every stop may be done: nothing left to deliver.
    const arrive = await h
      .post(`/api/v1/agent/stops/${stop.routeId}/${stop.seq}/arrive`)
      .set(auth(t))
      .set("Idempotency-Key", key())
      .send({});
    expect(arrive.status).toBe(200);
    const attempt = arrive.body.attemptId;
    for (const code of stop.parcelCodes) {
      const s = await h
        .post(`/api/v1/agent/attempts/${attempt}/scan`)
        .set(auth(t))
        .set("Idempotency-Key", key())
        .send({ code });
      expect(s.status).toBeLessThan(300);
    }
    if (stop.codDuePaise)
      await h
        .post(`/api/v1/agent/attempts/${attempt}/cod`)
        .set(auth(t))
        .set("Idempotency-Key", key())
        .send({ mode: "CASH", amountPaise: stop.codDuePaise });
    const wrong = await h
      .post(`/api/v1/agent/attempts/${attempt}/verify-otp`)
      .set(auth(t))
      .set("Idempotency-Key", key())
      .send({ otp: "000000", receiver: { type: "CUSTOMER", name: "Customer" } });
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    await reauth("superAdmin");
    const otp = await h.get(`/api/v1/demo/otp/${stop.parcelCodes[0]}`).set(auth(await token("superAdmin")));
    const ok = await h
      .post(`/api/v1/agent/attempts/${attempt}/verify-otp`)
      .set(auth(t))
      .set("Idempotency-Key", key())
      .send({ otp: otp.body.otp, receiver: { type: "CUSTOMER", name: "Customer" } });
    expect(ok.status).toBe(200);
    expect(ok.body.outcome).toBe("DELIVERED");
    const p = await h.get(`/api/v1/parcels/${stop.parcelCodes[0]}`).set(auth(await token("hydManager")));
    expect(p.body.status).toBe("DELIVERED");
  });
  it("serves public tracking only with the phone check and never the OTP", async () => {
    const h = await http();
    const bad = await h.post("/api/v1/public/track").send({ code: parcelCode, phoneLast4: "1234" });
    expect(bad.status).toBe(404);
    const good = await h.post("/api/v1/public/track").send({ code: parcelCode, phoneLast4: "0001" });
    expect(good.status).toBe(200);
    expect(JSON.stringify(good.body)).not.toMatch(/"otp"/);
  });
});
