import { DEMO_ACCOUNTS, ROLE_HOME, permissionsFor } from "@saarvyn/shared";
import { randomUUID } from "node:crypto";
import { config } from "../../config.js";
import { AuditService, DB, SettingsService } from "../../common/core.js";
import {
  ACCESS_TTL_SEC,
  hashPassword,
  pepperHash,
  randomDigits,
  randomToken,
  sha256,
  signAccess,
  verifyPassword,
} from "../../common/crypto.js";
import { AppError } from "../../common/errors.js";
import { NotificationsService } from "../notifications/notifications.service.js";
export const REFRESH_TTL_MS = 7 * 86400_000;
const COMMON_PASSWORDS = new Set([
  "password123",
  "1234567890",
  "qwerty12345",
  "iloveyou123",
  "admin12345",
  "welcome123",
  "password1234",
  "letmein1234",
  "abc1234567",
  "india12345",
]);
export class AuthService {
  static {
    this.inject = [DB, AuditService, NotificationsService, SettingsService];
  }
  constructor(db, audit, notify, settings) {
    this.db = db;
    this.audit = audit;
    this.notify = notify;
    this.settings = settings;
  }
  /** 12 §1 password policy: min 10 chars, not common, not containing the username. */
  checkPolicy(password, username) {
    if (password.length < 10)
      throw new AppError("VALIDATION_FAILED", "Use at least 10 characters.", {
        fieldErrors: { password: ["Use at least 10 characters."] },
      });
    if (COMMON_PASSWORDS.has(password.toLowerCase()))
      throw new AppError("VALIDATION_FAILED", "That password is too common.", {
        fieldErrors: { password: ["That password is too common."] },
      });
    if (username && password.toLowerCase().includes(username.toLowerCase())) {
      throw new AppError("VALIDATION_FAILED", "Do not include your username in the password.", {
        fieldErrors: { password: ["Do not include your username."] },
      });
    }
  }
  async userView(u) {
    const branch = u.branchId ? await this.db.m.Branch.findById(u.branchId).select("code city status").lean() : null;
    const partner = u.partnerId ? await this.db.m.Partner.findById(u.partnerId).select("code name").lean() : null;
    return {
      id: String(u._id),
      name: u.name,
      username: u.username,
      role: u.role,
      branchId: u.branchId ? String(u.branchId) : undefined,
      branchCode: branch?.code,
      branchCity: branch?.city,
      partnerId: u.partnerId ? String(u.partnerId) : undefined,
      partnerCode: partner?.code,
      partnerName: partner?.name,
      customerId: u.customerId ? String(u.customerId) : undefined,
      employeeId: u.employeeId ? String(u.employeeId) : undefined,
      home: ROLE_HOME[u.role],
      mustChangePassword: !!u.tempPassword || (!!u.mustChangePassword && !(config().DEMO_MODE && u.isDemo)),
      themePref: u.themePref,
      sidebarCollapsed: u.sidebarCollapsed,
      isDemo: u.isDemo,
      partnerAdmin: u.partnerAdmin,
    };
  }
  async access(u, familyId, actingBranchId) {
    return signAccess({
      sub: String(u._id),
      role: u.role,
      name: u.name,
      branchId: u.branchId ? String(u.branchId) : undefined,
      partnerId: u.partnerId ? String(u.partnerId) : undefined,
      customerId: u.customerId ? String(u.customerId) : undefined,
      employeeId: u.employeeId ? String(u.employeeId) : undefined,
      actingBranchId: actingBranchId ?? undefined,
      sid: familyId,
      tv: u.tokenVersion ?? 0,
      pa: !!u.partnerAdmin,
      dm: !!u.isDemo,
    });
  }
  async createSession(u, meta) {
    const familyId = randomUUID();
    const refreshToken = randomToken(32);
    await this.db.m.Session.create({
      userId: u._id,
      familyId,
      tokenHash: pepperHash(refreshToken),
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 200),
      lastUsedAt: new Date(),
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    });
    await this.db.m.User.updateOne(
      { _id: u._id },
      { $set: { lastLoginAt: new Date(), failedLogins: 0 }, $unset: { lockedUntil: "" } },
    );
    return {
      accessToken: await this.access(u, familyId),
      expiresIn: ACCESS_TTL_SEC,
      refreshToken,
      user: await this.userView(u),
    };
  }
  /** 12 §1 lockout: 5 failures → 15 min; 10 in an hour → locked until reset; admins alerted after 20 in a day. */
  async login(identifier, password, meta) {
    const id = identifier.trim().toLowerCase();
    const u = await this.db.m.User.findOne({ $or: [{ username: id }, { email: id }] });
    const generic = new AppError("UNAUTHENTICATED", "Username or password did not match.");
    if (!u) {
      await hashPassword("timing-equaliser-123");
      throw generic;
    }
    if (u.status === "DEACTIVATED" || u.status === "INVITED")
      throw new AppError(
        "UNAUTHENTICATED",
        u.status === "INVITED"
          ? "Finish setting your password from the invite email first."
          : "This account is deactivated.",
      );
    if (u.status === "LOCKED")
      throw new AppError(
        "ACCOUNT_LOCKED",
        "Your account is locked after too many attempts. Reset your password to unlock it.",
      );
    if (u.lockedUntil && u.lockedUntil.getTime() > Date.now()) {
      const mins = Math.ceil((u.lockedUntil.getTime() - Date.now()) / 60000);
      throw new AppError("ACCOUNT_LOCKED", `Too many attempts. Try again in ${mins} minutes or reset your password.`, {
        lockedUntil: u.lockedUntil,
      });
    }
    const ok = await verifyPassword(u.passwordHash, password);
    if (!ok) {
      const windowStart =
        u.failedWindowStart && Date.now() - u.failedWindowStart.getTime() < 3600_000 ? u.failedWindowStart : new Date();
      const inWindow = windowStart === u.failedWindowStart ? (u.failedLogins ?? 0) + 1 : 1;
      const dayCount = (u.failedLoginsDay ?? 0) + 1;
      const set = { failedLogins: inWindow, failedWindowStart: windowStart, failedLoginsDay: dayCount };
      if (inWindow >= 10) set.status = "LOCKED";
      else if (inWindow % 5 === 0) set.lockedUntil = new Date(Date.now() + 15 * 60_000);
      await this.db.m.User.updateOne({ _id: u._id }, { $set: set });
      if (dayCount === 20) {
        await this.notify.notifyBranch(
          null,
          {
            kind: "ALERT",
            title: `20 failed sign ins for ${u.username} today`,
            link: "/admin/audit",
            severity: "HIGH",
          },
          true,
        );
      }
      if (set.status === "LOCKED")
        throw new AppError(
          "ACCOUNT_LOCKED",
          "Your account is locked after too many attempts. Reset your password to unlock it.",
        );
      if (set.lockedUntil)
        throw new AppError("ACCOUNT_LOCKED", "Too many attempts. Try again in 15 minutes or reset your password.");
      throw generic;
    }
    const s = await this.createSession(u.toObject(), meta);
    await this.audit.log(
      { kind: "USER", userId: String(u._id), name: u.name, role: u.role, ip: meta.ip, userAgent: meta.userAgent },
      { action: "auth.login", object: { kind: "user", id: String(u._id) } },
    );
    return s;
  }
  async demoLogin(account, meta) {
    if (!config().DEMO_MODE) throw new AppError("NOT_FOUND", "Not found.");
    const u = await this.db.m.User.findOne({ username: DEMO_ACCOUNTS[account].username, isDemo: true }).lean();
    if (!u) throw new AppError("NOT_FOUND", "Demo data is not loaded. Run pnpm seed:demo.");
    // D-54: the live simulator starts when someone opens a demo session.
    await this.db.m.Settings.updateOne(
      { _id: "company", "simulator.running": { $ne: true } },
      {
        $set: {
          "simulator.running": true,
          "simulator.startedAt": new Date().toISOString(),
          "simulator.simStart": new Date().toISOString(),
          "simulator.speed": 1,
        },
      },
    );
    return this.createSession(u, meta);
  }
  /** Rotation with reuse detection: a rotated token presented again revokes the whole family. */
  async refresh(token, meta) {
    const h = pepperHash(token);
    const s = await this.db.m.Session.findOne({ tokenHash: h });
    if (!s) {
      const reused = await this.db.m.Session.findOne({ usedHashes: h });
      if (reused && !reused.revokedAt) {
        await this.db.m.Session.updateOne(
          { _id: reused._id },
          { $set: { revokedAt: new Date(), revokedReason: "REUSE_DETECTED" } },
        );
        await this.db.m.User.updateOne({ _id: reused.userId }, { $inc: { tokenVersion: 1 } });
      }
      throw new AppError("UNAUTHENTICATED", "Your session has ended. Sign in again.");
    }
    if (s.revokedAt || s.expiresAt.getTime() < Date.now())
      throw new AppError("UNAUTHENTICATED", "Your session has ended. Sign in again.");
    const u = await this.db.m.User.findById(s.userId).lean();
    if (!u || u.status !== "ACTIVE") throw new AppError("UNAUTHENTICATED", "Your session has ended. Sign in again.");
    const next = randomToken(32);
    const upd = await this.db.m.Session.updateOne(
      { _id: s._id, tokenHash: h },
      {
        $set: {
          tokenHash: pepperHash(next),
          lastUsedAt: new Date(),
          ip: meta.ip,
          expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
        },
        $push: { usedHashes: { $each: [h], $slice: -50 } },
      },
    );
    if (!upd.modifiedCount) throw new AppError("UNAUTHENTICATED", "Your session has ended. Sign in again.");
    return {
      accessToken: await this.access(u, s.familyId, s.actingBranchId ? String(s.actingBranchId) : null),
      expiresIn: ACCESS_TTL_SEC,
      refreshToken: next,
      user: { ...(await this.userView(u)), actingBranchId: s.actingBranchId ? String(s.actingBranchId) : undefined },
    };
  }
  async logout(p) {
    if (p.sessionId)
      await this.db.m.Session.updateOne(
        { familyId: p.sessionId },
        { $set: { revokedAt: new Date(), revokedReason: "LOGOUT" } },
      );
  }
  async logoutByRefresh(token) {
    await this.db.m.Session.updateOne(
      { tokenHash: pepperHash(token) },
      { $set: { revokedAt: new Date(), revokedReason: "LOGOUT" } },
    );
  }
  async sessions(p) {
    const list = await this.db.m.Session.find({ userId: p.userId, revokedAt: null, expiresAt: { $gt: new Date() } })
      .sort({ lastUsedAt: -1 })
      .lean();
    return list.map((s) => ({
      id: s.familyId,
      current: s.familyId === p.sessionId,
      ip: s.ip,
      userAgent: s.userAgent,
      lastUsedAt: s.lastUsedAt,
      createdAt: s.createdAt,
    }));
  }
  async revokeOthers(p) {
    const r = await this.db.m.Session.updateMany(
      { userId: p.userId, familyId: { $ne: p.sessionId }, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: "SIGN_OUT_OTHERS" } },
    );
    return { revoked: r.modifiedCount };
  }
  async revokeAllForUser(userId, reason) {
    await this.db.m.Session.updateMany(
      { userId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
    );
    await this.db.m.User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
  }
  async me(p) {
    const u = await this.db.m.User.findById(p.userId).lean();
    if (!u) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const toggles = (await this.settings.get()).permissionToggles;
    const acting = p.actingBranchId
      ? await this.db.m.Branch.findById(p.actingBranchId).select("code city").lean()
      : null;
    const managerless =
      u.role === "SUPER_ADMIN"
        ? await this.db.m.Branch.find({ status: { $in: ["ACTIVE", "PAUSED", "DRAFT"] }, managerUserId: null })
            .select("code city")
            .lean()
        : [];
    return {
      user: await this.userView(u),
      role: u.role,
      scope: {
        branchId: p.actingBranchId ?? (u.branchId ? String(u.branchId) : undefined),
        partnerId: u.partnerId ? String(u.partnerId) : undefined,
        customerId: u.customerId ? String(u.customerId) : undefined,
      },
      permissions: permissionsFor(u.role, toggles),
      viewAs: acting ? { branchId: String(p.actingBranchId), code: acting.code, city: acting.city } : null,
      actingManagerFor: managerless.map((b) => ({ code: b.code, city: b.city })),
      featureFlags: { demoMode: config().DEMO_MODE, chat: true },
    };
  }
  /* ---------- magic links, invites, resets ---------- */
  async issueToken(kind, userId, ttlMs) {
    const token = randomToken(32);
    // Resend creates a new token and invalidates the old one.
    await this.db.m.AuthToken.updateMany({ kind, userId, usedAt: null }, { $set: { usedAt: new Date() } });
    await this.db.m.AuthToken.create({
      kind,
      tokenHash: sha256(token),
      userId,
      expiresAt: new Date(Date.now() + ttlMs),
    });
    return token;
  }
  async consume(kind, token) {
    const t = await this.db.m.AuthToken.findOneAndUpdate(
      { kind, tokenHash: sha256(token), usedAt: null, expiresAt: { $gt: new Date() } },
      { $set: { usedAt: new Date() } },
      { new: true },
    );
    if (!t) throw new AppError("UNAUTHENTICATED", "This link is invalid or has expired. Ask for a new one.");
    return t;
  }
  /** Always 202: never reveals whether an email exists. */
  async magicLink(email) {
    const e = email.toLowerCase();
    let u = await this.db.m.User.findOne({ email: e, role: "CUSTOMER" });
    if (!u) {
      const c = await this.db.m.Customer.findOne({ email: e, status: { $in: ["UNCLAIMED", "ACTIVE"] } });
      if (c) u = await this.ensureCustomerUser(c._id);
    }
    if (u && u.status !== "DEACTIVATED") {
      const token = await this.issueToken("MAGIC", u._id, 15 * 60_000);
      await this.notify.email(u.email, "customer_magic_link", {
        link: `${config().WEB_ORIGIN}/login/magic?token=${token}`,
      });
    }
  }
  async ensureCustomerUser(customerId) {
    const c = await this.db.m.Customer.findById(customerId);
    if (!c) throw new AppError("NOT_FOUND", "Customer not found.");
    const existing = await this.db.m.User.findOne({ customerId: c._id });
    if (existing) return existing;
    const base =
      c.email
        .split("@")[0]
        .replace(/[^a-z0-9.]/g, "")
        .slice(0, 30) || c.code.toLowerCase();
    let username = base;
    for (let i = 1; await this.db.m.User.exists({ username }); i++) username = `${base}${i}`;
    return this.db.m.User.create({
      username,
      name: c.name ?? "Customer",
      email: c.email,
      phone: c.phone,
      role: "CUSTOMER",
      status: "ACTIVE",
      customerId: c._id,
      isDemo: c.isDemo,
    });
  }
  async consumeMagic(token, meta) {
    const t = await this.consume("MAGIC", token);
    const u = await this.db.m.User.findById(t.userId);
    if (!u) throw new AppError("UNAUTHENTICATED", "This link is invalid.");
    if (u.customerId)
      await this.db.m.Customer.updateOne({ _id: u.customerId, status: "UNCLAIMED" }, { $set: { status: "ACTIVE" } });
    return this.createSession(u.toObject(), meta);
  }
  async forgot(identifier) {
    const id = identifier.trim().toLowerCase();
    const u = await this.db.m.User.findOne({ $or: [{ username: id }, { email: id }] });
    if (!u || u.status === "DEACTIVATED") return;
    const token = await this.issueToken("RESET", u._id, 3600_000);
    await this.notify.email(u.email, "password_reset", { link: `${config().WEB_ORIGIN}/reset/${token}` });
  }
  async resetPassword(token, password) {
    const t = await this.consume("RESET", token);
    const u = await this.db.m.User.findById(t.userId);
    if (!u) throw new AppError("UNAUTHENTICATED", "This link is invalid.");
    this.checkPolicy(password, u.username);
    await this.db.m.User.updateOne(
      { _id: u._id },
      {
        $set: {
          passwordHash: await hashPassword(password),
          status: "ACTIVE",
          failedLogins: 0,
          mustChangePassword: false,
        },
        $unset: { lockedUntil: "" },
        $inc: { tokenVersion: 1 },
      },
    );
    await this.db.m.Session.updateMany(
      { userId: u._id, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: "PASSWORD_RESET" } },
    );
    await this.audit.log(
      { kind: "USER", userId: String(u._id), name: u.name, role: u.role },
      { action: "auth.passwordReset", object: { kind: "user", id: String(u._id) }, category: "PERMISSION" },
    );
    return { ok: true };
  }
  async acceptInvite(token, password, meta) {
    const t = await this.consume("INVITE", token);
    const u = await this.db.m.User.findById(t.userId);
    if (!u) throw new AppError("UNAUTHENTICATED", "This invite is invalid.");
    this.checkPolicy(password, u.username);
    await this.db.m.User.updateOne(
      { _id: u._id },
      {
        $set: {
          passwordHash: await hashPassword(password),
          status: "ACTIVE",
          mustChangePassword: false,
          tempPassword: false,
        },
      },
    );
    const fresh = await this.db.m.User.findById(u._id).lean();
    return this.createSession(fresh, meta);
  }
  async changePassword(p, current, next) {
    const u = await this.db.m.User.findById(p.userId);
    if (!u || !(await verifyPassword(u.passwordHash, current)))
      throw new AppError("VALIDATION_FAILED", "Current password did not match.", {
        fieldErrors: { currentPassword: ["Current password did not match."] },
      });
    this.checkPolicy(next, u.username);
    await this.db.m.User.updateOne(
      { _id: u._id },
      { $set: { passwordHash: await hashPassword(next), mustChangePassword: false, tempPassword: false } },
    );
    await this.db.m.Session.updateMany(
      { userId: u._id, familyId: { $ne: p.sessionId }, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: "PASSWORD_CHANGED" } },
    );
    return { ok: true };
  }
  /** 02 §6: password re-entry (or email code for passwordless users) valid 10 minutes. */
  async reauth(p, body) {
    const u = await this.db.m.User.findById(p.userId);
    if (!u) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    let ok = false;
    if (body.password) ok = await verifyPassword(u.passwordHash, body.password);
    else if (body.emailCode) {
      const t = await this.db.m.AuthToken.findOneAndUpdate(
        {
          kind: "REAUTH_CODE",
          userId: u._id,
          tokenHash: sha256(body.emailCode),
          usedAt: null,
          expiresAt: { $gt: new Date() },
        },
        { $set: { usedAt: new Date() } },
      );
      ok = !!t;
    }
    if (!ok)
      throw new AppError("VALIDATION_FAILED", "That did not match. Try again.", {
        fieldErrors: { password: ["That did not match."] },
      });
    const until = new Date(Date.now() + 10 * 60_000);
    await this.db.m.Session.updateOne({ familyId: p.sessionId }, { $set: { reauthUntil: until } });
    return { reauthUntil: until };
  }
  async sendReauthCode(p) {
    const u = await this.db.m.User.findById(p.userId);
    if (!u) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const code = randomDigits(6);
    await this.db.m.AuthToken.create({
      kind: "REAUTH_CODE",
      tokenHash: sha256(code),
      userId: u._id,
      expiresAt: new Date(Date.now() + 10 * 60_000),
    });
    await this.notify.email(u.email, "reauth_code", { code });
    return { sent: true };
  }
  /** D-16: admins open a branch in View as branch mode; every action is audited under the admin. */
  async viewAs(p, branchId, meta) {
    const u = await this.db.m.User.findById(p.userId).lean();
    if (!u) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    let branch = null;
    if (branchId) {
      branch = await this.db.m.Branch.findOne(
        /^[a-f0-9]{24}$/i.test(branchId) ? { _id: branchId } : { code: branchId.toUpperCase() },
      ).lean();
      if (!branch || !["ACTIVE", "PAUSED", "DRAFT"].includes(branch.status))
        throw new AppError("NOT_FOUND", "Branch not found.");
    }
    await this.db.m.Session.updateOne(
      { familyId: p.sessionId },
      branch ? { $set: { actingBranchId: branch._id } } : { $unset: { actingBranchId: "" } },
    );
    await this.audit.log(
      { ...p, actingBranchId: branch ? String(branch._id) : undefined },
      {
        action: branch ? "auth.viewAs.enter" : "auth.viewAs.exit",
        object: { kind: "branch", id: String(branch?._id ?? p.actingBranchId ?? ""), code: branch?.code },
        branchId: branch?._id ?? p.actingBranchId,
      },
    );
    const accessToken = await this.access(u, p.sessionId, branch ? String(branch._id) : null);
    void meta;
    return {
      accessToken,
      expiresIn: ACCESS_TTL_SEC,
      viewAs: branch ? { branchId: String(branch._id), code: branch.code, city: branch.city } : null,
    };
  }
}
