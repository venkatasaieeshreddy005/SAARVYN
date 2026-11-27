import { describe, expect, it } from "vitest";
import { PERMISSIONS, PERMISSION_MATRIX, ROLES, bmCanMarkLost, can, grantFor, permissionsFor } from "../src/index.js";
describe("permission matrix", () => {
  it("matches the snapshot", () => {
    const table = Object.fromEntries(ROLES.map((r) => [r, permissionsFor(r).map((p) => `${p}:${grantFor(r, p)}`)]));
    expect(table).toMatchSnapshot();
  });
  it("every permission is defined", () => {
    for (const p of PERMISSIONS) expect(PERMISSION_MATRIX[p]).toBeDefined();
  });
  it("exactly one role can reset the demo and only partners submit manifests", () => {
    expect(ROLES.filter((r) => can(r, "demo.reset"))).toEqual(["SUPER_ADMIN"]);
    expect(ROLES.filter((r) => can(r, "manifest.submit"))).toEqual(["PARTNER_USER"]);
    expect(can("DELIVERY_AGENT", "assignment.create")).toBe(false);
    expect(grantFor("BRANCH_MANAGER", "assignment.create")).toBe("BRANCH");
  });
  it("applies toggles", () => {
    expect(can("BRANCH_MANAGER", "employee.createSupport")).toBe(false);
    expect(can("BRANCH_MANAGER", "employee.createSupport", { BM_CAN_CREATE_SUPPORT: true })).toBe(true);
    expect(can("SUPPORT_EXECUTIVE", "reschedule")).toBe(true);
    expect(can("SUPPORT_EXECUTIVE", "reschedule", { SE_CAN_RESCHEDULE: false })).toBe(false);
    expect(can("OPS_ADMIN", "finance.view")).toBe(false);
    expect(can("OPS_ADMIN", "finance.view", { OPS_CAN_VIEW_FINANCE: true })).toBe(true);
    expect(bmCanMarkLost()).toBe(false);
    expect(bmCanMarkLost({ BM_CAN_MARK_LOST: true })).toBe(true);
  });
});
