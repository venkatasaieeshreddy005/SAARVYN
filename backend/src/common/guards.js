/**
 * Request checks that run before every route handler (see common/http.js):
 *  1. who is calling (signed in user, partner API key, guest link or nobody),
 *  2. whether their role has the permission the route asks for, and at which scope (ALL, BRANCH, OWN),
 *  3. rate limits (Redis, sliding window), and
 *  4. Idempotency-Key handling for requests that change data.
 */
import { grantFor } from "@saarvyn/shared";
import { createHash, randomUUID } from "node:crypto";
import { RateLimiterMemory, RateLimiterRedis } from "rate-limiter-flexible";
import { config } from "../config.js";
import { DB, SettingsService } from "./core.js";
import { apiKeyPrefix, sha256, verifyAccess, verifyGuest } from "./crypto.js";
import { AppError } from "./errors.js";
import { redis } from "./redis.js";

export function clientIp(req) {
  return req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket?.remoteAddress || "unknown";
}

/**
 * Rate limiter: a sliding window kept in Redis, so limits hold across several API processes. If Redis is down the
 * in-memory "insurance" limiter takes over for that process, so the API keeps working.
 */
class Limiters {
  constructor() {
    this.cache = new Map();
  }
  get(name, limit, windowSec) {
    const id = `${name}:${limit}:${windowSec}`;
    if (!this.cache.has(id)) {
      const insurance = new RateLimiterMemory({ points: limit, duration: windowSec });
      this.cache.set(
        id,
        new RateLimiterRedis({
          storeClient: redis(),
          keyPrefix: `sar:rl:${name}`,
          points: limit,
          duration: windowSec,
          insuranceLimiter: insurance,
        }),
      );
    }
    return this.cache.get(id);
  }
  async consume(name, limit, windowSec, who) {
    try {
      await this.get(name, limit, windowSec).consume(who);
    } catch (r) {
      if (r instanceof Error) return; // limiter itself failed: rate limits are a safeguard, not a dependency
      throw new AppError("RATE_LIMITED", "Too many requests. Wait a moment and try again.", {
        retryAfterSec: Math.ceil((r.msBeforeNext ?? windowSec * 1000) / 1000),
      });
    }
  }
}

export class Guards {
  static inject = [DB, SettingsService];
  constructor(db, settings) {
    this.db = db;
    this.settings = settings;
    this.limiters = new Limiters();
  }

  /** Throws AppError when the caller may not use the route; sets req.principal and req.grant when allowed. */
  async check(meta, req) {
    req.traceId = req.headers["x-trace-id"] || randomUUID();
    if (meta.demoOnly && !config().DEMO_MODE) throw new AppError("NOT_FOUND", "Not found.");
    const ip = clientIp(req);
    const rate = meta.rate;

    if (meta.public) {
      await this.optionalUser(req, ip);
      if (rate) await this.rateLimit(rate, req, ip);
      return;
    }
    if (meta.partnerApi) {
      req.principal = await this.partnerKey(req, ip);
      if (rate) await this.rateLimit(rate, req, ip);
      return;
    }
    if (meta.guest) {
      const g = verifyGuest(String(req.params.token ?? ""));
      if (!g) throw new AppError("UNAUTHENTICATED", "This link has expired. Ask for a new one from the tracking page.");
      const cust = await this.db.m.Customer.findById(g.c).select("tokenVersion status").lean();
      if (!cust || cust.tokenVersion !== g.tv || cust.status === "DELETED")
        throw new AppError("UNAUTHENTICATED", "This link is no longer valid.");
      if (!meta.guest.every((s) => g.s.includes(s)))
        throw new AppError("FORBIDDEN", "This link does not allow that action.");
      req.principal = {
        kind: "GUEST",
        customerId: g.c,
        guest: { parcelId: g.p, customerId: g.c, scope: g.s },
        ip,
        userAgent: req.headers["user-agent"],
        name: "Guest",
      };
      if (rate) await this.rateLimit(rate, req, ip);
      return;
    }

    const principal = await this.bearer(req, ip);
    if (!principal) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    req.principal = principal;
    // Demo user activity keeps the live simulator running (it stops 30 minutes after the last activity).
    if (principal.isDemo && config().DEMO_MODE)
      void redis()
        .set("sar:demo:lastActivity", String(Date.now()), "EX", 7200)
        .catch(() => undefined);
    if (rate) await this.rateLimit(rate, req, ip);
    // Default limit per signed in user (300 a minute unless RATE_LIMIT_PER_MIN says otherwise).
    if (config().NODE_ENV !== "test")
      await this.limiters.consume("default", config().RATE_LIMIT_PER_MIN, 60, principal.userId);

    if (meta.perm?.length) {
      const toggles = (await this.settings.get()).permissionToggles;
      let grant = null;
      for (const p of meta.perm) {
        grant = grantFor(principal.role, p, toggles);
        if (grant) break;
      }
      if (!grant) throw new AppError("FORBIDDEN", "You do not have permission to do that.");
      req.grant = grant;
    } else if (!meta.signedIn) {
      throw new AppError("FORBIDDEN", "You do not have permission to do that.");
    }

    if (meta.reauth) {
      const s = await this.db.m.Session.findOne({ familyId: principal.sessionId }).select("reauthUntil").lean();
      if (!s?.reauthUntil || s.reauthUntil.getTime() < Date.now())
        throw new AppError("REAUTH_REQUIRED", "Confirm your password to continue.", { action: meta.reauth });
    }
  }

