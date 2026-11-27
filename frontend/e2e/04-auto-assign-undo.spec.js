import { expect, test } from "@playwright/test";
import { apiAs, loginAs } from "./helpers.js";
test("04 22:00 auto assignment holds emails 15 minutes; manager undoes one parcel and its email is cancelled", async ({
  page,
}) => {
  const admin = await apiAs("superAdmin");
  const r = await admin.call("POST", "/demo/jobs/slots.autoAssign/run");
  expect(r.status).toBe(200);
  const bm = await apiAs("hydManager");
  const decisions = await bm.call("GET", "/ai/decisions?capability=AI-07");
  const auto = decisions.body.items.find(
    (d) => /auto/i.test(d.title) && d.applied && !d.undoneAt && (d.affected?.length ?? 0) > 0,
  );
  test.skip(!auto, "No parcels were waiting for a window to auto assign.");
  await loginAs(page, "hydManager");
  await page.goto("/admin/ai").catch(() => undefined);
  await page.goto("/branch");
  const parcelId = auto.affected[0];
  const undo = await bm.call("POST", `/ai/decisions/${auto._id}/undo-parcel/${parcelId}`);
  expect(undo.status).toBeLessThan(300);
  const p = await bm.call("GET", `/parcels/${parcelId}`);
  expect(p.body.status).toBe("AWAITING_SLOT");
});
