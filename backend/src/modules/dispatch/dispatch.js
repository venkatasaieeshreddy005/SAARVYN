import * as S from "@saarvyn/shared";
import { istDate } from "@saarvyn/shared";
import { DB, ScopeService } from "../../common/core.js";

import { AppError, forbidden } from "../../common/errors.js";
import { mustFind } from "../../common/util.js";
import { idOr } from "../../common/util.js";

import { DispatchService } from "./dispatch.service.js";
export async function branchFor(db, scope, p, g, idOrCode) {
  const own = scope.branchOf(p);
  if (g !== "ALL" || p.actingBranchId) {
    if (!own) throw forbidden();
    const b = await mustFind(db.m.Branch, idOrCode ?? own, "Branch");
    if (String(b._id) !== own) throw forbidden("That branch is outside your scope.");
    return b;
  }
  if (!idOrCode)
    throw new AppError("VALIDATION_FAILED", "Choose a branch.", { fieldErrors: { branchId: ["Required"] } });
  return mustFind(db.m.Branch, idOrCode, "Branch");
}
export class DispatchController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [DispatchService, DB, ScopeService];
  }
  static {
    this.classMeta = { tags: ["dispatch"] };
  }
  static {
    this.routes = [
      {
        method: "put",
        path: "agents/:id/capacity",
        handler: "capacity",
        meta: { perm: ["assignment.create"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.agentCapacityBody },
        ],
      },
      {
        method: "get",
        path: "dispatch/board",
        handler: "board",
        meta: { perm: ["assignment.create"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "get",
        path: "dispatch/missed",
        handler: "missed",
        meta: { perm: ["assignment.create"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "post",
        path: "dispatch/run",
        handler: "run",
        status: 200,
        meta: { perm: ["assignment.create"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.dispatchRunBody }],
      },
      {
        method: "post",
        path: "assignments",
        handler: "assign",
        meta: { perm: ["assignment.create"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.assignBody }],
      },
      {
        method: "post",
        path: "assignments/reassign",
        handler: "reassign",
        status: 200,
        meta: { perm: ["assignment.create"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.reassignBody }],
      },
      {
        method: "post",
        path: "assignments/unassign",
        handler: "unassign",
        status: 200,
        meta: { perm: ["assignment.create"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.unassignBody }],
      },
      {
        method: "post",
        path: "dispatch/rebalance/preview",
        handler: "preview",
        status: 200,
        meta: { perm: ["assignment.create"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.rebalancePreviewBody }],
      },
      {
        method: "post",
        path: "dispatch/rebalance/apply",
        handler: "apply",
        status: 200,
        meta: { perm: ["assignment.create"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.rebalanceApplyBody }],
      },
      {
        method: "get",
        path: "routes",
        handler: "routes",
        meta: { perm: ["route.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "get",
        path: "routes/:id",
        handler: "route",
        meta: { perm: ["route.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "routes/:id/reorder",
        handler: "reorder",
        status: 200,
        meta: { perm: ["route.edit"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.reorderBody },
        ],
      },
      {
        method: "post",
        path: "routes/:id/recompute",
        handler: "recompute",
        status: 200,
        meta: { perm: ["route.edit"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
    ];
  }
  constructor(svc, db, scope) {
    this.svc = svc;
    this.db = db;
    this.scope = scope;
  }
  branch(p, g, id) {
    return branchFor(this.db, this.scope, p, g, id);
  }
  /** The manager's capacity for one agent on one day (any value; null goes back to the vehicle's). */
  async capacity(p, g, id, body) {
    const b = await this.branch(p, g);
    const e = await this.db.m.Employee.findOne({ _id: id, role: "DELIVERY_AGENT" }).lean();
    if (!e || String(e.branchId) !== String(b._id)) throw new AppError("NOT_FOUND", "Agent not found in this branch.");
    const shift = await this.db.m.Shift.findOne({ agentId: e._id, date: body.date, status: "ROSTERED" }).lean();
    if (!shift) throw new AppError("CONFLICT", `${e.name} has no shift on ${body.date}. Add one on Shifts and leave.`);
    const set = {};
    const unset = {};
    for (const k of ["capacityUnits", "maxStops"]) {
      if (body[k] === null) unset[k] = "";
      else if (body[k] !== undefined) set[k] = body[k];
    }
    await this.db.m.Shift.updateOne(
      { _id: shift._id },
      { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    );
    await this.svc.audit.log(p, {
      action: "agent.capacity",
      object: { kind: "employee", id: String(e._id), code: e.code },
      branchId: b._id,
      before: {
        capacityUnits: shift.capacityUnits ?? e.vehicle?.capacityUnits,
        maxStops: shift.maxStops ?? e.vehicle?.maxStops,
      },
      after: { date: body.date, ...body },
    });
    return {
      agentId: String(e._id),
      date: body.date,
      capacityUnits:
        body.capacityUnits === null
          ? e.vehicle?.capacityUnits
          : (body.capacityUnits ?? shift.capacityUnits ?? e.vehicle?.capacityUnits),
      maxStops: body.maxStops === null ? e.vehicle?.maxStops : (body.maxStops ?? shift.maxStops ?? e.vehicle?.maxStops),
    };
  }
  async board(p, g, q) {
    return this.svc.board(await this.branch(p, g, q.branchId), q.date ?? istDate());
  }
  async missed(p, g, q) {
    return this.svc.missed(await this.branch(p, g, q.branchId), q.date ?? istDate());
  }
  async run(p, g, b) {
    return this.svc.run(await this.branch(p, g, b.branchId), b.date, b.mode, "USER", p);
  }
  async assign(p, g, b) {
    return this.svc.assign(p, await this.branch(p, g), b);
  }
  async reassign(p, g, b) {
    return this.svc.reassign(p, await this.branchOfParcels(p, g, b.parcelIds), b);
  }
  async unassign(p, g, b) {
    return this.svc.unassign(p, await this.branchOfParcels(p, g, b.parcelIds), b);
  }
  async branchOfParcels(p, g, ids) {
    const first = await this.db.m.Parcel.findOne({ ...idOr(ids[0]) }).lean();
    if (!first) throw new AppError("NOT_FOUND", "Parcel not found.");
    return this.branch(p, g, String(first.branchId));
  }
  async preview(p, g, b) {
    return this.svc.rebalancePreview(p, await this.branch(p, g, b.branchId), b.date);
  }
  async apply(p, g, b) {
    const d = await this.db.m.AiDecision.findById(b.decisionId).lean();
    if (!d) throw new AppError("NOT_FOUND", "Preview not found.");
    return this.svc.rebalanceApply(p, await this.branch(p, g, String(d.branchId)), b.decisionId);
  }
  async routes(p, g, q) {
    const date = q.date ?? istDate();
    const f = { date };
    if (p.role === "DELIVERY_AGENT") f.agentId = p.employeeId;
    else f.branchId = (await this.branch(p, g, q.branchId))._id;
    const routes = await this.db.m.Route.find(f).sort({ agentId: 1, run: 1 }).lean();
    const agents = new Map(
      (
        await this.db.m.Employee.find({ _id: { $in: routes.map((r) => r.agentId) } })
          .select("name code vehicle")
          .lean()
      ).map((e) => [String(e._id), e]),
    );
    return { date, items: routes.map((r) => ({ ...r, id: String(r._id), agent: agents.get(String(r.agentId)) })) };
  }
  async route(p, g, id) {
    const r = await this.db.m.Route.findById(id).lean();
    if (!r) throw new AppError("NOT_FOUND", "Route not found.");
    await this.scope.assertIn(p, g, "route", r, "Route");
    const history = await this.db.m.AuditLog.find({ "object.id": id }).sort({ at: -1 }).limit(20).lean();
    return { ...r, history };
  }
  async reorder(p, g, id, b) {
    const r = await this.db.m.Route.findById(id).lean();
    await this.scope.assertIn(p, g, "route", r, "Route");
    return this.svc.reorder(p, id, b.stopSeqs, b.reason);
  }
  async recompute(p, g, id) {
    const r = await this.db.m.Route.findById(id).lean();
    await this.scope.assertIn(p, g, "route", r, "Route");
    const b = await this.branch(p, g, String(r.branchId));
    return { recomputed: await this.svc.recomputeAgents(b, r.date, [String(r.agentId)], p) };
  }
}
