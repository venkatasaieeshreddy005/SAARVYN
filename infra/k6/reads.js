// 13 §Load: 200 requests per second of mixed reads, p95 under 300 ms.
import http from "k6/http";
import { check } from "k6";
import { API, authed, demoToken } from "./common.js";

export const options = {
  scenarios: {
    reads: {
      executor: "constant-arrival-rate",
      rate: 200,
      timeUnit: "1s",
      duration: "60s",
      preAllocatedVUs: 100,
      maxVUs: 300,
    },
  },
  thresholds: { http_req_duration: ["p(95)<300"], http_req_failed: ["rate<0.01"] },
};

export function setup() {
  return { bm: demoToken("hydManager"), sa: demoToken("superAdmin"), cu: demoToken("customer") };
}

const PATHS = [
  ["bm", "/dashboard/branch/HYD-001"],
  ["bm", "/parcels?pageSize=25"],
  ["bm", "/dispatch/board"],
  ["bm", "/slot-plans"],
  ["sa", "/branches"],
  ["sa", "/dashboard/company"],
  ["cu", "/me/parcels"],
  ["sa", "/incidents"],
];

export default function (t) {
  const [who, path] = PATHS[Math.floor(Math.random() * PATHS.length)];
  const r = http.get(`${API}/api/v1${path}`, { ...authed(t[who]), tags: { name: path.split("?")[0] } });
  check(r, { 200: (x) => x.status === 200 });
}
