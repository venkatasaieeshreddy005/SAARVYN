import { expect, test } from "@playwright/test";
import { loginAs, mails } from "./helpers.js";

test("13 manager sees live operations, routes by colour and the zones editor", async ({ page }) => {
  await loginAs(page, "hydManager");
  await page.goto("/branch/live");
  await expect(page.getByRole("heading", { name: "Live operations" })).toBeVisible();
  await expect(page.getByText("Parcels today", { exact: false }).first()).toBeVisible();
  await page.goto("/branch/routes");
  await expect(page.getByRole("img", { name: "Routes of all agents by zone" })).toBeVisible();
  await page.goto("/branch/zones");
  await expect(page.getByLabel("Name of zone HYD-Z1")).toHaveValue(/.+/);
});

test("13 super admin sets a temporary password for an agent", async ({ page }) => {
  await loginAs(page, "superAdmin");
  await page.goto("/admin/people");
  const row = page.getByRole("row", { name: /blr\.agent05/ });
  await row.getByRole("button", { name: "Temporary password" }).click();
  // The password is confirmed once per session before a sensitive action.
  const confirm = page.getByRole("dialog", { name: "Confirm it is you" });
  const result = page.getByRole("dialog", { name: /Temporary password for/ });
  await expect(confirm.or(result)).toBeVisible({ timeout: 15_000 });
  if (await confirm.isVisible()) {
    await confirm.locator("input[type=password]").fill("DemoOnly!Owner2026");
    await confirm.getByRole("button", { name: "Confirm" }).click();
  }
  await expect(page.getByRole("dialog", { name: /Temporary password for/ })).toBeVisible();
  await expect(page.getByText(/^[A-Z][a-z]+-[A-Z][a-z]+-\d{4}!$/)).toBeVisible();
});

test("13 warehouse enters a parcel by hand; the manager approves it; the customer is asked to choose a window", async ({
  page,
  browser,
}) => {
  await loginAs(page, "hydWarehouse");
  await page.goto("/warehouse/intake");
  await expect(page.getByRole("heading", { name: "Expected arrivals" })).toBeVisible();
  const add = page.getByRole("button", { name: /^Add parcel SAR-HYD-/ });
  const id = (await add.textContent()).match(/SAR-HYD-\d{4}-\d{6}/)[0];
  const stamp = Date.now();
  const email = `e2e.intake.${stamp}@saarvyn.test`;
  await page.getByLabel("Partner").selectOption({ index: 1 });
  await page.getByLabel("Customer name").fill("Intake Journey");
  await page.getByLabel("Mobile number").fill(`9${String(stamp).slice(-9)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("House, building, street").fill("21 Journey Road");
  await page.getByLabel("PIN code").selectOption({ index: 1 });
  await page.getByRole("radio", { name: "Medium" }).click();
  await add.click();
  await expect(page.getByText(`${id} added.`)).toBeVisible();
  await page.getByLabel("SAARVYN ID").fill(id);
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page.getByText("Waiting for approval").first()).toBeVisible();

  const manager = await (await browser.newContext()).newPage();
  await loginAs(manager, "hydManager");
  await manager.goto("/branch/approvals");
  const row = manager.getByRole("row", { name: new RegExp(id) });
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(manager.getByText(/1 parcel approved/)).toBeVisible();
  await expect.poll(async () => (await mails(`to:${email}`)).length, { timeout: 60_000 }).toBeGreaterThan(0);
});

test("13 manager and admin see customer feedback in stars", async ({ page }) => {
  await loginAs(page, "hydManager");
  await page.goto("/branch/feedback");
  await expect(page.getByText("Response rate")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible();
  await page.goto("/branch/dispatch");
  await expect(page.getByRole("button", { name: /Capacity/ }).first()).toBeVisible();
});
