import { expect, test } from "@playwright/test";
import { apiAs, loginAs, startShift } from "./helpers.js";
test("06 agent delivers with the correct OTP; five wrong codes lock it; support reissues and it is delivered", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 17.45, longitude: 78.39 });
  // The live simulator also delivers stops; pause it so it does not finish this stop first.
  await (await apiAs("superAdmin")).call("POST", "/demo/simulator/stop");
  // Parcels leave the warehouse only after the warehouse start code is entered.
  test.skip(!(await startShift()), "The agent's shift cannot start at this time of day.");
  const agent = await apiAs("hydAgent");
  const today = await agent.call("GET", "/agent/today");
  test.skip(!today.body.nextStop, "No stops left today.");
  const s = today.body.nextStop;
  const admin = await apiAs("superAdmin");
  await loginAs(page, "hydAgent");
  await page.goto(`/agent/stop/${s.routeId}-${s.seq}`);
  const arrived = page.getByRole("button", { name: "Arrived" });
  await expect(arrived.or(page.getByRole("link", { name: "Deliver", exact: true }))).toBeVisible();
  if (await arrived.isVisible()) await arrived.click();
  await page.getByRole("link", { name: "Deliver", exact: true }).click();
  // A stop resumed after an interruption may already have its parcels scanned.
  await expect(
    page
      .getByTestId("scan-input")
      .or(page.getByText("Ask the customer for the code"))
      .or(page.getByRole("button", { name: "Payment received" })),
  ).toBeVisible();
  for (const p of (await page.getByTestId("scan-input").isVisible()) ? s.parcels : []) {
    await page.getByTestId("scan-input").pressSequentially(p.code, { delay: 5 });
    await page.keyboard.press("Enter");
  }
  // Cash on delivery is collected first; the code step follows.
  if (s.codDuePaise) await page.getByRole("button", { name: "Payment received" }).click();
  await expect(page.getByText("Ask the customer for the code")).toBeVisible();
  const otp = (await admin.call("GET", `/demo/otp/${s.parcels[0].code}`)).body.otp;
  await page.getByLabel("Digit 1").fill("0");
  for (let i = 0; i < 6; i++) await page.getByLabel(`Digit ${i + 1}`).fill(otp[i]);
  await page.getByRole("button", { name: "Confirm delivery" }).click();
  await expect(page.getByText(/^Delivered/)).toBeVisible();
  // Wrong code five times (the agent is not told how many tries are left) on the next stop locks it; support reissues; the new code works.
  const next = (await agent.call("GET", "/agent/today")).body.nextStop;
  test.skip(!next, "Only one stop was left.");
  const arrive = await agent.call("POST", `/agent/stops/${next.routeId}/${next.seq}/arrive`, {});
  for (const p of next.parcels)
    await agent.call("POST", `/agent/attempts/${arrive.body.attemptId}/scan`, { code: p.code });
  // Cash on delivery is recorded before the code is checked.
  if (next.codDuePaise)
    await agent.call("POST", `/agent/attempts/${arrive.body.attemptId}/cod`, {
      mode: "CASH",
      amountPaise: next.codDuePaise,
    });
  let last = 0;
  let code = "";
  for (let i = 0; i < 5; i++) {
    const r = await agent.call("POST", `/agent/attempts/${arrive.body.attemptId}/verify-otp`, {
      otp: "000001",
      receiver: { type: "CUSTOMER", name: "Customer" },
    });
    last = r.status;
    code = r.body.error?.code ?? "";
  }
  expect(last).toBeGreaterThanOrEqual(400);
  expect(code).toBe("OTP_LOCKED");
  const support = await apiAs("support");
  const re = await support.call("POST", `/parcels/${next.parcels[0].id}/otp/reissue`);
  expect(re.status).toBeLessThan(300);
  const fresh = (await admin.call("GET", `/demo/otp/${next.parcels[0].code}`)).body.otp;
  const ok = await agent.call("POST", `/agent/attempts/${arrive.body.attemptId}/verify-otp`, {
    otp: fresh,
    receiver: { type: "CUSTOMER", name: "Customer" },
  });
  expect(ok.body.outcome).toBe("DELIVERED");
});
