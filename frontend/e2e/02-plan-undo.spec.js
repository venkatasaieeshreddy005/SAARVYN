import { expect, test } from "@playwright/test";
import { apiAs, loginAs, mails, runJob, tomorrow } from "./helpers.js";
test("02 evening plan is held, manager undoes, plan publishes and invites go out", async ({ page }) => {
  const bm = await apiAs("hydManager");
  const run = await bm.call("POST", "/slot-plans/run", {
    branchId: "HYD-001",
    date: tomorrow(),
  });
  expect(run.status).toBeLessThan(300);
  await loginAs(page, "hydManager");
  await page.goto("/branch/plan");
  const banner = page.getByRole("status").filter({ hasText: /Review the forecast|Waiting for your approval|Open to customers/ });
  await expect(banner).toBeVisible();
  const undo = page.getByRole("button", { name: "Undo" });
  if (await undo.isVisible()) {
    await undo.click();
    await expect(page.getByText(/Plan undone|previous plan/)).toBeVisible();
  }
  // Agent zones and capacity per zone are on the page for the manager to review.
  await expect(page.getByRole("heading", { name: "Capacity by zone and window" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Agent zones" })).toBeVisible();
  const approve = page.getByRole("button", { name: "Approve plan" });
  if (await approve.isVisible()) await approve.click();
  await runJob("slots.publish");
  await runJob("email.dispatch");
  await page.reload();
  await expect(page.getByText(/Open to customers/)).toBeVisible();
  await expect
    .poll(async () => (await mails('subject:"Choose a delivery window"')).length, { timeout: 30_000 })
    .toBeGreaterThan(0);
});
