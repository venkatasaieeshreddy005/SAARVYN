import { config } from "../../config.js";
import { SettingsService } from "../../common/core.js";
import { AppError } from "../../common/errors.js";
/** 07 §3 timeouts: plan 60 s, dispatch 90 s, risk 20 s, chat 60 s; one retry on network errors. */
const TIMEOUTS = {
  "/slots/plan": 60_000,
  "/dispatch/plan": 90_000,
  "/routes/recompute": 90_000,
  "/dispatch/rebalance": 90_000,
  "/risk/check": 20_000,
  "/whatif": 120_000,
  "/train": 600_000,
};
export class SieClient {
  static {
    this.inject = [SettingsService];
  }
  constructor(settings) {
    this.settings = settings;
  }
  async call(path, body, opts = {}) {
    const disabled = await this.settings.disabledCapabilities();
    const timeout = TIMEOUTS[path] ?? 30_000;
    const retries = opts.retries ?? 1;
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeout);
      try {
        const res = await fetch(`${config().SIE_URL}/sie/v1${path}`, {
          method: opts.method ?? "POST",
          headers: {
            "Content-Type": "application/json",
            "X-SIE-Key": config().SIE_KEY,
            "X-SIE-Disabled": disabled.join(","),
          },
          body: opts.method === "GET" ? undefined : JSON.stringify(body ?? {}),
          signal: ctrl.signal,
        });
        const json = await res.json();
        if (!res.ok)
          throw new AppError("DEPENDENCY_UNAVAILABLE", `SIE ${path} failed with ${res.status}`, { body: json });
        return json;
      } catch (e) {
        lastErr = e;
        if (e instanceof AppError && e.details) throw e;
      } finally {
        clearTimeout(t);
      }
    }
    throw new AppError("DEPENDENCY_UNAVAILABLE", "The AI engine is not reachable right now.", {
      cause: String(lastErr?.message ?? lastErr),
    });
  }
  async get(path) {
    const res = await fetch(`${config().SIE_URL}/sie/v1${path}`, {
      headers: {
        "X-SIE-Key": config().SIE_KEY,
        "X-SIE-Disabled": (await this.settings.disabledCapabilities()).join(","),
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new AppError("DEPENDENCY_UNAVAILABLE", `SIE ${path} failed with ${res.status}`);
    return await res.json();
  }
  async healthy() {
    try {
      await this.get("/health");
      return true;
    } catch {
      return false;
    }
  }
}
