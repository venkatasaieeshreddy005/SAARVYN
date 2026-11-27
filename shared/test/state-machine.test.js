import { describe, expect, it } from "vitest";
import {
  PARCEL_STATUSES,
  PARCEL_TRANSITIONS,
  TERMINAL_PARCEL_STATUSES,
  afterHubStatus,
  allowedTargets,
  assertReturnTransition,
  assertTransition,
  canActorTransition,
  canReturnTransition,
  canTransition,
  findTransition,
  InvalidTransitionError,
  RETURN_TRANSITIONS,
  isTerminalParcelStatus,
} from "../src/index.js";
describe("parcel state machine", () => {
  it("allows every listed transition", () => {
    for (const rule of PARCEL_TRANSITIONS) {
      for (const from of rule.from) {
        if (rule.to === "PREVIOUS") {
          expect(canTransition(from, "SCHEDULED", "SCHEDULED")).toBe(true);
          expect(canTransition(from, "RECEIVED", "RECEIVED")).toBe(true);
        } else {
          expect(canTransition(from, rule.to)).toBe(true);
          for (const who of rule.who) expect(canActorTransition(from, rule.to, who)).toBe(true);
        }
      }
    }
  });
  it("rejects a sample of forbidden transitions", () => {
    const forbidden = [
      ["MANIFESTED", "DELIVERED"],
      ["RECEIVED", "OUT_FOR_DELIVERY"],
      ["AWAITING_SLOT", "ASSIGNED"],
      ["DELIVERED", "RTO_PENDING"],
      ["OUT_FOR_DELIVERY", "SCHEDULED"],
      ["CANCELLED", "RECEIVED"],
      ["ATTEMPT_FAILED", "DELIVERED"],
      ["SCHEDULED", "OUT_FOR_DELIVERY"],
      ["RTO_HANDED_OVER", "LOST"],
      ["OUT_FOR_DELIVERY", "ON_HOLD"],
    ];
    for (const [f, t] of forbidden) {
      expect(canTransition(f, t)).toBe(false);
      expect(() => assertTransition(f, t)).toThrow(InvalidTransitionError);
    }
  });
  it("terminal statuses have no outgoing transitions", () => {
    for (const s of TERMINAL_PARCEL_STATUSES) {
      expect(isTerminalParcelStatus(s)).toBe(true);
      expect(allowedTargets(s)).toEqual([]);
    }
    expect(isTerminalParcelStatus("SCHEDULED")).toBe(false);
  });
  it("any non terminal status can be declared lost", () => {
    for (const s of PARCEL_STATUSES.filter((x) => !TERMINAL_PARCEL_STATUSES.includes(x)))
      expect(canTransition(s, "LOST")).toBe(true);
  });
  it("release from hold only returns to the previous status", () => {
    expect(canTransition("ON_HOLD", "SCHEDULED", "SCHEDULED")).toBe(true);
    expect(canTransition("ON_HOLD", "SCHEDULED", "RECEIVED")).toBe(false);
    expect(canTransition("ON_HOLD", "OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY")).toBe(false);
    expect(allowedTargets("ON_HOLD", "ASSIGNED")).toContain("ASSIGNED");
    expect(allowedTargets("ON_HOLD")).not.toContain("ASSIGNED");
  });
  it("checks actors", () => {
    expect(canActorTransition("OUT_FOR_DELIVERY", "DELIVERED", "DELIVERY_AGENT")).toBe(true);
    expect(canActorTransition("OUT_FOR_DELIVERY", "DELIVERED", "BRANCH_MANAGER")).toBe(false);
    expect(canActorTransition("MANIFESTED", "CANCELLED", "API")).toBe(true);
    expect(canActorTransition("DELIVERED", "LOST", "SUPER_ADMIN")).toBe(false);
  });
  it("error carries from, to and allowed", () => {
    try {
      assertTransition("RECEIVED", "DELIVERED");
    } catch (e) {
      const err = e;
      expect(err.code).toBe("INVALID_TRANSITION");
      expect(err.allowed).toContain("AWAITING_SLOT");
    }
    expect(findTransition("SCHEDULED", "ASSIGNED")?.trigger).toBe("dispatch");
  });
  it("decides after hub status", () => {
    const base = { attempts: 1, maxAttempts: 3, todayIst: "2026-11-14", promisedBy: "2026-11-15", graceDays: 2 };
    expect(afterHubStatus(base)).toBe("AWAITING_SLOT");
    expect(afterHubStatus({ ...base, lastReason: "REFUSED" })).toBe("RTO_PENDING");
    expect(afterHubStatus({ ...base, attempts: 3 })).toBe("RTO_PENDING");
    expect(afterHubStatus({ ...base, todayIst: "2026-11-17" })).toBe("RTO_PENDING");
  });
  it("return state machine", () => {
    for (const [from, tos] of Object.entries(RETURN_TRANSITIONS)) {
      for (const to of tos) expect(canReturnTransition(from, to)).toBe(true);
    }
    expect(canReturnTransition("HANDED_TO_PARTNER", "CANCELLED")).toBe(false);
    expect(() => assertReturnTransition("REQUESTED", "PICKED_UP")).toThrow(InvalidTransitionError);
    expect(() => assertReturnTransition("REQUESTED", "AWAITING_SLOT")).not.toThrow();
  });
});
