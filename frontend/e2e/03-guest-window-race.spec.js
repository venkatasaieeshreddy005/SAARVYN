import { expect, test } from "@playwright/test";
import { apiAs, mailBody, mails, quiet, runJob } from "./helpers.js";
test("03 customer books from the guest link; two buyers race for the last unit and one gets SLOT_FULL", async ({
  browser,
}) => {
  await runJob("email.dispatch");
  const invites = await mails('subject:"Choose a delivery window"');
  test.skip(!invites.length, "No invite emails yet: run journey 02 first.");
  const links = [];
  for (const m of invites.slice(0, 6)) {
    const body = await mailBody(m.ID);
    const link = (body.Text.match(/https?:\/\/\S+\/g\/\S+/) ?? [])[0];
    if (link) links.push(link.replace(/[).,]+$/, ""));
  }
  expect(links.length).toBeGreaterThan(1);
  const a = await browser.newContext();
  const pa = await a.newPage();
  await quiet(pa);
  await pa.goto(new URL(links[0]).pathname + new URL(links[0]).search);
  await expect(pa.getByRole("heading", { name: "Your delivery", exact: true })).toBeVisible();
  const picker = pa.getByText(/Choose your delivery window|Change your window/);
  if (await picker.isVisible()) {
    const consent = pa.getByLabel(/I have read the privacy notice/);
    if (await consent.isVisible()) await consent.check();
    const radios = pa.locator("input[type=radio]:not([disabled]):not(:checked)");
    // Every window can be booked out on a busy day; then there is nothing to choose here.
    if (await radios.count()) {
      await radios.first().check();
      await pa.getByRole("button", { name: "Confirm window" }).click();
      await expect(pa.getByText(/Window confirmed/)).toBeVisible();
    }
  }
  // Race: two parcels in the same zone want the last unit of one window at the same moment.
  const bm = await apiAs("hydManager");
  const waiting = await bm.call("GET", "/parcels?status=AWAITING_SLOT&pageSize=100");
  const plans = new Map();
  const zoneOf = async (p) => {
    if (!plans.has(p.earliestDate)) plans.set(p.earliestDate, (await bm.call("GET", `/slot-plans?date=${p.earliestDate}`)).body);
    return plans.get(p.earliestDate).zones?.find((z) => z.pins.includes(p.pin))?.code;
  };
  const byZone = new Map();
  for (const p of waiting.body.items) {
    if (p.units !== 1) continue;
    const k = `${await zoneOf(p)}|${p.earliestDate}`;
    byZone.set(k, [...(byZone.get(k) ?? []), p]);
  }
  const pair = [...byZone.values()].find((v) => v.length >= 2);
  test.skip(!pair, "No two single unit parcels share a zone and date.");
  const [x, y] = pair;
  const plan = plans.get(x.earliestDate);
  const zone = await zoneOf(x);
  const slot = plan.slots.find((s) => s.zone === zone && s.status === "OPEN");
  test.skip(!slot, "That zone has no open window.");
  await bm.call("PATCH", `/delivery-slots/${slot._id}`, { capacityUnits: slot.reservedUnits + 1, reason: "Race test" });
  const [r1, r2] = await Promise.all(
    [x, y].map((p) =>
      bm.call("POST", `/parcels/${p._id}/reservation`, {
        date: x.earliestDate,
        window: slot.window,
        reason: "Race test",
      }),
    ),
  );
  const ok = [r1, r2].filter((r) => r.status < 300);
  const full = [r1, r2].filter((r) => r.body.error?.code === "SLOT_FULL");
  expect(ok.length).toBe(1);
  expect(full.length).toBe(1);
  expect(full[0].body.error?.details?.alternatives?.length ?? 0).toBeGreaterThan(0);
  await a.close();
});
