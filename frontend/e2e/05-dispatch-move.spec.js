import { expect, test } from "@playwright/test";
import { apiAs, loginAs } from "./helpers.js";
test("05 manager moves a parcel to another agent with a reason", async ({ page }) => {
  await loginAs(page, "hydManager");
  await page.goto("/branch/dispatch");
  const before = await apiAs("hydManager");
  const board = await before.call("GET", "/dispatch/board");
  const from = board.body.columns.find((c) => c.parcels.some((p) => p.status === "ASSIGNED"));
  test.skip(!from, "Every parcel is already out for delivery today.");
  const parcel = from.parcels.find((p) => p.status === "ASSIGNED");
  const to = board.body.columns.find((c) => c.agent.id !== from.agent.id && c.agent.available);
  // Open the agent's card and use "Move to" on the parcel.
  const card = page
    .locator("section")
    .filter({ has: page.getByRole("progressbar", { name: `${from.agent.name} load` }) })
    .last();
  await card.getByRole("button", { name: /parcels$/ }).click();
  await page.getByLabel(`Move ${parcel.code} to`).selectOption(to.agent.id);
  await page.getByLabel("Reason").selectOption("LOCAL_KNOWLEDGE");
  await page.getByLabel("Note (optional)").fill("Knows the gated community");
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByText(/1 parcel moved/)).toBeVisible({ timeout: 20_000 }); // includes the route re-optimisation
  const after = await before.call("GET", "/dispatch/board");
  expect(after.body.columns.find((c) => c.agent.id === to.agent.id).parcels.some((p) => p._id === parcel._id)).toBe(
    true,
  );
  const audit = await (await apiAs("superAdmin")).call("GET", "/audit?action=assignment.reassign");
  expect(audit.body.items.length).toBeGreaterThan(0);
});
