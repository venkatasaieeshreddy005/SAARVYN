import {
  DEFAULT_CUTOFFS,
  DEFAULT_PERMISSION_TOGGLES,
  DEFAULT_PRICING,
  DEFAULT_SLOT_LIMITS,
  OTP_RULES,
} from "@saarvyn/shared";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, unlink, stat } from "node:fs/promises";
import { dirname, join, normalize, resolve } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { config, repoRoot } from "../config.js";
import { AppError, forbidden } from "./errors.js";
export const DB = Symbol("DB");
export const DEFAULT_SETTINGS = {
  pricing: DEFAULT_PRICING,
  cutoffs: DEFAULT_CUTOFFS,
  otp: { ...OTP_RULES },
  permissionToggles: { ...DEFAULT_PERMISSION_TOGGLES },
  defaultSlotLimits: DEFAULT_SLOT_LIMITS,
  email: { fromName: "SAARVYN", fromAddress: "no-reply@saarvyn.test" },
  demo: { enabled: true },
  aiServices: {},
  autonomyDefault: "AUTO",
};
export class SettingsService {
  static {
    this.inject = [DB];
  }
  constructor(db) {
    this.db = db;
    this.cache = null;
  }
  async get() {
    if (this.cache && Date.now() - this.cache.at < 5000) return this.cache.value;
    const doc = await this.db.m.Settings.findById("company").lean();
    const value = {
      ...DEFAULT_SETTINGS,
      ...(doc ?? {}),
      pricing: { ...DEFAULT_PRICING, ...(doc?.pricing ?? {}) },
      cutoffs: { ...DEFAULT_CUTOFFS, ...(doc?.cutoffs ?? {}) },
      otp: { ...OTP_RULES, ...(doc?.otp ?? {}) },
      permissionToggles: { ...DEFAULT_PERMISSION_TOGGLES, ...(doc?.permissionToggles ?? {}) },
      defaultSlotLimits: { ...DEFAULT_SLOT_LIMITS, ...(doc?.defaultSlotLimits ?? {}) },
      aiServices: { ...(doc?.aiServices ?? {}) },
    };
    this.cache = { at: Date.now(), value };
    return value;
  }
  async patch(patch) {
    const cur = await this.get();
    const next = {
      ...patch,
      ...(patch.pricing ? { pricing: { ...cur.pricing, ...patch.pricing } } : {}),
      ...(patch.cutoffs ? { cutoffs: { ...cur.cutoffs, ...patch.cutoffs } } : {}),
      ...(patch.otp ? { otp: { ...cur.otp, ...patch.otp } } : {}),
      ...(patch.permissionToggles
        ? { permissionToggles: { ...cur.permissionToggles, ...patch.permissionToggles } }
        : {}),
      ...(patch.email ? { email: { ...cur.email, ...patch.email } } : {}),
    };
    await this.db.m.Settings.updateOne({ _id: "company" }, { $set: next }, { upsert: true });
    this.cache = null;
    return this.get();
  }
  invalidate() {
    this.cache = null;
  }
  /** Disabled AI capabilities, passed to SIE on every call. */
  async disabledCapabilities() {
    const s = await this.get();
    return Object.entries(s.aiServices)
      .filter(([, on]) => on === false)
      .map(([c]) => c);
  }
}
/* ------------------------------------------------------------------ counters & ids */
export class CounterService {
  static {
    this.inject = [DB];
  }
  constructor(db) {
    this.db = db;
  }
  async next(key, session) {
    const doc = await this.db.m.Counter.findOneAndUpdate(
      { _id: key },
      { $inc: { seq: 1 } },
      { upsert: true, new: true, session },
    ).lean();
    return doc.seq;
  }
  async set(key, seq) {
    await this.db.m.Counter.updateOne({ _id: key }, { $max: { seq } }, { upsert: true });
  }
}
export class AuditService {
  static {
    this.inject = [DB];
  }
  constructor(db) {
    this.db = db;
  }
  /** BR-20: append only. No update or delete route exists. */
  async log(p, input, session) {
    const actor = {
      userId: p.userId,
      name: p.simulated ? "Simulator" : p.name,
      role: p.role ?? p.kind,
      viaViewAs: !!p.actingBranchId,
      ip: p.ip,
      userAgent: p.userAgent?.slice(0, 200),
      kind: p.simulated ? "SIMULATOR" : p.kind,
    };
    const [doc] = await this.db.m.AuditLog.create(
      [
        {
          at: new Date(),
          actor,
          action: input.action,
          object: input.object,
          branchId: input.branchId ?? undefined,
          before: input.before,
          after: input.after,
          reason: input.reason,
          flags: input.flags ?? [],
          category: input.category ?? "GENERAL",
        },
      ],
      { session },
    );
    return doc;
  }
}
export function newEventId() {
  return `evt_${Date.now().toString(36)}${randomUUID().replace(/-/g, "").slice(0, 16)}`;
}
export class OutboxService {
  static {
    this.inject = [DB];
  }
  constructor(db) {
    this.db = db;
  }
  /** Written in the same transaction as the change (07 §1). */
  async emit(e, session) {
    const id = newEventId();
    const envelope = {
      id,
      type: e.type,
      version: 1,
      occurredAt: new Date().toISOString(),
      aggregate: e.aggregate,
      branchId: e.branchId ? String(e.branchId) : undefined,
      partnerId: e.partnerId ? String(e.partnerId) : undefined,
      actor: e.actor
        ? { kind: e.actor.simulated ? "SYSTEM" : e.actor.kind, userId: e.actor.userId, name: e.actor.name }
        : { kind: "SYSTEM" },
      data: e.data ?? {},
    };
    await this.db.m.OutboxEvent.create(
      [{ eventId: id, type: e.type, aggregateId: e.aggregate.id, payload: envelope, occurredAt: new Date() }],
      { session },
    );
    return id;
  }
}
export class ScopeService {
  static {
    this.inject = [DB];
  }
  constructor(db) {
    this.db = db;
  }
  /** Branch the principal works in (view as wins for admins). */
  branchOf(p) {
    return p.actingBranchId ?? p.branchId;
  }
  async filter(p, grant, kind) {
    if (p.kind === "SYSTEM") return {};
    if (p.kind === "PARTNER_KEY") return kind === "partner" ? { _id: p.partnerId } : { partnerId: p.partnerId };
    const branch = this.branchOf(p);
    const branchKey = kind === "branch" ? "_id" : "branchId";
    if (grant === "ALL") {
      if (p.actingBranchId) return { [branchKey]: p.actingBranchId };
      if (p.role === "SUPPORT_EXECUTIVE" && p.branchId) return { [branchKey]: p.branchId };
      return {};
    }
    if (grant === "BRANCH") {
      if (!branch) throw forbidden("Your account is not linked to a branch.");
      return { [branchKey]: branch };
    }
    if (grant === "PARTNER") {
      if (!p.partnerId) throw forbidden();
      return kind === "partner" ? { _id: p.partnerId } : { partnerId: p.partnerId };
    }
    // OWN
    if (p.role === "CUSTOMER") {
      if (kind === "customer") return { _id: p.customerId };
      return { customerId: p.customerId };
    }
    if (p.role === "DELIVERY_AGENT") {
      if (kind === "parcel") {
        const ids = await this.db.m.Assignment.distinct("parcelId", {
          agentId: p.employeeId,
          status: { $in: ["ACTIVE", "COMPLETED"] },
        });
        return { _id: { $in: ids } };
      }
      if (kind === "return") {
        const ids = await this.db.m.Assignment.distinct("returnId", {
          agentId: p.employeeId,
          status: { $in: ["ACTIVE", "COMPLETED"] },
        });
        return { _id: { $in: ids } };
      }
      return { agentId: p.employeeId };
    }
    if (p.role === "WAREHOUSE_OPERATOR") return { [branchKey]: branch };
    throw forbidden();
  }
  /** Throws FORBIDDEN unless the document matches the scope (used for single object reads and writes). */
  async assertIn(p, grant, kind, doc, what = "Record") {
    if (!doc) throw new AppError("NOT_FOUND", `${what} not found.`);
    const f = await this.filter(p, grant, kind);
    for (const [k, v] of Object.entries(f)) {
      const actual = doc[k];
      if (v && typeof v === "object" && "$in" in v) {
        const arr = (v.$in ?? []).map(String);
        if (!arr.includes(String(actual))) throw new AppError("NOT_FOUND", `${what} not found.`);
      } else if (String(actual) !== String(v)) {
        throw new AppError("NOT_FOUND", `${what} not found.`);
      }
    }
    return doc;
  }
}
/** 05 §10: local disk storage under STORAGE_DIR, served only through authenticated routes. */
export class LocalDiskStorage {
  constructor() {
    this.root = resolve(
      repoRoot,
      config().STORAGE_DIR.startsWith("/") ? config().STORAGE_DIR : join(repoRoot, config().STORAGE_DIR),
    );
  }
  path(key) {
    const p = normalize(join(this.root, key));
    if (!p.startsWith(this.root)) throw new AppError("VALIDATION_FAILED", "Invalid storage key.");
    return p;
  }
  async put(key, data) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data);
    return key;
  }
  async get(key) {
    try {
      return await readFile(this.path(key));
    } catch {
      throw new AppError("NOT_FOUND", "File not found.");
    }
  }
  async exists(key) {
    try {
      await stat(this.path(key));
      return true;
    } catch {
      return false;
    }
  }
  async remove(key) {
    await unlink(this.path(key)).catch(() => undefined);
  }
  async putJsonGz(key, obj) {
    return this.put(key, gzipSync(Buffer.from(JSON.stringify(obj))));
  }
  async getJsonGz(key) {
    return JSON.parse(gunzipSync(await this.get(key)).toString("utf8"));
  }
}
