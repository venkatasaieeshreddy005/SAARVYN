// 13 §Load: 500 concurrent reservations against the same windows; zero overbooking is checked at the end.
import http from "k6/http";
import { check } from "k6";
import { API, authed, demoToken, uuid } from "./common.js";

export const options = {
  scenarios: { burst: { executor: "per-vu-iterations", vus: 500, iterations: 1, maxDuration: "2m" } },
  thresholds: { "http_req_duration{name:reserve}": ["p(95)<150"], checks: ["rate>0.99"] },
};

export function setup() {
  const token = demoToken("hydManager");
  const list = http.get(`${API}/api/v1/parcels?status=AWAITING_SLOT&pageSize=100`, authed(token)).json("items") || [];
  const date = list[0] && list[0].earliestDate;
  const plan = http.get(`${API}/api/v1/slot-plans?date=${date}`, authed(token)).json();
  return { token, parcels: list.filter((p) => p.earliestDate === date).map((p) => p._id), date, slots: plan.slots };
}

export default function (d) {
  if (!d.parcels.length) return;
  const id = d.parcels[__VU % d.parcels.length];
  const slot = d.slots[__VU % d.slots.length];
  const r = http.post(
    `${API}/api/v1/parcels/${id}/reservation`,
    JSON.stringify({ date: d.date, window: slot.window, reason: "Load test" }),
    { ...authed(d.token, { "Idempotency-Key": uuid() }), tags: { name: "reserve" } },
  );
  // Success, SLOT_FULL with alternatives, or a conflict because another VU already booked this parcel: never a 5xx.
  check(r, { "no server error": (x) => x.status < 500 });
}

export function teardown(d) {
  const plan = http.get(`${API}/api/v1/slot-plans?date=${d.date}`, authed(d.token)).json();
  const over = (plan.slots || []).filter((s) => s.reservedUnits > s.capacityUnits);
  check(over, { "zero overbooking": (o) => o.length === 0 });
}
