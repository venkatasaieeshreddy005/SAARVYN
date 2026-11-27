import * as S from "@saarvyn/shared";
import { config } from "../../config.js";
import { randomToken, safeEqual } from "../../common/crypto.js";

import { AppError } from "../../common/errors.js";
import { AuthService, REFRESH_TTL_MS } from "./auth.service.js";
const RT = "sar_rt";
const CSRF = "sar_csrf";
function meta(req) {
  return {
    ip: req.headers["x-forwarded-for"]?.split(",")[0] ?? req.socket.remoteAddress,
    userAgent: req.headers["user-agent"],
  };
}
function setSessionCookies(res, refresh) {
  const secure = config().NODE_ENV === "production";
  res.cookie(RT, refresh, { httpOnly: true, secure, sameSite: "lax", path: "/api/v1/auth", maxAge: REFRESH_TTL_MS });
  res.cookie(CSRF, randomToken(16), { httpOnly: false, secure, sameSite: "lax", path: "/", maxAge: REFRESH_TTL_MS });
}
function clearSessionCookies(res) {
  res.clearCookie(RT, { path: "/api/v1/auth" });
  res.clearCookie(CSRF, { path: "/" });
}
/** Double submit CSRF check for cookie authenticated endpoints (12 §3). */
function checkCsrf(req) {
  const cookie = req.cookies?.[CSRF];
  const header = req.headers["x-csrf-token"];
  if (!cookie || !header || !safeEqual(cookie, header))
    throw new AppError("FORBIDDEN", "Security check failed. Refresh the page and try again.");
}
function body(s) {
  return { accessToken: s.accessToken, expiresIn: s.expiresIn, user: s.user };
}
export class AuthController {
  static {
    this.prefix = "auth";
  }
  static {
    this.inject = [AuthService];
  }
  static {
    this.classMeta = { tags: ["auth"] };
  }
  static {
    this.routes = [
      {
        method: "post",
        path: "login",
        handler: "login",
        status: 200,
        meta: { public: true, rate: { name: "login-ip", limit: 5, windowSec: 60, by: "ip" } },
        args: [{ kind: "zbody", schema: S.loginBody }, { kind: "req" }, { kind: "res", passthrough: true }],
      },
      {
        method: "post",
        path: "refresh",
        handler: "refresh",
        status: 200,
        meta: { public: true },
        args: [{ kind: "req" }, { kind: "res", passthrough: true }],
      },
      {
        method: "post",
        path: "logout",
        handler: "logout",
        status: 200,
        meta: { public: true },
        args: [{ kind: "req" }, { kind: "res", passthrough: true }],
      },
      {
        method: "post",
        path: "magic-link",
        handler: "magic",
        status: 202,
        meta: { public: true, rate: { name: "magic", limit: 5, windowSec: 300, by: "ip" } },
        args: [{ kind: "zbody", schema: S.magicLinkBody }],
      },
      {
        method: "post",
        path: "magic-link/consume",
        handler: "consume",
        status: 200,
        meta: { public: true },
        args: [{ kind: "zbody", schema: S.tokenBody }, { kind: "req" }, { kind: "res", passthrough: true }],
      },
      {
        method: "post",
        path: "password/forgot",
        handler: "forgot",
        status: 202,
        meta: { public: true, rate: { name: "forgot", limit: 5, windowSec: 300, by: "ip" } },
        args: [{ kind: "zbody", schema: S.forgotPasswordBody }],
      },
      {
        method: "post",
        path: "password/reset",
        handler: "reset",
        status: 200,
        meta: { public: true },
        args: [{ kind: "zbody", schema: S.resetPasswordBody }],
      },
      {
        method: "post",
        path: "password/change",
        handler: "change",
        status: 200,
        meta: { signedIn: true },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.changePasswordBody }],
      },
      {
        method: "post",
        path: "invite/accept",
        handler: "invite",
        status: 200,
        meta: { public: true },
        args: [{ kind: "zbody", schema: S.inviteAcceptBody }, { kind: "req" }, { kind: "res", passthrough: true }],
      },
      {
        method: "post",
        path: "reauth",
        handler: "reauth",
        status: 200,
        meta: { signedIn: true },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.reauthBody }],
      },
      {
        method: "post",
        path: "reauth/code",
        handler: "reauthCode",
        status: 202,
        meta: { signedIn: true, rate: { name: "reauth-code", limit: 3, windowSec: 600, by: "user" } },
        args: [{ kind: "me" }],
      },
      { method: "get", path: "me", handler: "me", meta: { signedIn: true }, args: [{ kind: "me" }] },
      { method: "get", path: "sessions", handler: "sessions", meta: { signedIn: true }, args: [{ kind: "me" }] },
      {
        method: "post",
        path: "sessions/revoke-others",
        handler: "revokeOthers",
        status: 200,
        meta: { signedIn: true },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "demo-login",
        handler: "demo",
        status: 200,
        meta: { public: true, demoOnly: true, rate: { name: "demo-login", limit: 30, windowSec: 60, by: "ip" } },
        args: [{ kind: "zbody", schema: S.demoLoginBody }, { kind: "req" }, { kind: "res", passthrough: true }],
      },
      {
        method: "post",
        path: "view-as",
        handler: "viewAs",
        status: 200,
        meta: { perm: ["branch.viewAs"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.viewAsBody }, { kind: "req" }],
      },
      {
        method: "delete",
        path: "view-as",
        handler: "exitViewAs",
        status: 200,
        meta: { perm: ["branch.viewAs"] },
        args: [{ kind: "me" }, { kind: "req" }],
      },
    ];
  }
  constructor(auth) {
    this.auth = auth;
  }
  async login(b, req, res) {
    const s = await this.auth.login(b.identifier, b.password, meta(req));
    setSessionCookies(res, s.refreshToken);
    return body(s);
  }
  async refresh(req, res) {
    checkCsrf(req);
    const token = req.cookies?.[RT];
    if (!token) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    try {
      const s = await this.auth.refresh(token, meta(req));
      setSessionCookies(res, s.refreshToken);
      return body(s);
    } catch (e) {
      clearSessionCookies(res);
      throw e;
    }
  }
  async logout(req, res) {
    checkCsrf(req);
    const token = req.cookies?.[RT];
    if (token) await this.auth.logoutByRefresh(token);
    if (req.principal) await this.auth.logout(req.principal);
    clearSessionCookies(res);
    return { ok: true };
  }
  async magic(b) {
    await this.auth.magicLink(b.email);
    return { ok: true, message: "If that email has parcels with us, a sign in link is on its way." };
  }
  async consume(b, req, res) {
    const s = await this.auth.consumeMagic(b.token, meta(req));
    setSessionCookies(res, s.refreshToken);
    return body(s);
  }
  async forgot(b) {
    await this.auth.forgot(b.identifier);
    return { ok: true, message: "If the account exists, a reset link is on its way." };
  }
  async reset(b) {
    return this.auth.resetPassword(b.token, b.password);
  }
  async change(p, b) {
    return this.auth.changePassword(p, b.currentPassword, b.newPassword);
  }
  async invite(b, req, res) {
    const s = await this.auth.acceptInvite(b.token, b.password, meta(req));
    setSessionCookies(res, s.refreshToken);
    return body(s);
  }
  async reauth(p, b) {
    return this.auth.reauth(p, b);
  }
  async reauthCode(p) {
    return this.auth.sendReauthCode(p);
  }
  async me(p) {
    return this.auth.me(p);
  }
  async sessions(p) {
    return { items: await this.auth.sessions(p) };
  }
  async revokeOthers(p) {
    return this.auth.revokeOthers(p);
  }
  async demo(b, req, res) {
    const s = await this.auth.demoLogin(b.account, meta(req));
    setSessionCookies(res, s.refreshToken);
    return body(s);
  }
  async viewAs(p, b, req) {
    return this.auth.viewAs(p, b.branchId, meta(req));
  }
  async exitViewAs(p, req) {
    return this.auth.viewAs(p, null, meta(req));
  }
}
