import { DEMO_ACCOUNTS } from "@saarvyn/shared";
import { expect, request } from "@playwright/test";
export const API = process.env.API_URL ?? "http://localhost:4000";
export const MAILPIT = process.env.MAILPIT_URL ?? "http://localhost:8025";
const PASSWORDS = {
  superAdmin: "DemoOnly!Owner2026",
  opsAdmin: "DemoOnly!Ops2026",
  hydManager: "DemoOnly!Hyd2026",
  blrManager: "DemoOnly!Blr2026",
  hydWarehouse: "DemoOnly!Wh2026",
  hydAgent: "DemoOnly!Agent2026",
  support: "DemoOnly!Support2026",
  amazonPartner: "DemoOnly!Partner2026",
  customer: "DemoOnly!Customer2026",
};
const RE_AUTH = new Set(["superAdmin", "hydManager", "blrManager"]);
let n = 0;
export const key = () => `e2e-${Date.now()}-${++n}`;
/** Skips the first visit intro and cookie notice so journeys start on the page itself. */
export async function quiet(page) {
  await page.addInitScript(() => {
    localStorage.setItem("sar_intro_seen", "1");
    document.cookie = "sar_cookie_ok=1; path=/";
  });
}
/** Signs in with the seeded username and password and waits for the role home. */
export async function loginAs(page, account) {
  await quiet(page);
  // Sign in is rate limited per IP; a long run of journeys can hit it, so wait and retry.
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.goto("/login");
    await page.getByLabel("Username or email").fill(DEMO_ACCOUNTS[account].username);
    await page.locator('input[type="password"]').first().fill(PASSWORDS[account]);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const ok = await page
      .waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15_000 })
      .then(
        () => true,
        () => false,
      );
    if (ok) return;
    await page.waitForTimeout(20_000);
  }
  throw new Error(`Could not sign in as ${account}`);
}
/** API client with a demo login token, for setup and verification around UI steps. */
export async function apiAs(account) {
  const anon = await request.newContext({ baseURL: API });
  let r = await anon.post("/api/v1/auth/demo-login", { data: { account } });
  for (let i = 0; i < 4 && r.status() === 429; i++) {
    await new Promise((ok) => setTimeout(ok, 20_000));
    r = await anon.post("/api/v1/auth/demo-login", { data: { account } });
  }
  expect(r.status(), `demo login ${account}`).toBe(200);
  const token = (await r.json()).accessToken;
  const ctx = await request.newContext({ baseURL: API, extraHTTPHeaders: { Authorization: `Bearer ${token}` } });
  const call = async (method, path, body) => {
    const res = await ctx.fetch(`/api/v1${path}`, {
      method,
      data: body,
      headers: method === "GET" ? {} : { "Idempotency-Key": key() },
    });
    const text = await res.text();
    return { status: res.status(), body: text ? JSON.parse(text) : {} };
  };
  if (RE_AUTH.has(account)) await call("POST", "/auth/reauth", { password: PASSWORDS[account] });
  return { ctx, token, call };
}
/** Latest Mailpit messages matching a subject or recipient. */
export async function mails(query) {
  const ctx = await request.newContext({ baseURL: MAILPIT });
  const r = await ctx.get(`/api/v1/search?query=${encodeURIComponent(query)}`);
  if (!r.ok()) return [];
  return (await r.json()).messages ?? [];
}
export async function mailBody(id) {
  const ctx = await request.newContext({ baseURL: MAILPIT });
  return await (await ctx.get(`/api/v1/message/${id}`)).json();
}
export async function runJob(name) {
  const a = await apiAs("superAdmin");
  const r = await a.call("POST", `/demo/jobs/${name}/run`);
  expect(r.status, `job ${name}`).toBe(200);
  return r.body;
}
export const tomorrow = () => new Date(Date.now() + 330 * 60_000 + 86_400_000).toISOString().slice(0, 10);
export const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/**
 * Starts the agent's shift the real way: the warehouse operator sends the start code, the agent enters it.
 * Returns false when the agent cannot start now (outside the shift window ±60 minutes or no shift today).
 */
export async function startShift(
  agentAccount = "hydAgent",
  warehouseAccount = "hydWarehouse",
  username = "hyd.agent01",
) {
  const agent = await apiAs(agentAccount);
  if ((await agent.call("GET", "/agent/today")).body.onShift) return true;
  const admin = await apiAs("superAdmin");
  const wh = await apiAs(warehouseAccount);
  const me = (await admin.call("GET", `/demo/shift-code/${username}`)).body;
  const row = (await wh.call("GET", "/warehouse/shift-start")).body.agents?.find((a) => a.code === me.agent);
  if (!row) return false;
  if ((await wh.call("POST", `/warehouse/shift-start/${row.agentId}/send-code`)).status >= 300) return false;
  const { code } = (await admin.call("GET", `/demo/shift-code/${username}`)).body;
  const r = await agent.call("POST", "/agent/shift/start", {
    code,
    location: { lat: 17.45, lng: 78.39 },
    consentVersion: "loc-2026-01",
  });
  return r.status < 300;
}
