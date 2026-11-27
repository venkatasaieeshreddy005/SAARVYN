import { expect, test } from "@playwright/test";
import { apiAs, loginAs } from "./helpers.js";
test("07 failed attempt with wait timer, back to the hub, then RTO and a partner handover sheet", async ({ page }) => {
  const agent = await apiAs("hydAgent");
  const t = await agent.call("GET", "/agent/today");
  test.skip(!t.body.nextStop, "No stops left today.");
  const s = t.body.nextStop;
  const arrive = await agent.call("POST", `/agent/stops/${s.routeId}/${s.seq}/arrive`, {});
  // Customer unavailable needs the 10 minute wait and a call first.
  const early = await agent.call("POST", `/agent/attempts/${arrive.body.attemptId}/fail`, {
    reason: "CUSTOMER_UNAVAILABLE",
  });
  expect(early.status).toBeGreaterThanOrEqual(400);
  const refused = await agent.call("POST", `/agent/attempts/${arrive.body.attemptId}/fail`, {
    reason: "REFUSED",
    note: "Customer refused the parcel",
  });
  expect(refused.body.outcome).toBe("FAILED");
  // Refused parcels go back to the partner: after the hub scan they are RTO pending.
  const wh = await apiAs("hydWarehouse");
  const back = await wh.call("POST", "/warehouse/returns-in/scan", {
    code: s.parcels[0].code,
    condition: "GOOD",
  });
  expect(back.status).toBeLessThan(300);
  expect(["RTO_PENDING", "AT_HUB_AFTER_ATTEMPT"]).toContain(back.body.status);
  await loginAs(page, "hydWarehouse");
  await page.goto("/warehouse/partner-handover");
  const p = await wh.call("GET", `/parcels/${s.parcels[0].code}`);
  await page
    .getByRole("button", { name: new RegExp((p.body.partner?.name ?? "Amazon").replace(/[()]/g, "\\$&")) })
    .click();
  const rows = page.locator("li .mono-data");
  const count = await rows.count();
  test.skip(!count, "Nothing to hand over for this partner.");
  for (let i = 0; i < count; i++) {
    const code = (await rows.nth(i).innerText()).trim();
    await page.getByTestId("scan-input").pressSequentially(code, { delay: 5 });
    await page.keyboard.press("Enter");
  }
  await page.getByLabel("Partner representative name").fill("Ravi from Amazon");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Hand over and download sheet" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
});
