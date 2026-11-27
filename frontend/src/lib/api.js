/** Browser API client: bearer access token in memory, refresh via httpOnly cookie + CSRF double submit (12 §1, §3). */
// Empty means "same site": the website forwards /api, /socket.io and /partner-api to the backend.
export const API_URL = import.meta.env.VITE_API_URL ?? "";
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
  fieldErrors() {
    return this.details?.fieldErrors ?? {};
  }
}
let accessToken = null;
let refreshing = null;
const listeners = new Set();
export function setToken(t) {
  accessToken = t;
  listeners.forEach((l) => l(t));
}
export function getToken() {
  return accessToken;
}
export function onToken(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function csrf() {
  if (typeof document === "undefined") return "";
  return (
    document.cookie
      .split("; ")
      .find((c) => c.startsWith("sar_csrf="))
      ?.split("=")[1] ?? ""
  );
}
export async function refresh() {
  // No CSRF cookie means there is no refresh session: skip the request for signed out visitors.
  if (typeof document !== "undefined" && !csrf()) return false;
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const r = await fetch(`${API_URL}/api/v1/auth/refresh`, {
          method: "POST",
          credentials: "include",
          headers: { "X-CSRF-Token": csrf() },
        });
        if (!r.ok) {
          setToken(null);
          return false;
        }
        const j = await r.json();
        setToken(j.accessToken);
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => (refreshing = null), 0);
      }
    })();
  }
  return refreshing;
}
export const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export async function api(path, opts = {}, retry = true) {
  const method = opts.method ?? (opts.body !== undefined ? "POST" : "GET");
  const headers = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined && !(opts.body instanceof FormData)) headers["Content-Type"] = "application/json";
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (method !== "GET" && (opts.idempotent ?? true))
    headers["Idempotency-Key"] = headers["Idempotency-Key"] ?? newKey();
  if (path.startsWith("/auth/logout") || path.startsWith("/auth/refresh")) headers["X-CSRF-Token"] = csrf();
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    method,
    headers,
    credentials: "include",
    body: opts.body === undefined ? undefined : opts.body instanceof FormData ? opts.body : JSON.stringify(opts.body),
    signal: opts.signal,
  });
  if (res.status === 401 && retry && !path.startsWith("/auth/")) {
    const body = await res
      .clone()
      .json()
      .catch(() => ({}));
    if (body.error?.code !== "REAUTH_REQUIRED" && (await refresh())) return api(path, opts, false);
  }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(
      res.status,
      j.error?.code ?? "INTERNAL",
      j.error?.message ?? "Something went wrong. Try again.",
      j.error?.details,
    );
  }
  if (opts.raw) return res;
  if (res.status === 204) return undefined;
  const ct = res.headers.get("content-type") ?? "";
  return ct.includes("json") ? await res.json() : await res.text();
}
/** Opens an authenticated file (PDF, CSV) in a new tab. */
export async function openFile(path, filename, init) {
  const res = await api(path, { ...(init ?? {}), raw: true });
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  if (filename) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
  } else window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
/** SSE over fetch (POST) for the chat stream. */
export async function* sse(path, body) {
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken ?? ""}` },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(
      res.status,
      j.error?.code ?? "INTERNAL",
      j.error?.message ?? "The assistant is unavailable right now.",
    );
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = chunk.match(/^event: (.*)$/m)?.[1] ?? "message";
      const data = chunk.match(/^data: (.*)$/m)?.[1];
      if (data) yield { event: ev, data: JSON.parse(data) };
    }
  }
}
