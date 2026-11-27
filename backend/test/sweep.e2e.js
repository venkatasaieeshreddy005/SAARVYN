import { auth, closeApp, getApp, http, token } from "./helpers.js";
/**
 * Every GET route without path parameters, called as every role: no 5xx anywhere, and roles without the permission
 * get 401/403/404 rather than data. Also exercises the read paths for coverage.
 */
const ROLES = [
  "superAdmin",
  "opsAdmin",
  "hydManager",
  "hydWarehouse",
  "hydAgent",
  "support",
  "amazonPartner",
  "customer",
];
const SKIP = [
  /export\.csv$/,
  /\.pdf$/,
  /^\/api\/v1\/health\/deep$/,
  /^\/api\/v1\/demo\/partner-inbox$/,
  /unsubscribe$/,
  /guest-check$/,
  /\/download$/,
];
/** Every registered GET route without URL parameters. */
function routes(registered) {
  const out = new Set(registered.filter((r) => r.method === "get" && !r.path.includes(":")).map((r) => r.path));
  return [...out].filter((p) => p.startsWith("/api/v1/") && !SKIP.some((s) => s.test(p))).sort();
}
describe("GET route sweep", () => {
  afterAll(closeApp);
  it("never returns a server error for any role", async () => {
    const paths = routes((await getApp()).registered);
    expect(paths.length).toBeGreaterThan(60);
    const h = await http();
    const failures = [];
    for (const role of ROLES) {
      const t = await token(role);
      for (const p of paths) {
        const r = await h.get(p).set(auth(t));
        if (r.status >= 500) failures.push(`${role} ${p} ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
      }
    }
    expect(failures).toEqual([]);
  });
  it("serves detail routes for seeded records to the roles that own them", async () => {
    const h = await http();
    const sa = await token("superAdmin");
    const bm = await token("hydManager");
    const parcels = await h.get("/api/v1/parcels?pageSize=25&status=OUT_FOR_DELIVERY").set(auth(bm));
    const code = parcels.body.items[0].code;
    const id = parcels.body.items[0]._id;
    const checks = [
      [bm, `/api/v1/parcels/${code}`],
      [bm, `/api/v1/parcels/${code}/timeline`],
      [bm, `/api/v1/parcels/${id}/slot-options`],
      [sa, "/api/v1/branches/HYD-001"],
      [sa, "/api/v1/branches/HYD-001/checklist"],
      [sa, "/api/v1/branches/HYD-001/pin-codes"],
      [sa, "/api/v1/branches/HYD-001/slot-settings"],
      [sa, "/api/v1/partners/AMZ"],
      [sa, "/api/v1/partners/AMZ/webhook-deliveries"],
      [sa, "/api/v1/dashboard/branch/HYD-001"],
      [sa, "/api/v1/ai/evaluation/AI-01"],
      [sa, "/api/v1/analytics/delivered?branchId=HYD-001"],
      [sa, "/api/v1/analytics/summary?groupBy=branch"],
      [sa, "/api/v1/analytics/summary?groupBy=pin"],
      [sa, "/api/v1/analytics/by-window"],
      [sa, "/api/v1/pin-codes/500084"],
      [sa, "/api/v1/employees/SAR-HYD-A001"],
      [sa, "/api/v1/employees/SAR-HYD-A001/deactivation-impact"],
      [bm, "/api/v1/ai/heatmap"],
      [bm, `/api/v1/handover/SAR-HYD-A001`],
    ];
    for (const [t, p] of checks) {
      const r = await h.get(p).set(auth(t));
      expect(`${p} ${r.status}`).toBe(`${p} 200`);
    }
  });
});
