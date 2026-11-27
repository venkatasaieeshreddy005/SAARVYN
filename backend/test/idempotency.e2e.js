import { auth, closeApp, http, token } from "./helpers.js";
describe("idempotency", () => {
  afterAll(closeApp);
  it("replays the first response for the same Idempotency-Key", async () => {
    const h = await http();
    const t = await token("hydManager");
    const k = `idem-${Date.now()}`;
    const body = { type: "AGENT_UNABLE", severity: "LOW", note: "Idempotency test" };
    const a = await h.post("/api/v1/incidents").set(auth(t)).set("Idempotency-Key", k).send(body);
    const b = await h.post("/api/v1/incidents").set(auth(t)).set("Idempotency-Key", k).send(body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(a.status);
    expect(b.body.code).toBe(a.body.code);
  });
  it("validates bodies with field errors", async () => {
    const r = await (
      await http()
    )
      .post("/api/v1/incidents")
      .set(auth(await token("hydManager")))
      .set("Idempotency-Key", `v-${Date.now()}`)
      .send({ type: "NOPE" });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_FAILED");
  });
  it("rejects Mongo operator keys in bodies", async () => {
    const r = await (
      await http()
    )
      .post("/api/v1/incidents")
      .set(auth(await token("hydManager")))
      .set("Idempotency-Key", `m-${Date.now()}`)
      .send({ type: "AGENT_UNABLE", severity: "LOW", note: { $gt: "" } });
    expect(r.status).toBe(400);
  });
});
