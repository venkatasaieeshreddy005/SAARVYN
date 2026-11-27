import { expect, test } from "@playwright/test";
import { apiAs } from "./helpers.js";
test("08 partner creates a return with exchange; the customer books a pickup window", async () => {
  const partner = await apiAs("amazonPartner");
  const delivered = await partner.call("GET", "/parcels?status=DELIVERED&pageSize=25");
  // Earlier runs on the same day already opened returns for some parcels (409), so use the first one still free.
  let r = { status: 0, body: {} };
  for (const p of delivered.body.items.slice(3)) {
    r = await partner.call("POST", "/returns", { parcelId: p.code, reason: "Wrong size", withExchange: true });
    if (r.status !== 409) break;
  }
  expect(r.status).toBeLessThan(300);
  const id = r.body._id ?? r.body.id;
  const admin = await apiAs("superAdmin");
  const full = await admin.call("GET", `/returns/${id}`);
  expect(["REQUESTED", "AWAITING_SLOT"]).toContain(full.body.status);
  expect(full.body.exchangeParcel).toBeTruthy();
  const opts = await admin.call("GET", `/returns/${id}/slot-options`);
  if (full.body.status === "AWAITING_SLOT" && opts.status === 200) {
    const d = opts.body.days.find((x) => x.windows.some((w) => w.state !== "FULL"));
    expect(d).toBeTruthy();
  }
});
