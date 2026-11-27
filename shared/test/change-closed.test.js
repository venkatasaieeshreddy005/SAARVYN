import { describe, expect, it } from "vitest";
import { customerChangeClosed } from "../src/index.js";

describe("customerChangeClosed (BR-04)", () => {
  const p = { status: "SCHEDULED", deliveryDate: "2026-11-22", rescheduleCount: 0 };
  it("allows a change before 8 PM IST the day before", () => {
    expect(customerChangeClosed(p, new Date("2026-11-21T14:29:00Z"))).toBeNull(); // 19:59 IST
  });
  it("closes changes after 8 PM IST the day before", () => {
    expect(customerChangeClosed(p, new Date("2026-11-21T14:31:00Z"))).toMatch(/8 PM/);
  });
  it("closes changes after two reschedules", () => {
    expect(customerChangeClosed({ ...p, rescheduleCount: 2 }, new Date("2026-11-20T00:00:00Z"))).toMatch(/twice/);
  });
  it("does not apply to parcels still waiting for a choice", () => {
    expect(customerChangeClosed({ status: "AWAITING_SLOT" })).toBeNull();
  });
});
