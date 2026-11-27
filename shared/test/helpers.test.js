import { describe, expect, it } from "vitest";
import * as S from "../src/index.js";
describe("ids", () => {
  it("formats every id", () => {
    expect(S.parcelCode("HYD", 2026, 412)).toBe("SAR-HYD-2026-000412");
    expect(S.ID_PATTERNS.parcel.test(S.parcelCode("HYD", 2026, 1))).toBe(true);
    expect(S.returnCode("BLR", 2026, 3)).toBe("RET-BLR-2026-000003");
    expect(S.incidentCode("HYD", 2026, 9)).toBe("INC-HYD-2026-000009");
    expect(S.ticketCode(2026, 1)).toBe("TKT-2026-000001");
    expect(S.customerCode(123)).toBe("CUS-000123");
    expect(S.manifestCode("AMZ", "2026-11-14", 7)).toBe("MAN-AMZ-20261114-0007");
    expect(S.invoiceCode("AMZ", 2026, 11)).toBe("INV-AMZ-2026-11");
    expect(S.decisionCode("2026-11-14", "HYD", 42)).toBe("AID-20261114-HYD-0042");
    expect(S.dataRequestCode(2026, 1)).toBe("DR-2026-0001");
    expect(S.agentCode("HYD", 1)).toBe("SAR-HYD-A001");
    expect(S.operatorCode("HYD", 1)).toBe("SAR-HYD-W001");
    expect(S.staffCode("HYD", "m", 1)).toBe("SAR-HYD-M001");
    expect(S.warehouseCode("HYD", 1)).toBe("HYD-WH-001");
    expect(S.zoneCode("HYD", "A1")).toBe("Z-HYD-A1");
    expect(S.cityOf("hyd-001")).toBe("HYD");
    expect(S.counterKey.parcel("HYD", 2026)).toBe("parcel:HYD:2026");
    expect(Object.values(S.counterKey).length).toBeGreaterThan(5);
    expect(
      S.counterKey.return("HYD", 2026) +
        S.counterKey.incident("HYD", 2026) +
        S.counterKey.ticket(2026) +
        S.counterKey.customer() +
        S.counterKey.manifest("AMZ", "2026-01-01") +
        S.counterKey.decision("2026-01-01", "HYD") +
        S.counterKey.dataRequest(2026) +
        S.counterKey.employee("HYD", "A"),
    ).toContain("employee:HYD:A");
  });
  it("classifies scan codes", () => {
    expect(S.classifyCode(" sar-hyd-2026-000412 ")).toEqual({ kind: "PARCEL", code: "SAR-HYD-2026-000412" });
    expect(S.classifyCode("RET-HYD-2026-000001").kind).toBe("RETURN");
    expect(S.classifyCode("z-hyd-a1").kind).toBe("ZONE");
    expect(S.classifyCode("404-3829174-5521093").kind).toBe("EXTERNAL");
  });
});
describe("class rule", () => {
  it("applies weight and size limits", () => {
    expect(S.classify(1450, [32, 24, 10])).toBe("S");
    expect(S.classify(1450, [40, 24, 10])).toBe("M");
    expect(S.classify(7000, [50])).toBe("M");
    expect(S.classify(9000, [50])).toBe("L");
    expect(S.classify(19000, [99])).toBe("L");
    expect(S.classify(21000, [50])).toBeNull();
    expect(S.classify(5000, [120])).toBeNull();
    expect(S.classify(500)).toBe("S");
    expect(S.unitsFor("L")).toBe(4);
  });
  it("vehicle rule", () => {
    expect(S.vehicleAccepts({ type: "BIKE", allowsLarge: true }, "L", 1)).toBe(true);
    expect(S.vehicleAccepts({ type: "BIKE", allowsLarge: true }, "L", 2)).toBe(false);
    expect(S.vehicleAccepts({ type: "BIKE", allowsLarge: false }, "L", 0)).toBe(false);
    expect(S.vehicleAccepts({ type: "VAN", allowsLarge: false }, "L", 9)).toBe(true);
    expect(S.vehicleAccepts({ type: "BIKE", allowsLarge: false }, "S", 9)).toBe(true);
  });
});
describe("pricing", () => {
  it("has defaults", () => {
    expect(S.deliveryRevenue(S.DEFAULT_PRICING, "S")).toBe(3800);
    expect(S.deliveryRevenue(S.DEFAULT_PRICING, "M")).toBe(5500);
    expect(S.deliveryRevenue(S.DEFAULT_PRICING, "L")).toBe(9000);
    expect(S.dailyAccrual(1_850_000)).toBe(71154);
    expect(S.warehouseCostPerDay(S.DEFAULT_PRICING, "HYD-001")).toBe(420000);
    expect(S.warehouseCostPerDay(S.DEFAULT_PRICING, "PUN-001")).toBe(450000);
  });
});
describe("IST helpers", () => {
  const t = new Date("2026-11-14T09:30:00Z"); // 15:00 IST
  it("dates and times", () => {
    expect(S.istDate(t)).toBe("2026-11-14");
    expect(S.istTime(t)).toBe("15:00");
    expect(S.istMinutes(t)).toBe(900);
    expect(S.istDate(new Date("2026-11-13T19:00:00Z"))).toBe("2026-11-14");
    expect(S.istToUtc("2026-11-14", "15:00").toISOString()).toBe("2026-11-14T09:30:00.000Z");
    expect(S.addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(S.daysBetween("2026-11-14", "2026-11-17")).toBe(3);
    expect(S.weekday("2026-11-15")).toBe(0);
    expect(S.istDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(S.istTime()).toMatch(/^\d{2}:\d{2}$/);
    expect(S.istMinutes()).toBeGreaterThanOrEqual(0);
  });
  it("windows", () => {
    expect(S.isInsideWindow(t, "2026-11-14", "W3")).toBe(true);
    expect(S.isInsideWindow(t, "2026-11-14", "W1")).toBe(false);
    expect(S.windowEnd("2026-11-14", "W4").toISOString()).toBe("2026-11-14T15:30:00.000Z");
    expect(S.windowAt(t)).toBe("W3");
    expect(S.windowAt(new Date("2026-11-14T02:00:00Z"))).toBeNull();
    expect(S.windowLabel("W1")).toBe("9 AM to 12 PM");
    expect(S.windowClosedForBooking(new Date("2026-11-13T15:00:00Z"), "2026-11-14", "W1")).toBe(false);
    expect(S.windowClosedForBooking(new Date("2026-11-13T22:00:00Z"), "2026-11-14", "W1")).toBe(true);
    expect(S.rescheduleDeadline("2026-11-15").toISOString()).toBe("2026-11-14T14:30:00.000Z");
  });
  it("earliest date and OTP expiry", () => {
    expect(S.earliestDeliveryDate(t)).toBe("2026-11-15");
    expect(S.earliestDeliveryDate(new Date("2026-11-14T17:00:00Z"))).toBe("2026-11-16");
    expect(S.endOfIstDay("2026-11-14").toISOString()).toBe("2026-11-14T18:29:59.999Z");
  });
  it("formats", () => {
    expect(S.formatDay("2026-11-14")).toBe("14 Nov");
    expect(S.formatIST(t)).toBe("14 Nov, 3:00 PM");
    expect(S.formatIST(new Date("2026-11-14T06:30:00Z"))).toBe("14 Nov, 12:00 PM");
    expect(S.formatIST(new Date("2026-11-13T18:45:00Z"))).toBe("14 Nov, 12:15 AM");
    expect(S.formatClock(t)).toBe("3:00 PM");
    expect(S.groupIndian(124560)).toBe("1,24,560");
    expect(S.groupIndian(12345678)).toBe("1,23,45,678");
    expect(S.groupIndian(999)).toBe("999");
    expect(S.groupIndian(-1000)).toBe("−1,000");
    expect(S.formatINR(12456000)).toBe("₹1,24,560");
    expect(S.formatINR(3850)).toBe("₹38.50");
    expect(S.formatINR(3800, { decimals: true })).toBe("₹38.00");
    expect(S.formatINR(-5000)).toBe("−₹50");
    expect(S.maskPhone("+919876543210")).toBe("+91 98XXX XX210");
    expect(S.maskPhone("123")).toBe("XXXXX");
    expect(S.maskEmail("priya.sharma@saarvyn.test")).toBe("pr***@saarvyn.test");
    expect(S.maskEmail("bad")).toBe("***");
  });
  it("geo", () => {
    const a = { lat: 17.4622, lng: 78.3568 };
    const b = { lat: 17.4401, lng: 78.3489 };
    const m = S.haversineMeters(a, b);
    expect(m).toBeGreaterThan(2000);
    expect(m).toBeLessThan(3000);
    expect(S.fallbackTravelMinutes(a, b)).toBeCloseTo(((m / 1000) * 1.35 * 60) / 22, 5);
    expect(S.fallbackTravelMinutes(a, b, "VAN")).toBeGreaterThan(S.fallbackTravelMinutes(a, b, "BIKE"));
    expect(Math.abs(S.roundCoord(17.46223, 100) - 17.46223)).toBeLessThan(0.001);
    expect(S.pinInfo("500084")?.locality).toBe("Kondapur");
    expect(S.pinInfo("411001")?.locality).toBe("Pune Camp");
    expect(S.pinInfo("000000")).toBeUndefined();
    expect(S.LIVE_BRANCHES).toHaveLength(2);
    expect(S.PLANNED_CITIES).toHaveLength(16);
    expect(S.HYD_PINS).toHaveLength(15);
    expect(S.BLR_PINS).toHaveLength(15);
  });
});
describe("schemas", () => {
  it("validates bodies", () => {
    expect(S.loginBody.safeParse({ identifier: "hyd.manager", password: "x" }).success).toBe(true);
    expect(S.loginBody.safeParse({ identifier: "hyd.manager", password: "x", extra: 1 }).success).toBe(false);
    expect(S.reservationBody.safeParse({ date: "2026-11-14", window: "W3" }).success).toBe(true);
    expect(S.reservationBody.safeParse({ date: "14-11-2026", window: "W3" }).success).toBe(false);
    expect(S.verifyOtpBody.safeParse({ otp: "12345", receiver: { type: "CUSTOMER", name: "A" } }).success).toBe(false);
    expect(S.publicTrackBody.safeParse({ code: "SAR-HYD-2026-000001" }).success).toBe(false);
    expect(S.leadBody.safeParse({ name: "A", email: "a@b.co", company: "C", consent: false }).success).toBe(false);
    expect(S.zPassword.safeParse("short").success).toBe(false);
    expect(S.zPassword.safeParse("longenough123").success).toBe(true);
    expect(S.shipmentInput.safeParse({}).success).toBe(false);
    expect(
      S.slotPlanRequest.safeParse({
        branchCode: "HYD-001",
        planDate: "2026-11-14",
        settings: { windows: ["W1"], bufferPct: 10, capacityMultiplierMax: 1.5 },
        parcels: [],
        agents: [],
        depot: { lat: 1, lng: 2 },
      }).success,
    ).toBe(true);
  });
});
