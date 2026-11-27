import * as S from "@saarvyn/shared";
import { addDays, istDate } from "@saarvyn/shared";
import { DB, ScopeService } from "../../common/core.js";

import { AppError, forbidden } from "../../common/errors.js";
import { mustFind } from "../../common/util.js";
import { DecisionsService } from "../ai/decisions.service.js";
import { ParcelsService } from "../parcels/parcels.js";
import { SchedulingService } from "./scheduling.service.js";

export class SchedulingController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [SchedulingService, ParcelsService, DB, ScopeService, DecisionsService];
  }
  static {
    this.classMeta = { tags: ["scheduling"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "slot-plans",
        handler: "plans",
        meta: { perm: ["slotPlan.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zquery", schema: S.slotPlansQuery }],
      },
      {
        method: "post",
        path: "slot-plans/run",
        handler: "run",
        status: 200,
        meta: { perm: ["slotPlan.approve"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.runPlanBody }],
      },
      {
        method: "post",
        path: "slot-plans/:id/approve",
        handler: "approve",
        status: 200,
        meta: { perm: ["slotPlan.approve"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "patch",
        path: "slot-plans/:id/zones/:zone",
        handler: "zoneForecast",
        meta: { perm: ["slot.adjust"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "param", name: "zone" },
          { kind: "zbody", schema: S.zoneForecastBody },
        ],
      },
      {
        method: "put",
        path: "slot-plans/:id/territories",
        handler: "territories",
        meta: { perm: ["slot.adjust"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.territoriesBody },
        ],
      },
      {
        method: "get",
        path: "slot-plans/week",
        handler: "week",
        meta: { perm: ["slotPlan.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zquery", schema: S.slotPlansQuery }],
      },
      {
        method: "post",
        path: "slot-plans/:id/undo",
        handler: "undo",
        status: 200,
        meta: { perm: ["aiDecision.undo"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "patch",
        path: "delivery-slots/:id",
        handler: "patchSlot",
        meta: { perm: ["slot.adjust"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.patchSlotBody },
        ],
      },
      {
        method: "get",
        path: "parcels/:id/slot-options",
        handler: "options",
        meta: { perm: ["slot.reserve", "reschedule"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "parcels/:id/reservation",
        handler: "reserve",
        meta: { perm: ["slot.reserve", "reschedule"], idempotent: { required: false } },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.reservationBody },
        ],
      },
      {
        method: "post",
        path: "parcels/:id/reschedule",
        handler: "reschedule",
        meta: { perm: ["reschedule"], idempotent: { required: false } },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.reservationBody },
        ],
      },
      {
        method: "post",
        path: "parcels/:id/combine",
        handler: "combine",
        status: 200,
        meta: { perm: ["customer.self"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.combineBody },
        ],
      },
      {
        method: "post",
        path: "ai/decisions/:id/undo-parcel/:parcelId",
        handler: "undoOne",
        status: 200,
        meta: { perm: ["aiDecision.undo"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }, { kind: "param", name: "parcelId" }],
      },
    ];
  }
  constructor(svc, parcels, db, scope, decisions) {
    this.svc = svc;
    this.parcels = parcels;
    this.db = db;
    this.scope = scope;
    this.decisions = decisions;
  }
  async branch(p, g, idOrCode) {
    const own = this.scope.branchOf(p);
    if (g !== "ALL" || p.actingBranchId) {
      if (!own) throw forbidden();
      if (idOrCode) {
        const b = await mustFind(this.db.m.Branch, idOrCode, "Branch");
        if (String(b._id) !== own) throw forbidden("That branch is outside your scope.");
        return b;
      }
      return mustFind(this.db.m.Branch, own, "Branch");
    }
    if (!idOrCode)
      throw new AppError("VALIDATION_FAILED", "Choose a branch.", { fieldErrors: { branchId: ["Required"] } });
    return mustFind(this.db.m.Branch, idOrCode, "Branch");
  }
  async plans(p, g, q) {
    const b = await this.branch(p, g, q.branchId);
    const date = q.date ?? addDays(istDate(), 1);
    return {
      branch: { id: String(b._id), code: b.code, city: b.city },
      date,
      ...(await this.svc.planView(b, date)),
      history: await this.svc.plansFor(b._id, date),
    };
  }
  async run(p, g, body) {
    const b = await this.branch(p, g, body.branchId);
    if (body.date <= istDate()) throw new AppError("VALIDATION_FAILED", "Plans are made for tomorrow or later.");
    if (body.date > addDays(istDate(), 7))
      throw new AppError("VALIDATION_FAILED", "Plans can be made up to 7 days ahead.");
    return this.svc.runPlan(b, body.date, "USER", p);
  }
  async zoneForecast(p, g, id, zone, b) {
    const plan = await this.db.m.SlotPlan.findById(id).lean();
    await this.scope.assertIn(p, g, "slotPlan", plan, "Plan");
    return this.svc.setZoneForecast(p, id, zone, b.managerForecast);
  }
  async territories(p, g, id, b) {
    const plan = await this.db.m.SlotPlan.findById(id).lean();
    await this.scope.assertIn(p, g, "slotPlan", plan, "Plan");
    return this.svc.setTerritories(p, id, b.territories);
  }
  /** The next 7 days at a glance: plan status, agents on shift, forecast and capacity per day. */
  async week(p, g, q) {
    const b = await this.branch(p, g, q.branchId);
    return { branch: { id: String(b._id), code: b.code, city: b.city }, days: await this.svc.weekView(b) };
  }
  async approve(p, g, id) {
    const plan = await this.db.m.SlotPlan.findById(id).lean();
    await this.scope.assertIn(p, g, "slotPlan", plan, "Plan");
    return this.svc.approve(p, id);
  }
  async undo(p, g, id) {
    const plan = await this.db.m.SlotPlan.findById(id).lean();
    await this.scope.assertIn(p, g, "slotPlan", plan, "Plan");
    if (!plan?.decisionId) throw new AppError("CONFLICT", "This plan has no AI decision to undo.");
    return this.decisions.undo(String(plan.decisionId), p);
  }
  async patchSlot(p, g, id, b) {
    const slot = await this.db.m.DeliverySlot.findById(id).lean();
    await this.scope.assertIn(p, g, "slotPlan", slot, "Slot");
    return this.svc.patchSlot(p, id, b);
  }
  async options(p, g, id) {
    const parcel = await this.parcels.scoped(p, g, id);
    return this.svc.slotOptions(parcel, parcel.status === "SCHEDULED");
  }
  async reserve(p, g, id, b) {
    const parcel = await this.parcels.scoped(p, g, id);
    const source = p.role === "CUSTOMER" ? "CUSTOMER" : p.role === "SUPPORT_EXECUTIVE" ? "SUPPORT" : "MANAGER";
    return this.svc.reserve(p, parcel, b, source);
  }
  async reschedule(p, g, id, b) {
    const parcel = await this.parcels.scoped(p, g, id);
    const source = p.role === "CUSTOMER" ? "CUSTOMER" : p.role === "SUPPORT_EXECUTIVE" ? "SUPPORT" : "MANAGER";
    return this.svc.reschedule(p, parcel, b, source);
  }
  async combine(p, g, id, b) {
    return this.svc.combine(p, await this.parcels.scoped(p, g, id), b.withParcelIds);
  }
  async undoOne(p, g, id, parcelId) {
    const d = await this.db.m.AiDecision.findById(id).lean();
    await this.scope.assertIn(p, g, "decision", d, "Decision");
    return this.svc.undoOne(p, id, parcelId);
  }
}
