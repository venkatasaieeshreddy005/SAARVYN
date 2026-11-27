import { addDays, istDate } from "@saarvyn/shared";
import { auth, closeApp, getApp, http, key, reauth, token } from "./helpers.js";
/** Write paths across modules: tickets, incidents, people, shifts, returns, finance, settings, simulator, privacy. */
describe("operations", () => {
  afterAll(closeApp);
  const post = async (acct, path, body = {}) =>
    (await http())
      .post(`/api/v1${path}`)
      .set(auth(await token(acct)))
      .set("Idempotency-Key", key())
      .send(body);
  const patch = async (acct, path, body) =>
    (await http())
      .patch(`/api/v1${path}`)
      .set(auth(await token(acct)))
      .set("Idempotency-Key", key())
      .send(body);
  const put = async (acct, path, body) =>
    (await http())
      .put(`/api/v1${path}`)
      .set(auth(await token(acct)))
      .set("Idempotency-Key", key())
      .send(body);
  const get = async (acct, path) => (await http()).get(`/api/v1${path}`).set(auth(await token(acct)));
  it("runs a support ticket from customer to resolution with AI suggestion and escalation", async () => {
    const parcels = await get("customer", "/me/parcels");
    const pid = parcels.body.scheduled[0]?._id ?? parcels.body.delivered[0]._id;
    const t = await post("customer", "/tickets", {
      subject: "Where is my parcel",
      message: "It has not arrived yet, please check.",
      parcelId: pid,
    });
    expect(t.status).toBe(201);
    const id = t.body._id ?? t.body.id;
    expect((await post("support", `/tickets/${id}/ai-suggest`)).status).toBeLessThan(300);
    expect(
      (await post("support", `/tickets/${id}/messages`, { text: "Checking with the branch.", internal: false })).status,
    ).toBeLessThan(300);
    expect(
      (await post("support", `/tickets/${id}/messages`, { text: "Internal: route delayed.", internal: true })).status,
    ).toBeLessThan(300);
    const cust = await get("customer", `/tickets/${id}`);
    expect(JSON.stringify(cust.body)).not.toContain("Internal: route delayed.");
    expect(
      (await post("support", `/tickets/${id}/escalate`, { to: "BRANCH_MANAGER", reason: "Needs the branch" })).status,
    ).toBeLessThan(300);
    expect(
      (
        await post("hydManager", `/tickets/${id}/resolve`, {
          outcome: "ANSWERED",
          text: "Delivered in the next window.",
        })
      ).status,
    ).toBeLessThan(300);
  });
  it("opens, works and resolves an incident with a hold and release", async () => {
    const list = await get("hydManager", "/parcels?status=SCHEDULED&pageSize=25");
    const p = list.body.items[0];
    const inc = await post("hydManager", "/incidents", {
      type: "WRONG_ADDRESS",
      severity: "MEDIUM",
      parcelId: p.code,
      note: "Customer moved",
      hold: true,
    });
    expect(inc.status).toBe(201);
    const id = inc.body._id ?? inc.body.id;
    expect((await get("hydManager", `/parcels/${p.code}`)).body.status).toBe("ON_HOLD");
    expect(
      (await patch("hydManager", `/incidents/${id}`, { note: "Called the customer", status: "IN_PROGRESS" })).status,
    ).toBe(200);
    const res = await post("hydManager", `/incidents/${id}/resolve`, {
      code: "ADDRESS_CORRECTED",
      text: "New address confirmed",
      release: true,
    });
    expect(res.status).toBeLessThan(300);
    expect((await get("hydManager", `/parcels/${p.code}`)).body.status).not.toBe("ON_HOLD");
  });
  it("manages people: employee create, edit, reset and deactivate; leave and shifts", async () => {
    const e = await post("hydManager", "/employees", {
      name: "Test Agent",
      email: `agent.${Date.now()}@example.test`,
      phone: "+919811100011",
      role: "DELIVERY_AGENT",
      vehicle: { type: "BIKE", regNo: "TS09 ZZ 0001", capacityUnits: 40, allowsLarge: false, maxStops: 30 },
    });
    if (e.status !== 201) console.log("EMP FAIL", JSON.stringify(e.body));
    expect(e.status).toBe(201);
    const eid = e.body._id ?? e.body.id ?? e.body.employeeId;
    expect((await patch("hydManager", `/employees/${eid}`, { phone: "+919811100012" })).status).toBe(200);
    await reauth("hydManager");
    expect((await post("hydManager", `/employees/${eid}/reset-password`)).status).toBeLessThan(300);
    expect((await post("hydManager", `/employees/${eid}/deactivate`)).status).toBeLessThan(300);
    const leave = await post("hydAgent", "/leave-requests", {
      from: addDays(istDate(), 10),
      to: addDays(istDate(), 11),
      type: "CASUAL",
      reason: "Wedding",
    });
    expect(leave.status).toBe(201);
    expect(
      (await post("hydManager", `/leave-requests/${leave.body._id ?? leave.body.id}/decide`, { decision: "APPROVED" }))
        .status,
    ).toBeLessThan(300);
    const week = addDays(istDate(), 14);
    const shifts = await get("hydManager", `/shifts?from=${week}&to=${addDays(week, 6)}`);
    const agent = shifts.body.agents[0].id;
    expect(
      (
        await put("hydManager", "/shifts/bulk", {
          branchId: "HYD-001",
          shifts: [{ agentId: agent, date: week, template: "EVENING" }],
        })
      ).status,
    ).toBeLessThan(300);
    const sug = await post("hydManager", "/shifts/suggest", { branchId: "HYD-001", weekStart: week });
    expect(sug.status).toBeLessThan(300);
    expect((await post("hydManager", `/shifts/suggest/${sug.body.decisionId}/apply`)).status).toBeLessThan(300);
    expect(
      (
        await post("hydAgent", "/availability-reports", {
          kind: "VEHICLE_PROBLEM",
          from: new Date().toISOString(),
          note: "Flat tyre",
        })
      ).status,
    ).toBeLessThan(300);
  });
  it("creates a branch from a planned city with warehouse and PIN codes", async () => {
    await reauth("superAdmin");
    const planned = await get("superAdmin", "/planned-cities");
    const c = planned.body.items.find((x) => x.code === "CHN-001") ?? planned.body.items[1];
    const b = await post("superAdmin", "/branches", {
      city: c.city,
      code: c.code,
      state: c.state,
      fromPlannedId: c._id,
    });
    expect(b.status).toBeLessThan(300);
    const id = b.body.id ?? b.body._id;
    const w = await post("superAdmin", "/warehouses", {
      branchId: id,
      name: `${c.city} hub`,
      address: "Industrial estate",
      location: { lat: 13.0, lng: 80.2 },
      capacityUnits: 600,
      dockHours: { open: "07:00", close: "22:00" },
    });
    expect(w.status).toBeLessThan(300);
    expect(
      (await post("superAdmin", `/branches/${id}/pin-codes`, { pins: [{ pin: "600001", locality: "Parrys" }] })).status,
    ).toBeLessThan(300);
    expect(
      (
        await put("superAdmin", `/branches/${id}/slot-settings`, {
          windowsEnabled: ["W1", "W2", "W3", "W4"],
          bufferPct: 10,
          maxStopsBike: 30,
          maxStopsVan: 40,
          autonomyMode: "ASSISTED",
        })
      ).status,
    ).toBeLessThan(300);
    const check = await get("superAdmin", `/branches/${id}/checklist`);
    expect(check.body.canActivate).toBe(true);
  });
  it("updates settings, autonomy and AI services with re-authentication", async () => {
    await reauth("superAdmin");
    expect((await patch("superAdmin", "/settings", { otp: { maxTries: 3 } })).status).toBe(200);
    expect(
      (await put("superAdmin", "/ai/autonomy", { branches: [{ branchId: "BLR-001", mode: "ASSISTED" }] })).status,
    ).toBeLessThan(300);
    expect((await put("superAdmin", "/ai/services", { capability: "AI-23", enabled: false })).status).toBeLessThan(300);
    expect((await put("superAdmin", "/ai/services", { capability: "AI-23", enabled: true })).status).toBeLessThan(300);
  });
  it("returns: partner creates, customer books a pickup window, partner cancels another", async () => {
    const delivered = await get("amazonPartner", "/parcels?status=DELIVERED&pageSize=25");
    const r = await post("amazonPartner", "/returns", {
      parcelId: delivered.body.items[5].code,
      reason: "Changed mind",
      withExchange: false,
    });
    expect(r.status).toBeLessThan(300);
    const r2 = await post("amazonPartner", "/returns", {
      parcelId: delivered.body.items[6].code,
      reason: "Duplicate order",
      withExchange: false,
    });
    expect(
      (await post("amazonPartner", `/returns/${r2.body._id ?? r2.body.id}/cancel`, { reason: "Partner cancelled" }))
        .status,
    ).toBeLessThan(300);
  });
  it("finance: invoices, adjustments and ledger export", async () => {
    await reauth("superAdmin");
    const month = istDate().slice(0, 7);
    expect((await post("superAdmin", "/finance/invoices/generate", { month })).status).toBeLessThan(300);
    const inv = await get("superAdmin", "/finance/invoices");
    if (inv.body.items.length) {
      const i = inv.body.items[0];
      expect(
        (await (await http()).get(`/api/v1/finance/invoices/${i._id}/pdf`).set(auth(await token("superAdmin"))))
          .headers["content-type"],
      ).toContain("pdf");
      expect((await patch("superAdmin", `/finance/invoices/${i._id}`, { status: "SENT" })).status).toBe(200);
    }
    expect(
      (
        await post("superAdmin", "/finance/adjustments", {
          branchId: "HYD-001",
          amountPaise: -5000,
          date: istDate(),
          reason: "Fuel claim",
        })
      ).status,
    ).toBeLessThan(300);
    const csv = await (await http()).get("/api/v1/finance/ledger.csv").set(auth(await token("superAdmin")));
    expect(csv.headers["content-type"]).toContain("csv");
    expect((await post("hydManager", `/reports/generate?date=${addDays(istDate(), -1)}`)).status).toBeLessThan(300);
  });
  it("customer self service: preferences, addresses, data export and requests", async () => {
    expect(
      (await patch("customer", "/me/preferences", { windows: ["W3", "W4"], combineDeliveries: true })).status,
    ).toBe(200);
    const a = await post("customer", "/me/addresses", {
      label: "Office",
      line1: "Tower B, Cyber Towers",
      locality: "Madhapur",
      city: "Hyderabad",
      pin: "500081",
      isDefault: false,
    });
    expect(a.status).toBeLessThan(300);
    expect((await post("customer", "/me/data-export")).status).toBeLessThan(300);
    expect(
      (await post("customer", "/me/data-requests", { type: "CORRECTION", notes: "Spelling of my name" })).status,
    ).toBeLessThan(300);
  });
  it("public site: lead, contact, network stats and data request with an email code", async () => {
    const h = await http();
    expect(
      (
        await h
          .post("/api/v1/public/leads")
          .set("Idempotency-Key", key())
          .send({ name: "Asha", email: "asha@example.test", company: "Shop", consent: true })
      ).status,
    ).toBe(201);
    expect(
      (
        await h
          .post("/api/v1/public/contact")
          .set("Idempotency-Key", key())
          .send({ name: "Asha", email: "asha@example.test", message: "Hello there", consent: true })
      ).status,
    ).toBeLessThan(300);
    expect((await h.get("/api/v1/public/network-stats")).body.simulated).toBe(true);
    expect(
      (await h.post("/api/v1/public/data-requests/code").send({ email: "priya.sharma@saarvyn.test" })).status,
    ).toBe(202);
    const bad = await h
      .post("/api/v1/public/data-requests")
      .set("Idempotency-Key", key())
      .send({ email: "priya.sharma@saarvyn.test", type: "ACCESS", emailCode: "000000" });
    expect(bad.status).toBe(400);
  });
  it("demo: simulator push, speed, status and job runs", async () => {
    const push = await post("superAdmin", "/demo/partner-simulator/push", {
      partnerCode: "FKP",
      branchCode: "BLR-001",
      count: 5,
      includeInvalid: true,
    });
    expect(push.status).toBeLessThan(300);
    // The simulator calls the partner API over HTTP; under supertest no server listens, so only the outer call is checked.
    expect(push.body.request).toBeTruthy();
    expect((await put("superAdmin", "/demo/simulator/speed", { speed: 5 })).status).toBeLessThan(300);
    const wi = await post("superAdmin", "/ai/whatif", {
      branchId: "HYD-001",
      date: addDays(istDate(), 1),
      demandChangePct: 20,
    });
    expect(wi.status).toBeLessThan(300);
    expect(wi.body.fallbackUsed).toBe(true);
    expect(wi.body.recommendedAgents).toBeGreaterThan(0);
    expect((await post("hydManager", "/ai/risk-check/run")).status).toBeLessThan(300);
    const { DB } = await import("../src/common/core.js");
    const db = (await getApp()).get(DB);
    // slots.close closes tomorrow's plans; reopen them afterwards so later suites can still book windows.
    const open = (await db.m.SlotPlan.find({ status: "OPEN" }).select("_id").lean()).map((x) => x._id);
    for (const job of [
      "metrics.rollup",
      "otp.expire",
      "ai.partnerMonitor",
      "attendance.markAbsent",
      "ai.riskCheck",
      "slots.close",
    ])
      expect((await post("superAdmin", `/demo/jobs/${job}/run`)).status).toBe(200);
    await db.m.SlotPlan.updateMany({ _id: { $in: open } }, { $set: { status: "OPEN" } });
    expect(await db.m.JobRun.countDocuments()).toBeGreaterThan(0);
  });
  it("agent self service: shift start with consent, location batch, route change request, shift end", async () => {
    const body = { location: { lat: 17.45, lng: 78.39 }, consentVersion: "loc-2026-01" };
    // Without the warehouse start code the shift cannot start.
    expect((await post("hydAgent", "/agent/shift/start", body)).status).toBe(400);
    expect((await post("hydAgent", "/agent/shift/start", { ...body, code: "000000" })).status).toBeGreaterThanOrEqual(
      400,
    );
    // The warehouse operator sends the code (only inside the shift window ±60 minutes, so 409 outside it).
    const me = (await get("superAdmin", "/demo/shift-code/hyd.agent01")).body;
    const board = (await get("hydWarehouse", "/warehouse/shift-start")).body;
    const row = board.agents.find((a) => a.code === me.agent);
    expect(row).toBeTruthy();
    const sent = await post("hydWarehouse", `/warehouse/shift-start/${row.agentId}/send-code`);
    expect([200, 201, 409]).toContain(sent.status);
    if (sent.status < 300) {
      const { code } = (await get("superAdmin", "/demo/shift-code/hyd.agent01")).body;
      expect(code).toMatch(/^\d{6}$/);
      const start = await post("hydAgent", "/agent/shift/start", { ...body, code });
      expect([200, 409]).toContain(start.status);
      // A used code cannot start the shift again.
      if (start.status === 200)
        expect((await post("hydAgent", "/agent/shift/start", { ...body, code })).status).toBeGreaterThanOrEqual(400);
    }
    expect(
      (
        await post("hydAgent", "/agent/location", {
          points: [{ at: new Date().toISOString(), lat: 17.451, lng: 78.391 }],
        })
      ).status,
    ).toBe(200);
    expect(
      (await post("hydAgent", "/agent/route/change-request", { reason: "Stops 3 and 4 share a building" })).status,
    ).toBeLessThan(300);
    expect((await get("hydAgent", "/agent/offline-key")).body.key).toBeTruthy();
  });
  it("warehouse intake: expected arrivals, hand-entered parcel, manager approval, lookup", async () => {
    const exp = await get("hydWarehouse", "/warehouse/expected");
    expect(exp.status).toBe(200);
    expect(exp.body.days).toHaveLength(4);
    const partner = exp.body.partners[0].code;
    expect(
      (
        await put("hydWarehouse", "/warehouse/expected", {
          partnerCode: partner,
          date: exp.body.days[1],
          expectedCount: 42,
        })
      ).status,
    ).toBe(200);
    expect((await get("hydWarehouse", "/warehouse/expected")).body.partners[0].expected[exp.body.days[1]]).toBe(42);
    const ov = (await get("hydWarehouse", "/warehouse/intake")).body;
    const entry = {
      partnerCode: partner,
      customer: { name: "Intake Test", email: "intake.test@saarvyn.test", phone: "9876500099" },
      address: { line1: "7 Test Road", pin: ov.pins[0].pin },
      size: "S",
    };
    expect(
      (await post("hydWarehouse", "/warehouse/intake", { ...entry, customer: { ...entry.customer, phone: "12345" } }))
        .status,
    ).toBe(400);
    const made = await post("hydWarehouse", "/warehouse/intake", entry);
    expect(made.status).toBeLessThan(300);
    expect(made.body.code).toBe(ov.nextId);
    expect(made.body.approval).toBe("PENDING");
    // The warehouse cannot approve its own entry.
    expect((await get("hydWarehouse", "/parcels/approvals")).status).toBe(403);
    const list = (await get("hydManager", "/parcels/approvals")).body.items;
    const mine = list.find((x) => x.code === made.body.code);
    expect(mine).toBeTruthy();
    expect(
      (await post("hydManager", "/parcels/approvals", { parcelIds: [mine.id], decision: "APPROVE" })).body.done,
    ).toBe(1);
    const found = (await get("hydWarehouse", `/warehouse/intake/lookup/${made.body.code}`)).body;
    expect(found.approval).toBe("APPROVED");
    expect(["RECEIVED", "AWAITING_SLOT"]).toContain(found.status); // the slot offer follows asynchronously
  });
});
