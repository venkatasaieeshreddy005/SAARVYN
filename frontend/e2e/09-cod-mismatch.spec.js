import { expect, test } from "@playwright/test";
import { apiAs, loginAs } from "./helpers.js";
test("09 cash deposit short by ₹50 opens a COD mismatch incident", async ({ page }) => {
  const wh = await apiAs("hydWarehouse");
  const rec = await wh.call("GET", "/cod/reconciliation");
  const row = rec.body.rows.find((r) => r.expectedCashPaise - r.depositedPaise > 5000);
  test.skip(!row, "No agent has undeposited cash yet today.");
  await loginAs(page, "hydWarehouse");
  await page.goto("/warehouse/cod");
  await page.getByRole("button", { name: "Record deposit" }).first().click();
  // The dialog pre fills the amount still due; count ₹50 short.
  const field = page.getByLabel("Counted cash in rupees");
  const due = Number(await field.inputValue());
  await field.fill(String(due - 50));
  await page.getByRole("button", { name: "Record deposit" }).last().click();
  await expect(page.getByText(/do not match|incident/)).toBeVisible();
  const inc = await (await apiAs("hydManager")).call("GET", "/incidents?type=COD_MISMATCH");
  expect(inc.body.items.length).toBeGreaterThan(0);
});
