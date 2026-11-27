import request from "supertest";
import { testEnv } from "./env.js";
testEnv();
let app = null;
export async function getApp() {
  if (app) return app;
  const { createApp } = await import("../src/app.js");
  app = await createApp({ listen: false });
  return app;
}
export async function closeApp() {
  if (app) await app.close();
  app = null;
  const { closeRedis } = await import("../src/common/redis.js");
  await closeRedis();
}
export const http = async () => request((await getApp()).getHttpServer());
const tokens = new Map();
/** Demo login (DEMO_MODE) as one of the seeded accounts; cached per account. */
export async function token(account) {
  if (tokens.has(account)) return tokens.get(account);
  // Each test account signs in from its own client address, like separate devices, so the per address sign in limit
  // (5 a minute) does not block a long test run.
  const r = await (
    await http()
  )
    .post("/api/v1/auth/demo-login")
    .set("X-Forwarded-For", `10.20.${tokens.size}.${Math.floor(Math.random() * 250) + 1}`)
    .send({ account });
  if (r.status !== 200) throw new Error(`demo login ${account}: ${r.status} ${JSON.stringify(r.body)}`);
  tokens.set(account, r.body.accessToken);
  return r.body.accessToken;
}
export const auth = (t) => ({ Authorization: `Bearer ${t}` });
let n = 0;
export const key = () => `test-${Date.now()}-${++n}`;
export const PASSWORDS = { superAdmin: "DemoOnly!Owner2026", hydManager: "DemoOnly!Hyd2026" };
export const USERNAMES = { superAdmin: "owner.admin", hydManager: "hyd.manager" };
/** Confirms the session password so @Reauth endpoints accept the next call (02 §6). */
export async function reauth(account) {
  const r = await (
    await http()
  )
    .post("/api/v1/auth/reauth")
    .set(auth(await token(account)))
    .send({ password: PASSWORDS[account] });
  if (r.status >= 300) throw new Error(`reauth failed ${r.status} ${JSON.stringify(r.body)}`);
}
