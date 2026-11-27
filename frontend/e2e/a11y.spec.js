import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { loginAs, quiet } from "./helpers.js";
/** 12 §6: axe on key pages (WCAG 2.2 AA rules). */
const PUBLIC = ["/", "/track", "/login", "/contact", "/legal/privacy"];
for (const path of PUBLIC) {
  test(`a11y ${path}`, async ({ page }) => {
    await quiet(page);
    await page.goto(path);
    const r = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .disableRules(["region"])
      // Tagline words start at 30% opacity by design (10 §9) and reach full contrast as they scroll into view.
      .exclude(".tagline-word")
      .analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
}
test("a11y branch today", async ({ page }) => {
  await loginAs(page, "hydManager");
  await page.waitForLoadState("networkidle");
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).exclude(".maplibregl-map").analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});
