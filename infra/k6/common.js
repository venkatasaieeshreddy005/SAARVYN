import http from "k6/http";

export const API = __ENV.API_URL || "http://localhost:4000";
export const json = { "Content-Type": "application/json" };

export function demoToken(account) {
  const r = http.post(`${API}/api/v1/auth/demo-login`, JSON.stringify({ account }), { headers: json });
  return r.json("accessToken");
}
export function authed(token, extra = {}) {
  return { headers: { ...json, Authorization: `Bearer ${token}`, ...extra } };
}
export const uuid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
