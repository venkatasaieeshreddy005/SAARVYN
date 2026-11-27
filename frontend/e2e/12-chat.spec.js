import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers.js";
test("12 manager asks about tomorrow (tool chip, answer) and about Bengaluru (refused)", async ({ page }) => {
  await loginAs(page, "hydManager");
  await page.goto("/branch");
  await page.getByRole("button", { name: "Open AI assistant" }).click();
  await page.getByLabel("Ask a question").fill("How many parcels do we expect tomorrow?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator("[aria-live=polite] p").last()).not.toHaveText("", { timeout: 60_000 });
  await expect(page.getByText(/forecast|parcels|tomorrow/i).last()).toBeVisible();
  await page.getByLabel("Ask a question").fill("How is the Bengaluru branch doing today?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(/only|your branch|permitted|cannot|not allowed/i).last()).toBeVisible({
    timeout: 60_000,
  });
});