  async optionalUser(req, ip) {
    try {
      const p = await this.bearer(req, ip);
      if (p) req.principal = p;
    } catch {
      /* public route: an invalid token is simply ignored */
    }
  }

  async bearer(req, ip) {
    const h = req.headers.authorization;
    const token = h?.startsWith("Bearer ") ? h.slice(7) : req.query?.access_token;
    if (!token) return null;
    let c;
    try {
      c = await verifyAccess(token);
    } catch {
      throw new AppError("UNAUTHENTICATED", "Your session has expired. Sign in again.");
    }
    const user = await this.db.m.User.findById(c.sub).select("tokenVersion status").lean();
    if (!user || user.tokenVersion !== c.tv || user.status === "DEACTIVATED" || user.status === "LOCKED")
      throw new AppError("UNAUTHENTICATED", "Your session has ended. Sign in again.");
    return {
      kind: "USER",
      userId: c.sub,
      name: c.name,
      role: c.role,
      branchId: c.branchId,
      partnerId: c.partnerId,
      customerId: c.customerId,
      employeeId: c.employeeId,
      actingBranchId: c.actingBranchId,
      sessionId: c.sid,
      partnerAdmin: c.pa,
      isDemo: c.dm,
      ip,
      userAgent: req.headers["user-agent"],
    };
  }

  async partnerKey(req, ip) {
    const key = String(req.headers["x-api-key"] ?? "");
    if (!/^sar_live_([A-Z0-9]{2,6})_([A-Za-z0-9]{24,})$/.test(key))
      throw new AppError("UNAUTHENTICATED", "Missing or invalid X-Api-Key.");
    const rec = await this.db.m.PartnerApiKey.findOne({ prefix: apiKeyPrefix(key), revokedAt: null }).lean();
    if (!rec || rec.hash !== sha256(key)) throw new AppError("UNAUTHENTICATED", "Missing or invalid X-Api-Key.");
    const partner = await this.db.m.Partner.findById(rec.partnerId).select("status code name").lean();
    if (!partner || partner.status !== "ACTIVE") throw new AppError("FORBIDDEN", "Partner account is suspended.");
    void this.db.m.PartnerApiKey.updateOne({ _id: rec._id }, { $set: { lastUsedAt: new Date() } })
      .exec()
      .catch(() => undefined);
    return {
      kind: "PARTNER_KEY",
      partnerId: String(rec.partnerId),
      name: partner.name,
      ip,
      userAgent: req.headers["user-agent"],
      role: "PARTNER_USER",
    };
  }

  async rateLimit(rate, req, ip) {
    const who =
      rate.by === "ip"
        ? ip
        : rate.by === "apiKey"
          ? sha256(String(req.headers["x-api-key"] ?? ip)).slice(0, 16)
          : (req.principal?.userId ?? ip);
    await this.limiters.consume(rate.name, rate.limit, rate.windowSec, who);
  }

  /**
   * Idempotency-Key: the same key, route and caller returns the stored response instead of running the action again.
   * A different body with the same key is a conflict. `run` performs the action and returns { status, body }.
   */
  async idempotent(meta, req, run) {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return run();
    const key = req.headers["idempotency-key"];
    if (!key) {
      if (meta.idempotent?.required) throw new AppError("VALIDATION_FAILED", "Idempotency-Key header is required.");
      return run();
    }
    if (key.length > 200) throw new AppError("VALIDATION_FAILED", "Idempotency-Key is too long.");
    const principal = req.principal?.userId ?? req.principal?.partnerId ?? req.principal?.customerId ?? "public";
    const route = `${req.method} ${req.route?.path ?? req.path}:${JSON.stringify(req.params ?? {})}`;
    const requestHash = createHash("sha256")
      .update(JSON.stringify(req.body ?? {}))
      .digest("hex");
    const existing = await this.db.m.IdempotencyKey.findOne({ key, route, principal }).lean();
    if (existing) {
      if (existing.requestHash !== requestHash)
        throw new AppError("CONFLICT", "This Idempotency-Key was used with a different request.");
      if (existing.status === "IN_PROGRESS")
        throw new AppError("CONFLICT", "A request with this Idempotency-Key is still running.");
      return { status: existing.statusCode ?? 200, body: existing.response, replayed: true };
    }
    try {
      await this.db.m.IdempotencyKey.create({
        key,
        route,
        principal,
        requestHash,
        status: "IN_PROGRESS",
        createdAt: new Date(),
      });
    } catch {
      throw new AppError("CONFLICT", "A request with this Idempotency-Key is still running.");
    }
    try {
      const out = await run();
      void this.db.m.IdempotencyKey.updateOne(
        { key, route, principal },
        { $set: { status: "DONE", response: out.body, statusCode: out.status } },
      )
        .exec()
        .catch(() => undefined);
      return out;
    } catch (e) {
      void this.db.m.IdempotencyKey.deleteOne({ key, route, principal })
        .exec()
        .catch(() => undefined);
      throw e;
    }
  }
}
