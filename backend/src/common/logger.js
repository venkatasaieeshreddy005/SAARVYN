import pino from "pino";
import { config } from "../config.js";
/** 12 §3: Pino JSON with redaction of secrets and personal data. */
export const REDACT_PATHS = [
  "password",
  "*.password",
  "otp",
  "*.otp",
  "token",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "authorization",
  "*.authorization",
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
  "cookie",
  "*.cookie",
  "phone",
  "*.phone",
  "email",
  "*.email",
  'req.headers["x-api-key"]',
  "*.passwordHash",
  "*.emailCode",
];
export const logger = pino({
  level: process.env.NODE_ENV === "test" ? "silent" : config().LOG_LEVEL,
  redact: { paths: REDACT_PATHS, censor: "[redacted]" },
  base: { service: "saarvyn-api" },
});
