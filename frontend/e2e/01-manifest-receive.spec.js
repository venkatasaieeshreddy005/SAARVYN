import { expect, test } from "@playwright/test";
import { apiAs, loginAs } from "./helpers.js";
test("01 partner manifest via simulator, warehouse receives by scanner and typed entry, label prints", async ({
  page,
  browser,
}) => {
  await loginAs(page, "superAdmin");
  await page.goto("/admin/simulator");
  await page.getByLabel("Parcels").fill("3");
  await page.getByLabel("COD percent").fill("0");
  await page.getByRole("button", { name: "Send manifest" }).click();
  await expect(page.getByText(/Response 20\d/)).toBeVisible();
  const wh = await apiAs("hydWarehouse");
  const list = await wh.call("GET", "/manifests?pageSize=25");
  const m = list.body.items.find((x) => x.partner?.code === "AMZ" && x.receivedCount < x.expectedCount);
  expect(m).toBeTruthy();
  const detail = await wh.call("GET", `/manifests/${m._id}`);
  const codes = detail.body.parcels.filter((p) => p.status === "MANIFESTED").map((p) => p.code);
  expect(codes.length).toBeGreaterThanOrEqual(2);
  const ctx = await browser.newContext();
  const w = await ctx.newPage();
  await loginAs(w, "hydWarehouse");
  await w.goto("/warehouse/receive");
  await w.getByLabel("Manifest").selectOption(m._id);
  // A USB scanner types fast and ends with Enter.
  await w.getByTestId("scan-input").pressSequentially(codes[0], { delay: 5 });
  await w.keyboard.press("Enter");
  await w.getByRole("button", { name: "Confirm and print label" }).click();
  await expect(w.getByText(new RegExp(`${codes[0]}`)).first()).toBeVisible();
  await expect(w.getByRole("button", { name: "Print last label" })).toBeVisible();
  // Typed by hand: asks for a reason and is flagged.
  await w.getByTestId("scan-input").fill(codes[1]);
  await w.getByRole("button", { name: "Submit" }).click();
  await w.getByLabel("Why was the code typed?").fill("Label smudged");
  await w.getByRole("button", { name: "Use typed code" }).click();
  await expect(w.getByText("Typed code")).toBeVisible();
  await w.getByRole("button", { name: "Confirm and print label" }).click();
  await expect(w.getByText(/Received to/).nth(1)).toBeVisible();
  await expect
    .poll(async () => (await wh.call("GET", `/parcels/${codes[1]}`)).body.status)
    .toMatch(/RECEIVED|AWAITING_SLOT/);
  const p = await wh.call("GET", `/parcels/${codes[1]}`);
  const label = await wh.ctx.get(`/api/v1/parcels/${p.body._id}/label.pdf`);
  expect(label.headers()["content-type"]).toContain("application/pdf");
  await ctx.close();
});
