import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import * as argon2 from "argon2";
import { SignJWT, jwtVerify } from "jose";
import { config } from "../config.js";
/** 12 §1: Argon2id, memory 64 MB, iterations 3, parallelism 1. */
export const hashPassword = (pw) =>
  argon2.hash(pw, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
export const verifyPassword = async (hash, pw) => {
  if (!hash) return false;
  try {
    return await argon2.verify(hash, pw);
  } catch {
    return false;
  }
};
export const sha256 = (s) => createHash("sha256").update(s).digest("hex");
export const pepperHash = (token) => createHmac("sha256", config().REFRESH_TOKEN_PEPPER).update(token).digest("hex");
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const randomDigits = (n) => Array.from({ length: n }, () => randomInt(0, 10)).join("");
export const hmacHex = (secret, data) => createHmac("sha256", secret).update(data).digest("hex");
export function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
/** OTP and pickup codes are stored as HMAC(pepper, code + subject) so a DB leak does not reveal codes. */
export const codeHash = (code, subject) => hmacHex(config().REFRESH_TOKEN_PEPPER, `${subject}:${code}`);
/** Symmetric encryption for webhook secrets (signing needs the plain secret). */
function key() {
  return createHash("sha256").update(`webhook:${config().JWT_SECRET}`).digest();
}
export function encrypt(plain) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv.toString("base64url"), c.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}
export function decrypt(token) {
  const [iv, tag, enc] = token.split(".");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64url")), d.final()]).toString("utf8");
}
const secret = () => new TextEncoder().encode(config().JWT_SECRET);
export const ACCESS_TTL_SEC = 15 * 60;
export async function signAccess(claims, ttlSec = ACCESS_TTL_SEC) {
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${ttlSec}s`)
    .setIssuer("saarvyn")
    .sign(secret());
}
export async function verifyAccess(token) {
  const { payload } = await jwtVerify(token, secret(), { issuer: "saarvyn" });
  return payload;
}
export function signGuest(claims) {
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${hmacHex(config().GUEST_LINK_SECRET, body).slice(0, 43)}`;
}
export function verifyGuest(token) {
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEqual(sig, hmacHex(config().GUEST_LINK_SECRET, body).slice(0, 43))) return null;
  try {
    const c = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return c.exp * 1000 > Date.now() ? c : null;
  } catch {
    return null;
  }
}
/** Shown key prefix: `sar_live_{CODE}_` plus the first 8 random characters (unique per key). */
export function apiKeyPrefix(key) {
  const m = key.match(/^(sar_live_[A-Z0-9]{2,6}_)([A-Za-z0-9]+)$/);
  return m ? m[1] + m[2].slice(0, 8) : key.slice(0, 8);
}
