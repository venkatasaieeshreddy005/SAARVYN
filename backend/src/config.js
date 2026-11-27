import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
/** backend/src: the repository root is two folders up. */
const here = dirname(fileURLToPath(import.meta.url));
import { z } from "zod";
export const DEFAULT_OPENROUTER_MODELS = [
  "meta-llama/llama-3.3-70b-instruct:free",
  "deepseek/deepseek-chat-v3-0324:free",
  "mistralai/mistral-small-3.2-24b-instruct:free",
  "google/gemma-3-27b-it:free",
].join(",");
/** Loads the repo root .env (when present) without overriding real environment variables. */
function loadDotEnv() {
  for (const p of [resolve(process.cwd(), ".env"), resolve(here, "../../.env"), resolve(process.cwd(), "../.env")]) {
    if (!existsSync(p)) continue;
    for (const line of readFileSync(p, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (!m || process.env[m[1]] !== undefined) continue;
      let v = m[2].replace(/\s+#.*$/, "").trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      process.env[m[1]] = v;
    }
    return;
  }
}
loadDotEnv();
const bool = z.preprocess(
  (v) => (typeof v === "string" ? ["1", "true", "yes"].includes(v.toLowerCase()) : v),
  z.boolean(),
);
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DEMO_MODE: bool.default(true),
  ALLOW_PUBLIC_DEMO: bool.default(false),
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  API_URL: z.string().default("http://localhost:4000"),
  API_INTERNAL_URL: z.string().optional(),
  PORT: z.coerce.number().default(4000),
  MONGO_URI: z.string().default("mongodb://localhost:27017/saarvyn?replicaSet=rs0"),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  JWT_SECRET: z.string().min(8).default("change-me-64-chars"),
  REFRESH_TOKEN_PEPPER: z.string().default("change-me"),
  GUEST_LINK_SECRET: z.string().default("change-me"),
  SIE_URL: z.string().default("http://localhost:8000"),
  SIE_KEY: z.string().default("change-me"),
  OSRM_URL: z.string().default("http://localhost:5000"),
  SMTP_HOST: z.string().default("localhost"),
  SMTP_PORT: z.coerce.number().default(1025),
  SMTP_USER: z.string().optional().default(""),
  SMTP_PASS: z.string().optional().default(""),
  EMAIL_FROM: z.string().default("SAARVYN <no-reply@saarvyn.test>"),
  OPENROUTER_API_KEY: z.string().optional().default(""),
  // Free OpenRouter models tried in order. An empty value uses this list, so only the API key is needed.
  OPENROUTER_MODELS: z
    .string()
    .optional()
    .default("")
    .transform((v) => v.trim() || DEFAULT_OPENROUTER_MODELS),
  OPENROUTER_URL: z.string().default("https://openrouter.ai/api/v1/chat/completions"),
  HF_TOKEN: z.string().optional().default(""),
  HF_MODEL_REPO: z.string().optional().default(""),
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_DIR: z.string().default("./storage"),
  DATA_DIR: z.string().optional(),
  SUPER_ADMIN_EMAIL: z.string().optional().default(""),
  SUPER_ADMIN_PASSWORD: z.string().optional().default(""),
  RUN_WORKER: bool.default(true),
  RATE_LIMIT_PER_MIN: z.coerce.number().int().min(10).default(300),
  RUN_SCHEDULERS: bool.default(true),
  LOG_LEVEL: z.string().default("info"),
});
let cached = null;
export function config() {
  if (!cached) cached = schema.parse(process.env);
  return cached;
}
export function resetConfig() {
  cached = null;
}
/** 12 §1: refuse to start a public production demo unless explicitly allowed. */
export function assertSafeStartup(c = config()) {
  if (c.NODE_ENV === "production" && c.DEMO_MODE && !c.ALLOW_PUBLIC_DEMO) {
    throw new Error("Refusing to start: NODE_ENV=production with DEMO_MODE=true needs ALLOW_PUBLIC_DEMO=true");
  }
  if (c.NODE_ENV === "production" && ["change-me", "change-me-64-chars"].includes(c.JWT_SECRET)) {
    throw new Error("Refusing to start: set JWT_SECRET in production");
  }
}
/** Repo root (used for data/ and storage/ defaults). */
export const repoRoot = resolve(here, "../..");
