import { istDate } from "@saarvyn/shared";
import { auth, closeApp, getApp, http, token } from "./helpers.js";
import { balanceTerritories, capCellsToAgents, zoneAgentUnits } from "../src/modules/scheduling/zones.js";

/** Capacity follows the agents; missed parcels go to the manager, not to auto assign. */
describe("capacity per zone and missed parcels", () => {
  afterAll(closeApp);

  it("counts a multi zone agent towards each zone by its work, and balances busy zones", () => {
    const agents = [
      { id: "a", capacityUnits: 40, maxStops: 32 },
      { id: "b", capacityUnits: 40, maxStops: 32 },
    ];
    const demand = { Z1: 60, Z2: 10 };
    // One agent covering both zones gives most of their day to the busier one.
    const can = zoneAgentUnits(["Z1", "Z2"], [{ agentId: "a", zones: ["Z1", "Z2"] }], agents, demand);
    expect(can.Z1).toBeGreaterThan(can.Z2 * 5);
    // A quiet zone's agent also takes the busy zone.
    const zones = [
      { code: "Z1", pins: ["500081"] },
      { code: "Z2", pins: ["500072"] },
    ];
    const t = balanceTerritories(
      zones,
      agents,
      [
        { agentId: "a", zones: ["Z1"] },
        { agentId: "b", zones: ["Z2"] },
      ],
      demand,
    );
    expect(t.find((x) => x.agentId === "b").zones).toContain("Z1");
  });

  it("never plans more in a zone than its agents can deliver, and never below bookings", () => {
    const cells = [
      { window: "W1", zone: "Z1", units: 50 },
      { window: "W1", zone: "Z2", units: 5 },
    ];
    const out = capCellsToAgents(cells, { Z1: 30, Z2: 20 }, new Map([["W1:Z1", 35]]));
    const z1 = out.find((c) => c.zone === "Z1").units;
    const z2 = out.find((c) => c.zone === "Z2").units;
    expect(z1).toBe(35); // booked units stay
    expect(z2).toBeLessThanOrEqual(20);
    expect(z2).toBeGreaterThan(5); // the excess moved where there was room
  });

  it("End shift sends undelivered parcels back to the customer as missed parcels for the manager", async () => {
    const app = await getApp();
    const db = app.get((await import("../src/common/core.js")).DB);
    const { ShiftStartService } = await import("../src/modules/delivery/shift-start.js");
    const date = istDate();
    const asg = await db.m.Assignment.findOne({ date, status: "ACTIVE" }).lean();
    if (!asg) return; // no assignments in this test data today
    const before = await db.m.Parcel.countDocuments({ "missed.reason": "AGENT_SHIFT_ENDED" });
    const r = await app.get(ShiftStartService).closeAgent(asg.agentId);
    const after = await db.m.Parcel.countDocuments({ "missed.reason": "AGENT_SHIFT_ENDED" });
    expect(after - before).toBe(r.moved);
    const h = await http();
    const t = await token("hydManager");
    const m = await h.get(`/api/v1/dispatch/missed?date=${date}`).set(auth(t));
    expect(m.status).toBe(200);
    const listed = m.body.ready.length + m.body.waitingForCustomer.length;
    if (r.moved && String(asg.branchId) === String((await db.m.Branch.findOne({ code: "HYD-001" }))._id))
      expect(listed).toBeGreaterThan(0);
    // Auto assign leaves missed parcels to the manager.
    const board = await h.get(`/api/v1/dispatch/board?date=${date}`).set(auth(t));
    expect(board.body.unassigned.every((p) => !p.missed)).toBe(true);
  });
});
