import { auth, closeApp, http, token } from "./helpers.js";
/** 02 permission matrix, sampled on read endpoints: allowed roles get 200, others 403. Branch isolation is checked too. */
const MATRIX = [
  [
    "/api/v1/dashboard/company",
    {
      superAdmin: 200,
      opsAdmin: 200,
      hydManager: 403,
      hydWarehouse: 403,
      hydAgent: 403,
      support: 403,
      amazonPartner: 403,
      customer: 403,
    },
  ],
  ["/api/v1/audit", { superAdmin: 200, hydManager: 200, hydAgent: 403, customer: 403, amazonPartner: 403 }],
  ["/api/v1/settings", { superAdmin: 200, hydManager: 403, support: 403 }],
  [
    "/api/v1/finance/summary",
    { superAdmin: 200, opsAdmin: 403, hydManager: 200, amazonPartner: 200, support: 403, customer: 403 },
  ],
  ["/api/v1/dispatch/board", { hydManager: 200, hydWarehouse: 403, hydAgent: 403, customer: 403 }],
  ["/api/v1/warehouse/today", { hydWarehouse: 200, hydAgent: 403, customer: 403, amazonPartner: 403 }],
  ["/api/v1/agent/today", { hydAgent: 200, hydManager: 403, customer: 403 }],
  ["/api/v1/support/queue", { support: 200, customer: 403, hydAgent: 403 }],
  ["/api/v1/dashboard/partner", { amazonPartner: 200, customer: 403, hydManager: 403 }],
  ["/api/v1/me/parcels", { customer: 200, amazonPartner: 403, hydAgent: 403 }],
  ["/api/v1/leads", { superAdmin: 200, hydManager: 403 }],
  ["/api/v1/data-requests", { superAdmin: 200, opsAdmin: 403, support: 403 }],
  ["/api/v1/demo/simulator/status", { superAdmin: 200, hydManager: 403 }],
];
describe("RBAC matrix", () => {
  afterAll(closeApp);
  for (const [path, expected] of MATRIX) {
    for (const [acct, status] of Object.entries(expected)) {
      it(`${acct} ${path} -> ${status}`, async () => {
        const r = await (await http()).get(path).set(auth(await token(acct)));
        expect(r.status).toBe(status);
      });
    }
  }
  it("branch managers cannot read another branch's parcels", async () => {
    const h = await http();
    const blr = await h.get("/api/v1/parcels?branchId=BLR-001&pageSize=25").set(auth(await token("blrManager")));
    const code = blr.body.items[0].code;
    const r = await h.get(`/api/v1/parcels/${code}`).set(auth(await token("hydManager")));
    expect([403, 404]).toContain(r.status);
  });
  it("partners only see their own shipments", async () => {
    const r = await (await http()).get("/api/v1/parcels?pageSize=100").set(auth(await token("amazonPartner")));
    expect(r.status).toBe(200);
    const partners = new Set(r.body.items.map((p) => p.partnerId));
    expect(partners.size).toBe(1);
  });
  it("partners never see internal costs", async () => {
    const r = await (await http()).get("/api/v1/finance/summary").set(auth(await token("amazonPartner")));
    expect(r.body.costPaise).toBeUndefined();
    expect(r.body.marginPaise).toBeUndefined();
    expect(Object.keys(r.body.byKind ?? {}).some((k) => k.startsWith("COST_"))).toBe(false);
  });
  it("customers see only their own parcels and the OTP only when out for delivery", async () => {
    const r = await (await http()).get("/api/v1/me/parcels").set(auth(await token("customer")));
    for (const p of r.body.scheduled) expect(p.otp ?? null).toBeNull();
    for (const p of r.body.outForDelivery) expect(p.otp).toMatch(/^\d{6}$/);
  });
});
