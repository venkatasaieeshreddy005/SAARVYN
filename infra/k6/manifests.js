// 13 §Load: 50 partner manifest calls of 500 rows each over the partner API.
import http from "k6/http";
import { check } from "k6";
import { API, authed, demoToken, json, uuid } from "./common.js";

export const options = {
  scenarios: { manifests: { executor: "shared-iterations", vus: 5, iterations: 50, maxDuration: "10m" } },
  thresholds: { checks: ["rate>0.99"] },
};

const PINS = ["500084", "500032", "500081", "500072", "500049", "500034"];

export function setup() {
  const token = demoToken("superAdmin");
  http.post(
    `${API}/api/v1/auth/reauth`,
    JSON.stringify({ password: __ENV.SA_PASSWORD || "DemoOnly!Owner2026" }),
    authed(token),
  );
  const key = http
    .post(
      `${API}/api/v1/partners/AMZ/api-keys`,
      JSON.stringify({ name: "k6 load" }),
      authed(token, { "Idempotency-Key": uuid() }),
    )
    .json("key");
  return { key };
}

export default function (d) {
  const promised = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
  const shipments = [];
  for (let i = 0; i < 500; i++) {
    const id = `K6-${__ITER}-${__VU}-${i}-${Date.now() % 100000}`;
    shipments.push({
      trackingId: id,
      orderId: `ORD-${id}`,
      customer: {
        name: "Load Test",
        email: `load${i % 50}@example.test`,
        phone: `+9198000${String(10000 + (i % 50)).slice(-5)}`,
      },
      address: { line1: `Flat ${i}, Test Towers`, locality: "Kondapur", city: "Hyderabad", pin: PINS[i % PINS.length] },
      parcel: {
        weightGrams: 500 + (i % 7) * 300,
        lengthCm: 25,
        widthCm: 18,
        heightCm: 8,
        fragile: false,
        declaredValuePaise: 99900,
        codAmountPaise: i % 5 === 0 ? 49900 : 0,
      },
      promisedBy: promised,
    });
  }
  const r = http.post(`${API}/partner-api/v1/manifests`, JSON.stringify({ branchCode: "HYD-001", shipments }), {
    headers: { ...json, "X-Api-Key": d.key, "Idempotency-Key": uuid() },
    timeout: "120s",
  });
  check(r, { accepted: (x) => x.status < 300 && x.json("accepted") > 0 });
}
