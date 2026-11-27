import { expect, test } from "@playwright/test";
import { apiAs, loginAs } from "./helpers.js";
test("11 Super Admin views Bengaluru as manager and reassigns; the audit shows via view as", async ({ page }) => {
  await loginAs(page, "superAdmin");
  await page.goto("/admin/branches");
  await page
    .getByRole("row", { name: /Bengaluru/ })
    .getByRole("button", { name: "View as" })
    .click();
  await expect(page.getByText(/Viewing Bengaluru as manager/)).toBeVisible();
  await page.goto("/branch/dispatch");
  const blr = await apiAs("blrManager");
  const board = await blr.call("GET", "/dispatch/board");
  const from = board.body.columns.find((c) => c.parcels.some((p) => p.status === "ASSIGNED"));
  test.skip(!from, "Every Bengaluru parcel is already out for delivery.");
  const parcel = from.parcels.find((p) => p.status === "ASSIGNED");
  const to = board.body.columns.find((c) => c.agent.id !== from.agent.id && c.agent.available);
  test.skip(!to, "No other agent is available today.");
  // Open the agent's card and use "Move to" on the parcel.
  const card = page
    .locator("section")
    .filter({ has: page.getByRole("progressbar", { name: `${from.agent.name} load` }) })
    .last();
  await card.getByRole("button", { name: /parcels$/ }).click();
  await page.getByLabel(`Move ${parcel.code} to`).selectOption(to.agent.id);
  await page.getByLabel("Reason").selectOption("WORKLOAD");
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByText(/1 parcel moved/)).toBeVisible({ timeout: 20_000 }); // includes the route re-optimisation
  const audit = await (await apiAs("superAdmin")).call("GET", "/audit?action=assignment.reassign");
  expect(audit.body.items.some((a) => a.actor.viaViewAs && a.actor.role === "SUPER_ADMIN")).toBe(true);
  await page.getByRole("button", { name: "Exit" }).click();
  await expect(page).toHaveURL(/\/admin\/branches/);
});
