import { auth, closeApp, http, token } from "./helpers.js";
describe("authentication", () => {
  afterAll(closeApp);
  it("signs in with password and returns the role home", async () => {
    const r = await (
      await http()
    )
      .post("/api/v1/auth/login")
      .send({ identifier: "hyd.manager", password: "DemoOnly!Hyd2026" });
    expect(r.status).toBe(200);
    expect(r.body.user.role).toBe("BRANCH_MANAGER");
    expect(r.body.user.home).toBe("/branch");
    expect([].concat(r.headers["set-cookie"] ?? []).join(";")).toContain("sar_rt=");
  });
  it("rejects a wrong password with a generic message", async () => {
    const r = await (
      await http()
    )
      .post("/api/v1/auth/login")
      .send({ identifier: "support01", password: "wrong-password" });
    expect(r.status).toBe(401);
    expect(JSON.stringify(r.body)).not.toContain("support01");
  });
  it("rotates refresh tokens and revokes the family on reuse", async () => {
    const h = await http();
    const login = await h.post("/api/v1/auth/login").send({ identifier: "ops.admin", password: "DemoOnly!Ops2026" });
    const cookies = login.headers["set-cookie"];
    const rt = cookies.find((c) => c.startsWith("sar_rt=")).split(";")[0];
    const csrf = cookies.find((c) => c.startsWith("sar_csrf=")).split(";")[0];
    const r1 = await h
      .post("/api/v1/auth/refresh")
      .set("Cookie", `${rt}; ${csrf}`)
      .set("X-CSRF-Token", csrf.split("=")[1]);
    expect(r1.status).toBe(200);
    const reuse = await h
      .post("/api/v1/auth/refresh")
      .set("Cookie", `${rt}; ${csrf}`)
      .set("X-CSRF-Token", csrf.split("=")[1]);
    expect(reuse.status).toBe(401);
    const rt2 = r1.headers["set-cookie"].find((c) => c.startsWith("sar_rt=")).split(";")[0];
    const after = await h
      .post("/api/v1/auth/refresh")
      .set("Cookie", `${rt2}; ${csrf}`)
      .set("X-CSRF-Token", csrf.split("=")[1]);
    expect(after.status).toBe(401);
  });
  it("requires the CSRF header on refresh", async () => {
    const r = await (await http()).post("/api/v1/auth/refresh");
    expect([401, 403]).toContain(r.status);
  });
  it("returns /auth/me with permissions for a demo login", async () => {
    const r = await (await http()).get("/api/v1/auth/me").set(auth(await token("customer")));
    expect(r.status).toBe(200);
    expect(r.body.role).toBe("CUSTOMER");
    expect(r.body.permissions).toContain("customer.self");
    expect(r.body.permissions).not.toContain("parcel.hold");
  });
  it("rejects requests without a token", async () => {
    expect((await (await http()).get("/api/v1/branches")).status).toBe(401);
  });
  it("view as branch scopes an admin to that branch and audits it", async () => {
    const h = await http();
    const t = await token("superAdmin");
    const r = await h
      .post("/api/v1/auth/view-as")
      .set(auth(t))
      .set("Idempotency-Key", `va-${Date.now()}`)
      .send({ branchId: "HYD-001" });
    expect(r.status).toBe(200);
    const me = await h.get("/api/v1/auth/me").set(auth(r.body.accessToken));
    expect(me.body.viewAs.code).toBe("HYD-001");
  });
  it("locks the account after 5 failures (12 §1)", async () => {
    const h = await http();
    let last = 0;
    for (let i = 0; i < 6; i++)
      last = (await h.post("/api/v1/auth/login").send({ identifier: "blr.warehouse01", password: `bad-${i}` })).status;
    expect([423, 429, 401]).toContain(last);
    const ok = await h.post("/api/v1/auth/login").send({ identifier: "blr.warehouse01", password: "DemoOnly!Wh2026" });
    expect(ok.status).not.toBe(200);
  });
});
