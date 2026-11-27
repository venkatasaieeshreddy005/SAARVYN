import { auth, closeApp, http, reauth, token } from "./helpers.js";

/** Reads a Server Sent Events chat reply into { text, tools }. */
function readSse(raw) {
  let text = "";
  const tools = [];
  for (const block of raw.split("\n\n")) {
    const ev = block.match(/^event: (.+)$/m)?.[1];
    const data = block.match(/^data: (.+)$/m)?.[1];
    if (!ev || !data) continue;
    const d = JSON.parse(data);
    if (ev === "delta") text += d.text;
    if (ev === "tool") tools.push(d.name);
  }
  return { text, tools };
}

describe("built in assistant", () => {
  afterAll(closeApp);
  const ask = async (account, message) => {
    const r = await (
      await http()
    )
      .post("/api/v1/ai/chat")
      .set(auth(await token(account)))
      .set("Accept", "text/event-stream")
      .send({ message })
      .buffer(true)
      .parse((res, cb) => {
        let s = "";
        res.on("data", (c) => (s += c));
        res.on("end", () => cb(null, s));
      });
    expect(r.status).toBe(200);
    return readSse(r.body);
  };

  it("answers a manager's question about tomorrow from the forecast tool, without any API key", async () => {
    const a = await ask("hydManager", "What does tomorrow look like?");
    expect(a.tools).toContain("forecast_tomorrow");
    expect(a.text).toMatch(/expects about \d+/);
  });

  it("finds a parcel by its code", async () => {
    const a = await ask("superAdmin", "Where is SAR-HYD-2026-000001?");
    expect(a.tools).toContain("find_parcel");
    expect(a.text).toMatch(/SAR-HYD-2026-000001|No parcel/);
  });

  it("runs a what if with the percentage from the question", async () => {
    const a = await ask("hydManager", "What if demand grows 30%?");
    expect(a.tools).toContain("run_whatif");
    expect(a.text).toMatch(/demand \+30%/);
  });

  it("still refuses another branch for a manager", async () => {
    const a = await ask("hydManager", "How is Bengaluru doing?");
    expect(a.text).toMatch(/only answer about your own branch/);
  });
});

describe("temporary passwords and the people directory", () => {
  afterAll(closeApp);

  it("lists company accounts for the Super Admin", async () => {
    const r = await (await http()).get("/api/v1/users?role=DELIVERY_AGENT").set(auth(await token("superAdmin")));
    expect(r.status).toBe(200);
    expect(r.body.items.length).toBeGreaterThanOrEqual(10);
    expect(r.body.items[0]).toHaveProperty("username");
  });

  it("does not let a branch manager set temporary passwords", async () => {
    const h = await http();
    const list = await h.get("/api/v1/users?role=DELIVERY_AGENT").set(auth(await token("superAdmin")));
    const r = await h
      .post(`/api/v1/users/${list.body.items[0].id}/temporary-password`)
      .set(auth(await token("hydManager")));
    expect(r.status).toBe(403);
  });

  it("asks the Super Admin to confirm, then sets a temporary password that must be changed", async () => {
    const h = await http();
    const sa = await token("superAdmin");
    const agent = (await h.get("/api/v1/users?q=blr.agent05").set(auth(sa))).body.items[0];
    const first = await h.post(`/api/v1/users/${agent.id}/temporary-password`).set(auth(sa));
    expect(first.status).toBe(401);
    expect(first.body.error.code).toBe("REAUTH_REQUIRED");
    await reauth("superAdmin");
    const r = await h.post(`/api/v1/users/${agent.id}/temporary-password`).set(auth(sa));
    expect(r.status).toBe(200);
    expect(r.body.temporaryPassword).toMatch(/^[A-Za-z]+-[A-Za-z]+-\d{4}!$/);
    const login = await h
      .post("/api/v1/auth/login")
      .set("X-Forwarded-For", "10.99.0.1")
      .send({ identifier: "blr.agent05", password: r.body.temporaryPassword });
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);
    const old = await h
      .post("/api/v1/auth/login")
      .set("X-Forwarded-For", "10.99.0.2")
      .send({ identifier: "blr.agent05", password: "DemoOnly!Agent2026" });
    expect(old.status).toBe(401);
  });

  it("refuses a temporary password for the Super Admin account", async () => {
    const h = await http();
    const sa = await token("superAdmin");
    await reauth("superAdmin");
    const me = (await h.get("/api/v1/users?role=SUPER_ADMIN").set(auth(sa))).body.items[0];
    const r = await h.post(`/api/v1/users/${me.id}/temporary-password`).set(auth(sa));
    expect(r.status).toBe(403);
  });
});

describe("live operations", () => {
  afterAll(closeApp);
  it("shows agents with zones and progress, and every parcel of the day with its agent", async () => {
    const r = await (await http()).get("/api/v1/live-ops").set(auth(await token("hydManager")));
    expect(r.status).toBe(200);
    expect(r.body.zones.length).toBe(5);
    expect(r.body.agents.length).toBeGreaterThan(0);
    expect(r.body.agents[0]).toHaveProperty("progress.total");
    expect(r.body.parcels.length).toBeGreaterThan(0);
    expect(r.body.summary.total).toBe(r.body.parcels.length);
    expect(r.body.parcels.some((p) => p.agentName)).toBe(true);
  });
  it("keeps a manager inside their own branch", async () => {
    const r = await (await http()).get("/api/v1/live-ops?branchId=BLR-001").set(auth(await token("hydManager")));
    expect(r.status).toBe(200);
    expect(r.body.branch.code).toBe("HYD-001");
  });
});
