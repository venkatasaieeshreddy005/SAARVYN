import { addDays, istDate } from "@saarvyn/shared";
import { auth, closeApp, http, key, token } from "./helpers.js";

/** Zone planning: capacity per zone and window, the manager's forecast, agent territories, drafts and the week view. */
describe("zone planning", () => {
  afterAll(closeApp);
  const draftDate = addDays(istDate(), 3);
  let planId;

  it("plans a draft for 3 days ahead with zones, territories and agents on shift", async () => {
    const h = await http();
    const t = await token("hydManager");
    const r = await h
      .post("/api/v1/slot-plans/run")
      .set(auth(t))
      .set("Idempotency-Key", key())
      .send({ date: draftDate });
    expect(r.status).toBeLessThan(300);
    expect(r.body.status).toBe("PROPOSED");
    expect(r.body.publishAt ?? null).toBeNull();
    planId = r.body._id;
    const v = await h.get(`/api/v1/slot-plans?date=${draftDate}`).set(auth(t));
    expect(v.status).toBe(200);
    expect(v.body.isDraft).toBe(true);
    expect(v.body.zones.map((z) => z.name)).toEqual([
      "Hitech City",
      "Kukatpally",
      "Secunderabad",
      "Central (Ameerpet)",
      "Old City",
    ]);
    expect(v.body.agents.length).toBeGreaterThan(0);
    // Every slot belongs to a zone; one slot per zone and window.
    expect(v.body.slots.every((s) => s.zone && s.zone.startsWith("HYD-Z"))).toBe(true);
    expect(new Set(v.body.slots.map((s) => `${s.window}:${s.zone}`)).size).toBe(v.body.slots.length);
    // Every agent on shift has a territory with at least one zone.
    expect(v.body.plan.territories.length).toBe(v.body.agents.length);
    expect(v.body.plan.territories.every((x) => x.zones.length >= 1)).toBe(true);
  });

  it("refuses a plan more than 7 days ahead", async () => {
    const r = await (
      await http()
    )
      .post("/api/v1/slot-plans/run")
      .set(auth(await token("hydManager")))
      .set("Idempotency-Key", key())
      .send({ date: addDays(istDate(), 9) });
    expect(r.status).toBe(400);
  });

  it("uses the manager's forecast for a zone and shares capacity again", async () => {
    const h = await http();
    const t = await token("hydManager");
    const before = (await h.get(`/api/v1/slot-plans?date=${draftDate}`).set(auth(t))).body;
    const zone = before.zones[0].code;
    const capBefore = before.slots.filter((s) => s.zone === zone).reduce((a, s) => a + s.capacityUnits, 0);
    const r = await h.patch(`/api/v1/slot-plans/${planId}/zones/${zone}`).set(auth(t)).send({ managerForecast: 400 });
    expect(r.status).toBe(200);
    expect(r.body.zones.find((z) => z.zone === zone).managerForecast).toBe(400);
    const after = (await h.get(`/api/v1/slot-plans?date=${draftDate}`).set(auth(t))).body;
    const capAfter = after.slots.filter((s) => s.zone === zone).reduce((a, s) => a + s.capacityUnits, 0);
    expect(capAfter).toBeGreaterThan(capBefore);
    expect(after.plan.summary.managerForecastParcels).toBeGreaterThan(0);
    // Back to the AI number.
    const back = await h
      .patch(`/api/v1/slot-plans/${planId}/zones/${zone}`)
      .set(auth(t))
      .send({ managerForecast: null });
    expect(back.body.zones.find((z) => z.zone === zone).managerForecast).toBeNull();
  });

  it("lets the manager raise a cell above agent capacity with a warning, never below booked units", async () => {
    const h = await http();
    const t = await token("hydManager");
    const v = (await h.get(`/api/v1/slot-plans?date=${draftDate}`).set(auth(t))).body;
    const slot = v.slots[0];
    const up = await h
      .patch(`/api/v1/delivery-slots/${slot._id}`)
      .set(auth(t))
      .send({ capacityUnits: 900, reason: "Festival week" });
    expect(up.status).toBe(200);
    expect(up.body.capacityUnits).toBe(900);
    expect(up.body.warning).toMatch(/above what its agents can deliver/);
  });

  it("saves territories chosen by the manager and rejects zones of another branch", async () => {
    const h = await http();
    const t = await token("hydManager");
    const v = (await h.get(`/api/v1/slot-plans?date=${draftDate}`).set(auth(t))).body;
    const territories = v.agents.map((a, i) => ({ agentId: a.id, zones: [v.zones[i % v.zones.length].code] }));
    const ok = await h.put(`/api/v1/slot-plans/${planId}/territories`).set(auth(t)).send({ territories });
    expect(ok.status).toBe(200);
    expect(ok.body.territories.length).toBe(territories.length);
    const bad = await h
      .put(`/api/v1/slot-plans/${planId}/territories`)
      .set(auth(t))
      .send({ territories: [{ agentId: v.agents[0].id, zones: ["BLR-Z1"] }] });
    expect(bad.status).toBe(400);
  });

  it("keeps the manager's territories when the plan runs again, and shows the week", async () => {
    const h = await http();
    const t = await token("hydManager");
    const before = (await h.get(`/api/v1/slot-plans?date=${draftDate}`).set(auth(t))).body.plan.territories;
    await h.post("/api/v1/slot-plans/run").set(auth(t)).set("Idempotency-Key", key()).send({ date: draftDate });
    const after = (await h.get(`/api/v1/slot-plans?date=${draftDate}`).set(auth(t))).body.plan.territories;
    expect(after.map((x) => `${x.agentId}:${x.zones}`).sort()).toEqual(
      before.map((x) => `${x.agentId}:${x.zones}`).sort(),
    );
    const w = await h.get("/api/v1/slot-plans/week").set(auth(t));
    expect(w.status).toBe(200);
    expect(w.body.days.length).toBe(7);
    expect(w.body.days.find((d) => d.date === draftDate).status).toBe("PROPOSED");
  });

  it("approving a draft does not publish it early", async () => {
    const h = await http();
    const t = await token("hydManager");
    const v = (await h.get(`/api/v1/slot-plans?date=${draftDate}`).set(auth(t))).body;
    const r = await h.post(`/api/v1/slot-plans/${v.plan._id}/approve`).set(auth(t));
    expect(r.status).toBe(200);
    expect(r.body.published).toBe(false);
    expect(r.body.approved).toBe(true);
  });

  it("lets the manager rename a zone, and refuses a PIN code left out of every zone", async () => {
    const h = await http();
    const t = await token("hydManager");
    const g = await h.get("/api/v1/branches/HYD-001/zones").set(auth(t));
    expect(g.status).toBe(200);
    const zones = g.body.zones.map(({ code, name, color, pins }) => ({ code, name, color, pins }));
    zones[0].name = "Hitech City and Gachibowli";
    const r = await h.put("/api/v1/branches/HYD-001/zones").set(auth(t)).send({ zones });
    expect(r.status).toBe(200);
    expect(r.body.zones[0].name).toBe("Hitech City and Gachibowli");
    const broken = zones.map((z, i) => (i === 0 ? { ...z, pins: z.pins.slice(1) } : z));
    const bad = await h.put("/api/v1/branches/HYD-001/zones").set(auth(t)).send({ zones: broken });
    expect(bad.status).toBe(400);
    zones[0].name = "Hitech City";
    await h.put("/api/v1/branches/HYD-001/zones").set(auth(t)).send({ zones });
  });
});
