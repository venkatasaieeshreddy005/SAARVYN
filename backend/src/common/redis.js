import IORedis from "ioredis";
import { config } from "../config.js";
let client = null;
export function redis() {
  if (!client) {
    client = new IORedis(config().REDIS_URL, {
      maxRetriesPerRequest: null,
      lazyConnect: false,
      enableOfflineQueue: true,
    });
    client.on("error", () => undefined);
  }
  return client;
}
export function newRedis() {
  const c = new IORedis(config().REDIS_URL, { maxRetriesPerRequest: null });
  c.on("error", () => undefined);
  return c;
}
export async function closeRedis() {
  if (client) {
    await client.quit().catch(() => undefined);
    client = null;
  }
}
/** Redis lock so two API instances never run the same job twice (07 §2). */
export async function withLock(key, ttlSec, fn) {
  const r = redis();
  const ok = await r.set(`sar:lock:${key}`, String(process.pid), "EX", ttlSec, "NX");
  if (!ok) return "LOCKED";
  try {
    return await fn();
  } finally {
    await r.del(`sar:lock:${key}`);
  }
}
/**
 * Short lived read cache for heavy dashboards (13 §6: live counters cached 10 s). Stale while revalidate: after the
 * TTL the last value is served while one background refresh runs, so a rush never waits on the heavy query.
 */
const inflight = new Map();
export async function cached(key, ttlSec, fn) {
  const k = `sar:cache:${key}`;
  const refresh = () => {
    const running = inflight.get(k);
    if (running) return running;
    const p = fn()
      .then(async (v) => {
        await redis()
          .set(k, JSON.stringify({ v, exp: Date.now() + ttlSec * 1000 }), "EX", ttlSec * 30)
          .catch(() => undefined);
        return v;
      })
      .finally(() => inflight.delete(k));
    inflight.set(k, p);
    return p;
  };
  let hit = null;
  try {
    const raw = await redis().get(k);
    hit = raw ? JSON.parse(raw) : null;
  } catch {
    return fn();
  }
  if (!hit) return refresh();
  if (hit.exp < Date.now()) void refresh().catch(() => undefined);
  return hit.v;
}
