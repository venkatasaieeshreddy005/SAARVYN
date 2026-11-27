import * as S from "@saarvyn/shared";
import {
  WINDOWS,
  endOfIstDay,
  fallbackTravelMinutes,
  formatDay,
  haversineMeters,
  istToUtc,
  vehicleAccepts,
  zoneOfPin,
} from "@saarvyn/shared";
import { assignTerritories, ensureBranchZones, zoneCentre } from "../scheduling/zones.js";
import { Types } from "mongoose";
import { AuditService, DB } from "../../common/core.js";
import { AppError } from "../../common/errors.js";
import { logger } from "../../common/logger.js";
import { idOr } from "../../common/util.js";
import { geo } from "../../db/schemas.js";
import { DecisionsService } from "../ai/decisions.service.js";
import { SieClient } from "../ai/sie.client.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { IncidentsCore } from "../parcels/parcels.js";
import { ParcelStateService } from "../parcels/state.service.js";
import { RealtimeService } from "../realtime/realtime.js";
import { SnapshotService } from "../scheduling/snapshot.service.js";
const RET = "RET:";
/** A missed parcel the manager has not yet given to an agent: the AI's automatic dispatch leaves it alone. */
const MISSED_WAITING = { "missed.reason": { $exists: true }, "missed.assignedAt": { $exists: false } };

export class DispatchService {
  static {
    this.inject = [
      DB,
      SnapshotService,
      SieClient,
      DecisionsService,
      ParcelStateService,
      AuditService,
      NotificationsService,
      IncidentsCore,
      RealtimeService,
    ];
  }
  constructor(db, snapshot, sie, decisions, state, audit, notify, incidents, rt) {
    this.db = db;
    this.snapshot = snapshot;
    this.sie = sie;
    this.decisions = decisions;
    this.state = state;
    this.audit = audit;
    this.notify = notify;
    this.incidents = incidents;
    this.rt = rt;
  }
  onModuleInit() {
    this.decisions.registerUndo("AI-08", (d, by, s) => this.undoDispatch(d, by, s));
    this.decisions.registerUndo("AI-19", (d, by, s) => this.undoDispatch(d, by, s));
  }
  /* ------------------------------------------------------------------ snapshot */
  async request(b, date, mode, opts = {}) {
    const warehouse = await this.db.m.Warehouse.findOne({ branchId: b._id, status: "ACTIVE" }).lean();
    const statuses = opts.statuses ?? (opts.includeAssigned ? ["SCHEDULED", "ASSIGNED"] : ["SCHEDULED"]);
    // Missed parcels (failed or moved at shift end) wait for the manager to assign them by hand; the AI routes them
    // only once they belong to an agent. Route recomputes still see every parcel an agent holds.
    const parcels = await this.snapshot.parcelsFor({
      branchId: b._id,
      deliveryDate: date,
      status: { $in: statuses },
      ...(mode === "RECOMPUTE" ? {} : { $nor: [MISSED_WAITING] }),
    });
    const returns = await this.db.m.ReturnRequest.find({
      branchId: b._id,
      pickupDate: date,
      status: { $in: opts.includeAssigned ? ["SCHEDULED", "ASSIGNED"] : ["SCHEDULED"] },
    }).lean();
    let agents = await this.snapshot.agents(b._id, date, { requireCheckIn: mode === "FINAL" });
    if (mode === "FINAL" && !agents.length) agents = await this.snapshot.agents(b._id, date);
    if (opts.agentIds) agents = agents.filter((a) => opts.agentIds.includes(a.id));
    const pickups = returns.map((r) => ({
      id: RET + String(r._id),
      pin: r.pin,
      lat: r.pickupLocation.coordinates[1],
      lng: r.pickupLocation.coordinates[0],
      class: "S",
      units: 1,
      promisedBy: r.pickupDate,
      status: "SCHEDULED",
      ...(r.window ? { window: r.window } : {}),
      prefWindows: [],
      attempts: r.attemptCount ?? 0,
      codAmount: 0,
      fragile: false,
      customerId: String(r.customerId),
      firstTimeCustomer: false,
      kind: "PICKUP",
      ...(r.exchangeParcelId ? { linkedParcelId: String(r.exchangeParcelId) } : {}),
    }));
    const fixed = [];
    if (opts.includeAssigned) {
      const asg = await this.db.m.Assignment.find({ branchId: b._id, date, status: "ACTIVE" }).lean();
      for (const a of asg)
        fixed.push({
          parcelId: a.parcelId ? String(a.parcelId) : RET + String(a.returnId),
          agentId: String(a.agentId),
        });
    }
    return {
      req: {
        branchCode: b.code,
        date,
        mode,
        parcels: [...parcels.map((p) => p.snap), ...pickups],
        agents: agents.map(({ recentAbsences, tenureDays, ...a }) => (void recentAbsences, void tenureDays, a)),
        depot: this.snapshot.depot(b, warehouse),
        fixed,
        // Recompute follows a click (move, assign, shift start), so it gets a short budget; one agent's route converges fast.
        timeLimitSec: mode === "RECOMPUTE" ? 4 : 30,
        costs: {
          bikePerKmPaise: b.routeCosts?.bikePerKmPaise ?? 300,
          vanPerKmPaise: b.routeCosts?.vanPerKmPaise ?? 800,
          perMinutePaise: b.routeCosts?.perMinutePaise ?? 200,
        },
      },
      agents,
      parcels,
      returns,
    };
  }
  /** Node fallback (SIE unreachable): cluster by PIN, round robin by remaining capacity, nearest neighbour by window. */
  nodeFallback(req) {
    const fixed = new Map(req.fixed.map((f) => [f.parcelId, f.agentId]));
    const left = new Map(req.agents.map((a) => [a.id, { stops: a.maxStops, units: a.capacityUnits }]));
    const assignments = [];
    const unassigned = [];
    const byPin = new Map();
    for (const p of req.parcels) byPin.set(p.pin, [...(byPin.get(p.pin) ?? []), p]);
    for (const [, ps] of [...byPin.entries()].sort((a, b) => b[1].length - a[1].length)) {
      for (const p of ps) {
        const fixedAgent = fixed.get(p.id);
        const cands = req.agents.filter(
          (a) => (!fixedAgent || a.id === fixedAgent) && left.get(a.id).stops > 0 && left.get(a.id).units >= p.units,
        );
        const a = cands.sort((x, y) => left.get(y.id).units - left.get(x.id).units)[0];
        if (!a) {
          unassigned.push({ parcelId: p.id, reason: "No agent with capacity" });
          continue;
        }
        left.get(a.id).stops--;
        left.get(a.id).units -= p.units;
        assignments.push({ parcelId: p.id, agentId: a.id, window: p.window });
      }
    }
    const routes = [];
    for (const a of req.agents) {
      const mine = assignments
        .filter((x) => x.agentId === a.id)
        .map((x) => req.parcels.find((p) => p.id === x.parcelId));
      if (!mine.length) continue;
      const stops = [];
      let pos = { lat: req.depot.lat, lng: req.depot.lng };
      let clock = Number(a.shift[0].slice(0, 2)) * 60 + Number(a.shift[0].slice(3));
      let km = 0;
      for (const w of S.WINDOW_IDS) {
        const todo = mine.filter((p) => (p.window ?? "W2") === w);
        const ws = Number(WINDOWS[w].start.slice(0, 2)) * 60;
        while (todo.length) {
          todo.sort((x, y) => S.haversineMeters(pos, x) - S.haversineMeters(pos, y));
          const p = todo.shift();
          const t = fallbackTravelMinutes(pos, p, a.vehicle);
          km += (S.haversineMeters(pos, p) / 1000) * 1.35;
          clock = Math.max(clock + t, ws);
          const svc = { S: 6, M: 7, L: 9 }[p.class] + (p.codAmount > 0 ? 3 : 0);
          stops.push({
            seq: stops.length + 1,
            kind: p.kind ?? "DELIVERY",
            parcelIds: [p.id],
            lat: p.lat,
            lng: p.lng,
            window: w,
            etaStart:
              istToUtc(req.date, "00:00").toISOString().replace(/T.*/, "") &&
              new Date(istToUtc(req.date, "00:00").getTime() + clock * 60_000).toISOString(),
            etaEnd: new Date(istToUtc(req.date, "00:00").getTime() + (clock + svc + 5) * 60_000).toISOString(),
            serviceMinutes: svc,
          });
          clock += svc;
          pos = p;
        }
      }
      routes.push({
        agentId: a.id,
        run: 1,
        stops,
        distanceKm: Math.round(km * 10) / 10,
        durationMin: Math.round(clock - Number(a.shift[0].slice(0, 2)) * 60),
        geometry: [[req.depot.lng, req.depot.lat], ...stops.map((s) => [s.lng, s.lat])],
      });
    }
    return { assignments, routes, unassigned, agentSummaries: [] };
  }
  /* ------------------------------------------------------------------ guardrails (08 §3) */
  async validate(b, date, d, agents) {
    const errors = [];
    const am = new Map(agents.map((a) => [a.id, a]));
    const ids = d.assignments.filter((a) => !a.parcelId.startsWith(RET)).map((a) => a.parcelId);
    const parcels = new Map((await this.db.m.Parcel.find({ _id: { $in: ids } }).lean()).map((p) => [String(p._id), p]));
    const stops = new Map();
    const largePerRun = new Map();
    for (const a of d.assignments) {
      const ag = am.get(a.agentId);
      if (!ag) {
        errors.push(`unknown agent ${a.agentId}`);
        continue;
      }
      if (a.parcelId.startsWith(RET)) continue;
      const p = parcels.get(a.parcelId);
      if (!p) continue;
      if (String(p.branchId) !== String(b._id)) errors.push(`cross branch assignment ${p.code}`);
      if (p.status === "OUT_FOR_DELIVERY") errors.push(`${p.code} is out for delivery`);
      if (a.window && p.window && a.window !== p.window) errors.push(`${p.code} active reservation window changed`);
      if (p.deliveryDate !== date) errors.push(`${p.code} reservation date changed`);
    }
    for (const r of d.routes) {
      const ag = am.get(r.agentId);
      if (!ag) continue;
      stops.set(r.agentId, (stops.get(r.agentId) ?? 0) + r.stops.length);
      let units = 0;
      for (const s of r.stops) {
        for (const pid of s.parcelIds) {
          if (pid.startsWith(RET)) {
            units += 1;
            continue;
          }
          const p = parcels.get(pid);
          units += p?.units ?? 1;
          if (p?.class === "L") {
            const k = `${r.agentId}:${r.run}`;
            if (!vehicleAccepts({ type: ag.vehicle, allowsLarge: ag.allowsLarge }, "L", largePerRun.get(k) ?? 0))
              errors.push(`${r.agentId} run ${r.run} cannot carry another large parcel`);
            largePerRun.set(k, (largePerRun.get(k) ?? 0) + 1);
          }
        }
      }
      if (units > ag.capacityUnits) errors.push(`${r.agentId} run ${r.run} exceeds vehicle capacity`);
      const end = istToUtc(date, ag.shift[1]).getTime() + 30 * 60_000;
      if (r.stops.some((s) => new Date(s.etaEnd).getTime() > end + 90 * 60_000))
        errors.push(`${r.agentId} route ends long after shift end + 30 min`);
    }
    for (const [aid, n] of stops) if (n > (am.get(aid)?.maxStops ?? 0)) errors.push(`${aid} exceeds max stops`);
    return errors;
  }
  /* ------------------------------------------------------------------ run & apply */
  /**
   * Splits a dispatch request by territory. Territories come from the day's plan (as the manager left them), or are
   * made now from the parcels per zone. Agents absent today are dropped; a zone left without agents joins the
   * nearest territory that has agents.
   */
  async territoryGroups(b, date, req) {
    const zones = await ensureBranchZones(this.db, b);
    const zoneOf = (pin) => zoneOfPin(zones, pin);
    const plan = await this.db.m.SlotPlan.findOne({
      branchId: b._id,
      date,
      status: { $in: ["OPEN", "CLOSED", "HELD", "PROPOSED"] },
    })
      .sort({ createdAt: -1 })
      .lean();
    const present = new Set(req.agents.map((a) => a.id));
    let territories = (plan?.territories ?? [])
      .map((t) => ({ agentId: String(t.agentId), zones: t.zones }))
      .filter((t) => present.has(t.agentId));
    const covered = new Set(territories.map((t) => t.agentId));
    const demand = {};
    for (const p of req.parcels) demand[zoneOf(p.pin)] = (demand[zoneOf(p.pin)] ?? 0) + (p.units ?? 1);
    const loose = req.agents.filter((a) => !covered.has(a.id));
    if (!territories.length) territories = assignTerritories(zones, req.agents, demand);
    else if (loose.length) territories = [...territories, ...assignTerritories(zones, loose, demand)];
    // Keep the zones used today on the plan, so the board, the maps and the next run all agree.
    if (plan && (!plan.territories?.length || loose.length))
      await this.db.m.SlotPlan.updateOne(
        { _id: plan._id },
        { $set: { territories: territories.map((t) => ({ agentId: new Types.ObjectId(t.agentId), zones: t.zones })) } },
      );
    // Agents that share the same set of zones are planned together.
    const byKey = new Map();
    for (const t of territories) {
      const key = [...t.zones].sort().join("+");
      if (!byKey.has(key)) byKey.set(key, { zones: [...t.zones], agentIds: [] });
      byKey.get(key).agentIds.push(t.agentId);
    }
    const groups = [...byKey.values()];
    // Zones nobody covers today join the nearest covered group.
    const centre = (code) => zoneCentre(zones.find((z) => z.code === code) ?? { pins: [] });
    for (const z of zones) {
      if (!groups.length || groups.some((g) => g.zones.includes(z.code))) continue;
      const cz = centre(z.code);
      let best = groups[0];
      for (const g of groups) {
        const a = centre(g.zones[0]);
        const c0 = centre(best.zones[0]);
        if (cz && a && c0 && haversineMeters(cz, a) < haversineMeters(cz, c0)) best = g;
      }
      best.zones.push(z.code);
    }
    const agentById = new Map(req.agents.map((a) => [a.id, a]));
    // A zone shared by two territories: each parcel goes to the first group only, so no parcel is planned twice.
    const taken = new Set();
    return groups.map((g) => {
      const parcels = req.parcels.filter((p) => !taken.has(p.id) && g.zones.includes(zoneOf(p.pin)));
      parcels.forEach((p) => taken.add(p.id));
      return { zones: g.zones, agents: g.agentIds.map((id) => agentById.get(id)).filter(Boolean), parcels };
    });
  }
  /**
   * Parcels a zone's own agents could not take go to any agent who still has room, in any zone. Those agents are
   * planned again together with what they already have, so their routes stay ordered for least time and distance.
   */
  async overflow(req, agents, env) {
    const left = new Set((env.decision.unassigned ?? []).map((u) => u.parcelId));
    if (!left.size) return env;
    const mine = new Map();
    for (const a of env.decision.assignments) mine.set(a.agentId, [...(mine.get(a.agentId) ?? []), a.parcelId]);
    const unitsOf = new Map(req.parcels.map((p) => [p.id, p.units ?? 1]));
    const spare = agents.filter((a) => {
      const ids = mine.get(a.id) ?? [];
      const units = ids.reduce((t, id) => t + (unitsOf.get(id) ?? 1), 0);
      return ids.length < a.maxStops && units < a.capacityUnits;
    });
    if (!spare.length) return env;
    const spareIds = new Set(spare.map((a) => a.id));
    const keepFor = (aid) => mine.get(aid) ?? [];
    const ids = new Set([...left, ...spare.flatMap((a) => keepFor(a.id))]);
    const sub = {
      ...req,
      parcels: req.parcels.filter((p) => ids.has(p.id)),
      agents: req.agents.filter((a) => spareIds.has(a.id)),
      fixed: [
        ...req.fixed.filter((f) => spareIds.has(f.agentId) && ids.has(f.parcelId)),
        ...spare.flatMap((a) => keepFor(a.id).map((pid) => ({ parcelId: pid, agentId: a.id }))),
      ],
    };
    let ov;
    try {
      ov = await this.sie.call("/dispatch/plan", sub);
    } catch {
      return env;
    }
    const placed = (ov.decision.assignments ?? []).filter((x) => left.has(x.parcelId)).length;
    if (!placed) return env;
    const d = env.decision;
    return {
      ...env,
      decision: {
        assignments: [...d.assignments.filter((x) => !spareIds.has(x.agentId)), ...(ov.decision.assignments ?? [])],
        routes: [...d.routes.filter((r) => !spareIds.has(r.agentId)), ...(ov.decision.routes ?? [])],
        unassigned: [...d.unassigned.filter((u) => !ids.has(u.parcelId)), ...(ov.decision.unassigned ?? [])],
        agentSummaries: [
          ...d.agentSummaries.filter((x) => !spareIds.has(x.agentId)),
          ...(ov.decision.agentSummaries ?? []),
        ],
      },
      explanation: `${env.explanation} ${placed} parcels from zones whose agents were full went to agents with spare capacity in other zones.`,
    };
  }
  async run(b, date, mode, trigger, actor) {
    const { req, agents } = await this.request(b, date, mode, { includeAssigned: true });
    // Parcels already assigned keep their agent unless the agent is no longer available (absence recovery).
    const availableIds = new Set(agents.map((a) => a.id));
    req.fixed = req.fixed.filter((f) => availableIds.has(f.agentId));
    if (!req.parcels.length) return { decision: null, assigned: 0, explanation: "No parcels to dispatch." };
    // Territories: each group of agents only gets parcels in its own zones, so routes do not cross.
    const groups = await this.territoryGroups(b, date, req);
    const parts = [];
    for (const g of groups) {
      const sub = {
        ...req,
        parcels: g.parcels,
        agents: g.agents,
        fixed: req.fixed.filter((f) => g.agents.some((a) => a.id === f.agentId)),
      };
      if (!sub.parcels.length) continue;
      if (!sub.agents.length) {
        parts.push({
          decision: {
            assignments: [],
            routes: [],
            unassigned: sub.parcels.map((p) => ({ parcelId: p.id, reason: "No agent covers this zone" })),
            agentSummaries: [],
          },
          fallbackUsed: false,
        });
        continue;
      }
      try {
        parts.push(await this.sie.call("/dispatch/plan", sub));
      } catch (e) {
        logger.warn({ err: e.message }, "SIE unreachable, Node dispatch fallback");
        parts.push({
          decision: this.nodeFallback(sub),
          modelVersions: { "AI-08": "fallback", "AI-09": "fallback" },
          fallbackUsed: true,
        });
      }
    }
    const fb = parts.some((x) => x.fallbackUsed);
    let env = {
      decision: {
        assignments: parts.flatMap((x) => x.decision.assignments ?? []),
        routes: parts.flatMap((x) => x.decision.routes ?? []),
        unassigned: parts.flatMap((x) => x.decision.unassigned ?? []),
        agentSummaries: parts.flatMap((x) => x.decision.agentSummaries ?? []),
      },
      modelVersions: parts.find((x) => x.modelVersions)?.modelVersions ?? { "AI-08": "fallback", "AI-09": "fallback" },
      fallbackUsed: fb,
      explanation: `${groups.filter((g) => g.agents.length).length} territories planned separately so routes stay in their own zones. ${
        parts.some((x) => x.modelVersions?.["AI-08"] === "fallback")
          ? "The AI engine was unreachable for some of them, so those were clustered and routed nearest first."
          : `Agents assigned with CP-SAT and routes ordered with OR-Tools within customer windows.${
              fb ? " Stop times used standard values because the time models were still training." : ""
            }`
      }`,
      latencyMs: parts.reduce((t, x) => t + (x.latencyMs ?? 0), 0),
    };
    env = await this.overflow(req, agents, env);
    let errors = await this.validate(b, date, env.decision, agents);
    if (errors.length) {
      await this.decisions.record({
        capability: "AI-08",
        branchId: b._id,
        date,
        trigger,
        title: `Rejected dispatch for ${formatDay(date)}`,
        request: req,
        envelope: env,
        applied: false,
        guardrailErrors: errors,
        isDemo: !!b.isDemo,
      });
      await this.incidents.open({
        type: "ANOMALY",
        severity: "MEDIUM",
        branchId: b._id,
        note: `AI dispatch rejected by guardrails: ${errors.slice(0, 3).join("; ")}`,
        by: actor,
        isDemo: !!b.isDemo,
      });
      env = {
        decision: this.nodeFallback(req),
        modelVersions: { "AI-08": "fallback", "AI-09": "fallback" },
        fallbackUsed: true,
        explanation: "The AI dispatch failed a guardrail, so the rule based fallback was used.",
        latencyMs: 0,
      };
      errors = await this.validate(b, date, env.decision, agents);
    }
    const decision = await this.decisions.record({
      capability: "AI-08",
      branchId: b._id,
      date,
      trigger,
      title: `${mode === "FINAL" ? "Final" : "Provisional"} dispatch for ${formatDay(date)}`,
      request: req,
      envelope: env,
      applied: true,
      undoUntil: endOfIstDay(date),
      isDemo: !!b.isDemo,
    });
    const before = await this.apply(
      b,
      date,
      env.decision,
      mode === "FINAL" ? "ACTIVE" : "PROVISIONAL",
      actor,
      decision._id,
    );
    await this.decisions.patch(decision._id, {
      before,
      affected: env.decision.assignments.map((a) => ({
        kind: a.parcelId.startsWith(RET) ? "return" : "parcel",
        id: a.parcelId.replace(RET, ""),
      })),
    });
    if (env.decision.unassigned.length) {
      await this.notify.notifyBranch(b._id, {
        kind: "ALERT",
        title: `${env.decision.unassigned.length} parcels could not be placed on any agent for ${formatDay(date)}`,
        link: "/branch/dispatch",
        severity: "HIGH",
      });
    }
    for (const a of agents)
      this.rt.emit(`agent:${a.id}`, "route.updated", { type: "route", id: a.id, patch: { date } });
    this.rt.emit(`branch:${b._id}`, "assignment.changed", {
      type: "dispatch",
      id: String(decision._id),
      patch: { mode },
    });
    return {
      decision: decision.code,
      assigned: env.decision.assignments.length,
      unassigned: env.decision.unassigned.length,
      explanation: env.explanation,
      fallbackUsed: env.fallbackUsed,
    };
  }
  /** Writes assignments, transitions parcels and replaces routes; returns the previous state for undo. */
  async apply(b, date, d, routeStatus, actor, decisionId, opts = {}) {
    const before = [];
    await this.db.tx(async (s) => {
      for (const a of d.assignments) {
        if (a.parcelId.startsWith(RET)) {
          const rid = a.parcelId.slice(RET.length);
          const r = await this.db.m.ReturnRequest.findById(rid).session(s);
          if (!r) continue;
          const cur = await this.db.m.Assignment.findOne({ returnId: r._id, status: "ACTIVE" }).session(s);
          if (cur && String(cur.agentId) === a.agentId) continue;
          if (cur)
            await this.db.m.Assignment.updateOne({ _id: cur._id }, { $set: { status: "REPLACED" } }, { session: s });
          const [na] = await this.db.m.Assignment.create(
            [
              {
                returnId: r._id,
                agentId: a.agentId,
                branchId: b._id,
                date,
                window: a.window ?? r.window,
                status: "ACTIVE",
                source: opts.source ?? "AI",
                decisionId,
                assignedBy: actor.userId,
                previousAssignmentId: cur?._id,
                isDemo: !!r.isDemo,
              },
            ],
            { session: s },
          );
          if (r.status === "SCHEDULED")
            await this.state.transitionReturn(
              { returnId: r._id, to: "ASSIGNED", actor, set: { assignmentId: na._id } },
              s,
            );
          else
            await this.db.m.ReturnRequest.updateOne({ _id: r._id }, { $set: { assignmentId: na._id } }, { session: s });
          continue;
        }
        const p = await this.db.m.Parcel.findById(a.parcelId).session(s).lean();
        if (!p || !["SCHEDULED", "ASSIGNED"].includes(p.status)) continue;
        const cur = p.assignmentId
          ? await this.db.m.Assignment.findOne({ _id: p.assignmentId, status: "ACTIVE" }).session(s).lean()
          : null;
        if (cur && String(cur.agentId) === a.agentId) continue;
        before.push({ parcelId: String(p._id), agentId: cur ? String(cur.agentId) : undefined, status: p.status });
        if (cur)
          await this.db.m.Assignment.updateOne({ _id: cur._id }, { $set: { status: "REPLACED" } }, { session: s });
        const [na] = await this.db.m.Assignment.create(
          [
            {
              parcelId: p._id,
              agentId: a.agentId,
              branchId: b._id,
              date,
              window: p.window,
              status: "ACTIVE",
              source: opts.source ?? "AI",
              decisionId,
              assignedBy: actor.userId,
              reason: opts.reason,
              previousAssignmentId: cur?._id,
              isDemo: !!p.isDemo,
            },
          ],
          { session: s },
        );
        await this.state.transition(
          {
            parcelId: p._id,
            to: "ASSIGNED",
            actor,
            decisionId,
            reason: opts.reason?.text || opts.reason?.code,
            set: { assignmentId: na._id },
            data: { agentId: a.agentId, source: opts.source ?? "AI" },
          },
          s,
        );
      }
      const agents = new Set([...d.routes.map((r) => r.agentId), ...(opts.onlyAgents ?? [])]);
      for (const aid of agents) {
        await this.db.m.Route.deleteMany(
          { agentId: aid, date, status: { $in: ["PROVISIONAL", "ACTIVE"] } },
          { session: s },
        );
      }
      for (const r of d.routes) {
        const prev = await this.db.m.Route.findOne({ agentId: r.agentId, date })
          .sort({ version: -1 })
          .session(s)
          .lean();
        await this.db.m.Route.create(
          [
            {
              branchId: b._id,
              agentId: r.agentId,
              date,
              run: r.run,
              status: routeStatus,
              decisionId,
              stops: r.stops.map((st) => ({
                seq: st.seq,
                kind: st.kind,
                parcelIds: st.parcelIds.filter((x) => !x.startsWith(RET)).map((x) => new Types.ObjectId(x)),
                returnIds: st.parcelIds
                  .filter((x) => x.startsWith(RET))
                  .map((x) => new Types.ObjectId(x.slice(RET.length))),
                location: geo(st.lat, st.lng),
                window: st.window,
                etaStart: new Date(st.etaStart),
                etaEnd: new Date(st.etaEnd),
                serviceMinutes: st.serviceMinutes,
                // Stops kept from the previous version (already done or in progress) keep their state.
                status: st.status ?? "PENDING",
                ...(st.arrivedAt ? { arrivedAt: st.arrivedAt } : {}),
                ...(st.doneAt ? { doneAt: st.doneAt } : {}),
              })),
              geometry: r.geometry?.length ? { type: "LineString", coordinates: r.geometry } : undefined,
              distanceKm: r.distanceKm,
              durationMin: r.durationMin,
              costPaise: r.costPaise,
              baselineCostPaise: r.baselineCostPaise,
              baselineDistanceKm: r.baselineDistanceKm,
              savingPct: r.savingPct,
              lateMin: r.lateMin,
              baselineLateMin: r.baselineLateMin,
              version: (prev?.version ?? 0) + 1,
              isDemo: !!b.isDemo,
            },
          ],
          { session: s },
        );
        // Keep stop sequence on the assignments for scan feedback ("This parcel belongs to stop 7").
        for (const st of r.stops) {
          const pids = st.parcelIds.filter((x) => !x.startsWith(RET)).map((x) => new Types.ObjectId(x));
          if (pids.length)
            await this.db.m.Assignment.updateMany(
              { parcelId: { $in: pids }, status: "ACTIVE" },
              { $set: { stopSeq: st.seq } },
              { session: s },
            );
          const rids = st.parcelIds
            .filter((x) => x.startsWith(RET))
            .map((x) => new Types.ObjectId(x.slice(RET.length)));
          if (rids.length)
            await this.db.m.Assignment.updateMany(
              { returnId: { $in: rids }, status: "ACTIVE" },
              { $set: { stopSeq: st.seq } },
              { session: s },
            );
        }
      }
    });
    return { assignments: before };
  }
  /** Undo restores previous assignments (or SCHEDULED) for parcels not yet out for delivery. */
  async undoDispatch(d, by, s) {
    const before = (d.before ?? {}).assignments ?? [];
    let restored = 0;
    const touched = new Set();
    for (const x of before) {
      const p = await this.db.m.Parcel.findById(x.parcelId).session(s).lean();
      if (!p || p.status !== "ASSIGNED") continue;
      const cur = await this.db.m.Assignment.findOne({ _id: p.assignmentId, decisionId: d._id, status: "ACTIVE" })
        .session(s)
        .lean();
      if (!cur) continue;
      touched.add(String(cur.agentId));
      await this.db.m.Assignment.updateOne({ _id: cur._id }, { $set: { status: "CANCELLED" } }, { session: s });
      if (x.agentId && cur.previousAssignmentId) {
        await this.db.m.Assignment.updateOne(
          { _id: cur.previousAssignmentId },
          { $set: { status: "ACTIVE" } },
          { session: s },
        );
        await this.state.transition(
          {
            parcelId: p._id,
            to: "ASSIGNED",
            actor: by,
            reason: "AI decision undone",
            set: { assignmentId: cur.previousAssignmentId },
          },
          s,
        );
        touched.add(x.agentId);
      } else {
        await this.state.transition(
          { parcelId: p._id, to: "SCHEDULED", actor: by, reason: "AI decision undone", unset: ["assignmentId"] },
          s,
        );
      }
      restored++;
    }
    if (touched.size)
      await this.db.m.Route.deleteMany(
        { agentId: { $in: [...touched] }, date: d.date, decisionId: d._id },
        { session: s },
      );
    return { restored, note: "Routes for affected agents were cleared; recompute or run dispatch again." };
  }
  /* ------------------------------------------------------------------ manager actions */
  async checkAgent(b, date, agentId, parcels) {
    const agent = await this.db.m.Employee.findOne(idOr(agentId)).lean();
    if (!agent || agent.role !== "DELIVERY_AGENT" || agent.status !== "ACTIVE")
      throw new AppError("NOT_FOUND", "Agent not found.");
    if (String(agent.branchId) !== String(b._id))
      throw new AppError("GUARDRAIL_VIOLATION", "Agents can only take parcels of their own branch (BR-09).");
    const shift = await this.db.m.Shift.findOne({ agentId: agent._id, date, status: "ROSTERED" }).lean();
    if (!shift) throw new AppError("GUARDRAIL_VIOLATION", `${agent.name} has no shift on ${formatDay(date)} (BR-09).`);
    // Windows outside the agent's shift (plus the 60 minute buffer) cannot be given to them.
    const from = S.istToUtc(date, shift.start ?? "08:30").getTime() - 60 * 60_000;
    const to = S.istToUtc(date, shift.end ?? "18:00").getTime() + 60 * 60_000;
    for (const p of parcels) {
      if (!p.window) continue;
      const ws = S.istToUtc(date, WINDOWS[p.window].start).getTime();
      const we = S.istToUtc(date, WINDOWS[p.window].end).getTime();
      if (Math.min(we, to) - Math.max(ws, from) < 45 * 60_000)
        throw new AppError(
          "GUARDRAIL_VIOLATION",
          `${agent.name} works ${shift.start} to ${shift.end}, so ${p.code} (${WINDOWS[p.window].label}) cannot be given to them.`,
        );
    }
    const current = await this.db.m.Assignment.find({ agentId: agent._id, date, status: "ACTIVE" }).lean();
    const curParcels = await this.db.m.Parcel.find({ _id: { $in: current.map((c) => c.parcelId).filter(Boolean) } })
      .select("units class")
      .lean();
    const stops = current.length + parcels.length;
    const maxStops = shift.maxStops ?? agent.vehicle?.maxStops ?? 32;
    if (stops > maxStops)
      throw new AppError(
        "GUARDRAIL_VIOLATION",
        `${agent.name} would have ${stops} stops; the limit is ${maxStops} (BR-10).`,
      );
    const large = curParcels.filter((p) => p.class === "L").length;
    let newLarge = 0;
    for (const p of parcels) {
      if (p.class === "L") {
        if (
          !vehicleAccepts(
            { type: agent.vehicle?.type ?? "BIKE", allowsLarge: !!agent.vehicle?.allowsLarge },
            "L",
            large + newLarge - (agent.vehicle?.type === "VAN" ? 0 : 0),
          )
        ) {
          // Bikes may still take large parcels on a second run; only reject when the bike does not allow large parcels at all.
          if (!agent.vehicle?.allowsLarge && agent.vehicle?.type !== "VAN")
            throw new AppError("GUARDRAIL_VIOLATION", `${agent.name}'s vehicle cannot carry large parcels (BR-09).`);
        }
        newLarge++;
      }
    }
    return agent;
  }
  async parcelsFor(b, ids) {
    const parcels = await this.db.m.Parcel.find({
      branchId: b._id,
      $or: [
        { _id: { $in: ids.filter((x) => /^[a-f0-9]{24}$/i.test(x)) } },
        { code: { $in: ids.map((x) => x.toUpperCase()) } },
      ],
    }).lean();
    if (parcels.length !== new Set(ids).size)
      throw new AppError("NOT_FOUND", "Some parcels were not found in this branch.");
    return parcels;
  }
  /**
   * Missed parcels for the manager: those still waiting for the customer to choose a new window, and those the customer
   * has booked again, each with the agent the AI suggests (spare capacity, their zones, nearest to their other stops).
   */
  async missed(b, date) {
    const list = await this.db.m.Parcel.find({
      branchId: b._id,
      ...MISSED_WAITING,
      status: { $in: ["AWAITING_SLOT", "SCHEDULED"] },
    })
      .select(
        "code status window deliveryDate pin units class codAmountPaise customerId missed deliveryLocation attemptCount",
      )
      .sort({ "missed.at": 1 })
      .lean();
    const zones = await ensureBranchZones(this.db, b);
    const [custs, emps] = await Promise.all([
      this.db.m.Customer.find({ _id: { $in: list.map((x) => x.customerId) } })
        .select("name")
        .lean(),
      this.db.m.Employee.find({ _id: { $in: list.map((x) => x.missed?.agentId).filter(Boolean) } })
        .select("name code")
        .lean(),
    ]);
    const cn = new Map(custs.map((c) => [String(c._id), c.name]));
    const en = new Map(emps.map((e) => [String(e._id), e]));
    const boards = new Map();
    const boardFor = async (d) => {
      if (!boards.has(d)) {
        const bd = await this.board(b, d);
        const locs = await this.db.m.Parcel.find({
          _id: { $in: bd.columns.flatMap((c) => c.parcels.map((p) => p._id)) },
        })
          .select("deliveryLocation")
          .lean();
        const loc = new Map(locs.map((x) => [String(x._id), x.deliveryLocation?.coordinates]));
        boards.set(d, { bd, loc });
      }
      return boards.get(d);
    };
    const reasonText = {
      AGENT_SHIFT_ENDED: "Agent's shift ended",
      NOT_HOME: "Customer not home",
      ADDRESS_ISSUE: "Address problem",
      CUSTOMER_UNREACHABLE: "Customer not reachable",
      REFUSED: "Refused",
    };
    const out = { date, waitingForCustomer: [], ready: [] };
    // Suggestions add up: parcels already suggested to an agent count towards their load for the next suggestion.
    const pending = new Map();
    for (const p of list) {
      const prev = p.missed?.agentId ? en.get(String(p.missed.agentId)) : null;
      const row = {
        id: String(p._id),
        code: p.code,
        status: p.status,
        customer: cn.get(String(p.customerId)) ?? "Customer",
        pin: p.pin,
        zone: zoneOfPin(zones, p.pin),
        units: p.units ?? 1,
        class: p.class,
        codAmountPaise: p.codAmountPaise ?? 0,
        reason: reasonText[p.missed?.reason] ?? p.missed?.reason?.replace(/_/g, " ").toLowerCase() ?? "missed",
        missedAt: p.missed?.at,
        times: p.missed?.count ?? 1,
        previousAgent: prev ? `${prev.name} (${prev.code})` : null,
      };
      if (p.status === "AWAITING_SLOT") {
        out.waitingForCustomer.push(row);
        continue;
      }
      const { bd, loc } = await boardFor(p.deliveryDate);
      const here = p.deliveryLocation?.coordinates;
      const options = bd.columns
        .filter((c) => c.agent.available)
        .map((c) => {
          const extra = pending.get(`${p.deliveryDate}:${c.agent.id}`) ?? { units: 0, stops: 0 };
          const spare = c.capacityUnits - c.units - extra.units;
          // Same rule as assignment: the window must overlap the shift (plus 60 minutes) by at least 45 minutes.
          let cover = 1;
          if (p.window && c.agent.shift) {
            const toMin = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
            const ws = toMin(WINDOWS[p.window].start);
            const we = toMin(WINDOWS[p.window].end);
            const overlap = Math.min(we, toMin(c.agent.shift[1]) + 60) - Math.max(ws, toMin(c.agent.shift[0]) - 60);
            cover = overlap < 45 ? 0 : Math.min(1, overlap / (we - ws));
          }
          const fits = spare >= (p.units ?? 1) && c.stops + extra.stops < c.maxStops && cover > 0;
          let nearKm = null;
          if (here)
            for (const q of c.parcels) {
              const at = loc.get(String(q._id));
              if (!at) continue;
              const km = (haversineMeters({ lat: here[1], lng: here[0] }, { lat: at[1], lng: at[0] }) / 1000) * 1.35;
              if (nearKm === null || km < nearKm) nearKm = km;
            }
          const inZone = c.agent.zones.includes(row.zone);
          // Lower is better: distance to their nearest stop, a zone bonus, and a little weight for a fuller day.
          // A shift that covers only part of the window counts against the agent.
          const score =
            (nearKm ?? 8) -
            (inZone ? 3 : 0) +
            ((c.units + extra.units) / Math.max(1, c.capacityUnits)) * 4 +
            (1 - cover) * 4;
          return {
            agentId: c.agent.id,
            name: c.agent.name,
            code: c.agent.code,
            spareUnits: spare,
            inZone,
            nearKm: nearKm === null ? null : Math.round(nearKm * 10) / 10,
            fits,
            score,
          };
        })
        .sort((x, y) => Number(y.fits) - Number(x.fits) || x.score - y.score);
      const best = options.find((o) => o.fits) ?? null;
      if (best) {
        const k = `${p.deliveryDate}:${best.agentId}`;
        const cur = pending.get(k) ?? { units: 0, stops: 0 };
        pending.set(k, { units: cur.units + (p.units ?? 1), stops: cur.stops + 1 });
      }
      out.ready.push({
        ...row,
        deliveryDate: p.deliveryDate,
        window: p.window,
        windowLabel: p.window ? WINDOWS[p.window].label : null,
        suggestion: best
          ? {
              agentId: best.agentId,
              name: best.name,
              why: `${best.inZone ? "works in this zone" : "has room nearby"}, ${best.spareUnits} units free${
                best.nearKm !== null ? `, ${best.nearKm} km from their nearest stop` : ""
              }`,
            }
          : null,
        agents: options.map(({ score: _s, ...o }) => o),
      });
    }
    return out;
  }
  async assign(by, b, body) {
    const parcels = await this.parcelsFor(b, body.parcelIds);
    const date = parcels[0].deliveryDate;
    if (parcels.some((p) => p.status !== "SCHEDULED"))
      throw new AppError("CONFLICT", "Only scheduled parcels can be assigned. Use reassign for assigned ones.");
    if (parcels.some((p) => p.deliveryDate !== date))
      throw new AppError("VALIDATION_FAILED", "Assign parcels of one date at a time.");
    // Only a live AI assignment needs a reason to change (not an old, cancelled one from an earlier day).
    const hadAi = await this.db.m.Assignment.exists({
      parcelId: { $in: parcels.map((p) => p._id) },
      source: "AI",
      status: "ACTIVE",
    });
    if (hadAi && !body.reason)
      throw new AppError("VALIDATION_FAILED", "A reason is required when changing an AI assignment.", {
        fieldErrors: { reason: ["Required"] },
      });
    const agent = await this.checkAgent(b, date, body.agentId, parcels);
    await this.apply(
      b,
      date,
      {
        assignments: parcels.map((p) => ({
          parcelId: String(p._id),
          agentId: String(agent._id),
          window: p.window,
        })),
        routes: [],
        unassigned: [],
        agentSummaries: [],
      },
      "ACTIVE",
      by,
      undefined,
      { source: "MANAGER", reason: body.reason ?? { code: "OTHER", text: "Manual assignment" } },
    );
    // A missed parcel is handled once the manager has given it to an agent.
    await this.db.m.Parcel.updateMany(
      { _id: { $in: parcels.map((p) => p._id) }, "missed.reason": { $exists: true } },
      { $set: { "missed.assignedAt": new Date(), "missed.assignedBy": by.userId } },
    );
    const recomputed = await this.recomputeAgents(b, date, [String(agent._id)], by);
    const audit = await this.audit.log(by, {
      action: "assignment.create",
      object: { kind: "parcel", id: String(parcels[0]._id), code: parcels.map((p) => p.code).join(",") },
      branchId: b._id,
      after: { agent: agent.code },
      reason: body.reason?.text || body.reason?.code,
    });
    return { changed: parcels.length, routesRecomputed: recomputed, auditId: String(audit._id) };
  }
  async reassign(by, b, body) {
    const parcels = await this.parcelsFor(b, body.parcelIds);
    if (parcels.some((p) => p.status === "OUT_FOR_DELIVERY"))
      throw new AppError("CONFLICT", "Parcels out for delivery cannot be reassigned (D-24).");
    if (parcels.some((p) => !["ASSIGNED", "SCHEDULED"].includes(p.status)))
      throw new AppError("CONFLICT", "Only scheduled or assigned parcels can be reassigned.");
    const date = parcels[0].deliveryDate;
    const agent = await this.checkAgent(b, date, body.toAgentId, parcels);
    const prevAgents = (
      await this.db.m.Assignment.find({ parcelId: { $in: parcels.map((p) => p._id) }, status: "ACTIVE" }).lean()
    ).map((a) => String(a.agentId));
    await this.apply(
      b,
      date,
      {
        assignments: parcels.map((p) => ({
          parcelId: String(p._id),
          agentId: String(agent._id),
          window: p.window,
        })),
        routes: [],
        unassigned: [],
        agentSummaries: [],
      },
      "ACTIVE",
      by,
      undefined,
      { source: "MANAGER", reason: body.reason },
    );
    const agentsTouched = [...new Set([...prevAgents, String(agent._id)])];
    const codes = await this.recomputeAgents(b, date, agentsTouched, by);
    const audit = await this.audit.log(by, {
      action: "assignment.reassign",
      object: { kind: "parcel", id: String(parcels[0]._id), code: parcels.map((p) => p.code).join(",") },
      branchId: b._id,
      before: { agents: prevAgents },
      after: { agent: agent.code },
      reason: `${body.reason.code}: ${body.reason.text}`,
    });
    for (const aid of agentsTouched)
      this.rt.emit(`agent:${aid}`, "assignment.changed", { type: "assignment", id: aid, patch: { date } });
    return { changed: parcels.length, routesRecomputed: codes, auditId: String(audit._id) };
  }
  async unassign(by, b, body) {
    const parcels = await this.parcelsFor(b, body.parcelIds);
    if (parcels.some((p) => p.status !== "ASSIGNED"))
      throw new AppError("CONFLICT", "Only assigned parcels can be unassigned.");
    const agents = new Set();
    await this.db.tx(async (s) => {
      for (const p of parcels) {
        const a = await this.db.m.Assignment.findOneAndUpdate(
          { _id: p.assignmentId, status: "ACTIVE" },
          { $set: { status: "CANCELLED" } },
          { session: s },
        );
        if (a) agents.add(String(a.agentId));
        await this.state.transition(
          {
            parcelId: p._id,
            to: "SCHEDULED",
            actor: by,
            reason: `${body.reason.code}: ${body.reason.text}`,
            unset: ["assignmentId"],
          },
          s,
        );
      }
    });
    const codes = await this.recomputeAgents(b, parcels[0].deliveryDate, [...agents], by);
    return { changed: parcels.length, routesRecomputed: codes };
  }
  /** AI-09 recompute for the given agents (fixed assignments). Falls back to nearest neighbour. */
  /**
   * Orders the remaining stops of these agents again. Stops already done or in progress stay exactly as they are at
   * the start of the route; parcels already out for delivery are included. If the new plan would leave out any parcel
   * the agent still has, the current route is kept unchanged.
   */
  async recomputeAgents(b, date, agentIds, by) {
    if (!agentIds.length) return [];
    const existing = await this.db.m.Route.find({ agentId: { $in: agentIds }, date })
      .sort({ run: 1 })
      .lean();
    const kept = new Map();
    const locked = new Set();
    for (const rt of existing)
      for (const st of rt.stops ?? []) {
        if (st.status === "PENDING") continue;
        const aid = String(rt.agentId);
        kept.set(aid, [...(kept.get(aid) ?? []), st]);
        for (const x of [...(st.parcelIds ?? []), ...(st.returnIds ?? [])]) locked.add(String(x));
      }
    const { req } = await this.request(b, date, "RECOMPUTE", {
      includeAssigned: true,
      statuses: ["SCHEDULED", "ASSIGNED", "OUT_FOR_DELIVERY"],
    });
    req.fixed = req.fixed.filter((f) => agentIds.includes(f.agentId) && !locked.has(f.parcelId.replace(RET, "")));
    const routable = new Set(req.parcels.map((p) => p.id));
    const keep = new Set(req.fixed.map((f) => f.parcelId).filter((id) => routable.has(id)));
    req.fixed = req.fixed.filter((f) => keep.has(f.parcelId));
    req.parcels = req.parcels.filter((p) => keep.has(p.id));
    req.agents = req.agents.filter((a) => agentIds.includes(a.id));
    if (!req.agents.length) return [];
    // During the day the re-ordered route starts from now, not from the start of the shift.
    if (date === S.istDate()) {
      const now = S.istTime(new Date());
      req.agents = req.agents.map((a) => ({ ...a, startAfter: now }));
    }
    let env;
    try {
      env = await this.sie.call("/routes/recompute", req);
    } catch {
      env = {
        decision: this.nodeFallback(req),
        modelVersions: { "AI-09": "fallback" },
        fallbackUsed: true,
        explanation: "Recomputed with nearest neighbour ordering.",
        latencyMs: 0,
      };
    }
    const routed = new Set(env.decision.routes.flatMap((r) => r.stops.flatMap((st) => st.parcelIds)));
    if ([...keep].some((id) => !routed.has(id))) {
      logger.warn(
        { agents: agentIds, missing: [...keep].filter((id) => !routed.has(id)), unassigned: env.decision.unassigned },
        "recompute left parcels out; route kept",
      );
      return [];
    }
    // Put the kept stops first, then the newly ordered ones, numbered on from there.
    const routes = [];
    for (const aid of agentIds) {
      const before = (kept.get(aid) ?? []).map((st) => ({
        seq: 0,
        kind: st.kind,
        parcelIds: [...(st.parcelIds ?? []).map(String), ...(st.returnIds ?? []).map((x) => RET + String(x))],
        lat: st.location.coordinates[1],
        lng: st.location.coordinates[0],
        window: st.window,
        etaStart: st.etaStart,
        etaEnd: st.etaEnd,
        serviceMinutes: st.serviceMinutes,
        status: st.status,
        arrivedAt: st.arrivedAt,
        doneAt: st.doneAt,
      }));
      const mine = env.decision.routes.filter((r) => r.agentId === aid).sort((x, y) => x.run - y.run);
      if (!mine.length && !before.length) continue;
      const first = mine[0] ?? { agentId: aid, run: 1, stops: [], distanceKm: 0, durationMin: 0 };
      let seq = 0;
      const renumber = (st) => ({ ...st, seq: ++seq });
      routes.push({ ...first, stops: [...before, ...first.stops].map(renumber) });
      for (const later of mine.slice(1)) routes.push({ ...later, stops: later.stops.map(renumber) });
    }
    const status = existing.some((r) => r.status === "ACTIVE") ? "ACTIVE" : existing.length ? "PROVISIONAL" : "ACTIVE";
    await this.apply(b, date, { ...env.decision, routes, assignments: [] }, status, by, undefined, {
      onlyAgents: agentIds,
    });
    const codes = await this.db.m.Employee.find({ _id: { $in: agentIds } })
      .select("code")
      .lean();
    for (const a of agentIds) this.rt.emit(`agent:${a}`, "route.updated", { type: "route", id: a, patch: { date } });
    return codes.map((c) => c.code);
  }
  /** Workload balancer preview (shows diff before apply). */
  async rebalancePreview(by, b, date) {
    const { req, agents } = await this.request(b, date, "REBALANCE", { includeAssigned: true });
    const out = await this.db.m.Parcel.find({ branchId: b._id, deliveryDate: date, status: "OUT_FOR_DELIVERY" })
      .select("_id")
      .lean();
    const outIds = new Set(out.map((o) => String(o._id)));
    req.fixed = req.fixed.map((f) => ({ ...f, locked: outIds.has(f.parcelId) ? "true" : "false" }));
    let env;
    try {
      env = await this.sie.call("/dispatch/rebalance", req);
    } catch {
      throw new AppError("DEPENDENCY_UNAVAILABLE", "The workload balancer needs the AI engine. Try again shortly.");
    }
    const moves = (env.decision.moves ?? []).filter((m) => !outIds.has(m.parcelId));
    env.decision.moves = moves;
    const errors = await this.validate(
      b,
      date,
      {
        ...env.decision,
        assignments: env.decision.assignments.filter((a) => moves.some((m) => m.parcelId === a.parcelId)),
      },
      agents,
    );
    const d = await this.decisions.record({
      capability: "AI-08",
      branchId: b._id,
      date,
      trigger: "USER",
      title: `Workload rebalance preview for ${formatDay(date)}`,
      request: req,
      envelope: env,
      applied: false,
      guardrailErrors: errors,
      isDemo: !!b.isDemo,
    });
    const names = new Map(agents.map((a) => [a.id, a.name]));
    const codes = new Map(
      (
        await this.db.m.Parcel.find({ _id: { $in: moves.map((m) => m.parcelId).filter((x) => !x.startsWith(RET)) } })
          .select("code")
          .lean()
      ).map((p) => [String(p._id), p.code]),
    );
    return {
      decisionId: String(d._id),
      code: d.code,
      explanation: env.explanation,
      valid: !errors.length,
      errors,
      moves: moves.map((m) => ({
        ...m,
        parcelCode: codes.get(m.parcelId),
        from: names.get(m.fromAgentId ?? ""),
        to: names.get(m.toAgentId),
      })),
    };
  }
  async rebalanceApply(by, b, decisionId) {
    const d = await this.db.m.AiDecision.findById(decisionId);
    if (!d || String(d.branchId) !== String(b._id)) throw new AppError("NOT_FOUND", "Preview not found.");
    if (d.applied) throw new AppError("CONFLICT", "This preview was already applied.");
    if (d.guardrailErrors?.length)
      throw new AppError("GUARDRAIL_VIOLATION", "This preview breaks a guardrail and cannot be applied.");
    const moves = (d.response ?? {}).moves ?? [];
    const date = d.date;
    const before = await this.apply(
      b,
      date,
      {
        assignments: moves.map((m) => ({ parcelId: m.parcelId, agentId: m.toAgentId })),
        routes: [],
        unassigned: [],
        agentSummaries: [],
      },
      "ACTIVE",
      by,
      d._id,
      { source: "AI", reason: { code: "WORKLOAD", text: "AI workload balancer" } },
    );
    const agents = [...new Set(moves.flatMap((m) => [m.fromAgentId, m.toAgentId]).filter(Boolean))];
    await this.recomputeAgents(b, date, agents, by);
    await this.db.m.AiDecision.updateOne(
      { _id: d._id },
      {
        $set: {
          applied: true,
          appliedAt: new Date(),
          undoUntil: new Date(Date.now() + 10 * 60_000),
          before,
          affected: moves.map((m) => ({ kind: "parcel", id: m.parcelId })),
        },
      },
    );
    await this.audit.log(by, {
      action: "dispatch.rebalance.apply",
      object: { kind: "ai_decision", id: String(d._id), code: d.code },
      branchId: b._id,
      after: { moves: moves.length },
    });
    return { applied: moves.length };
  }
  /** Manager reorder keeps the given order and recomputes ETAs with the travel fallback. */
  async reorder(by, routeId, stopSeqs, reason) {
    const route = await this.db.m.Route.findById(routeId);
    if (!route) throw new AppError("NOT_FOUND", "Route not found.");
    const stops = route.stops;
    if (stopSeqs.length !== stops.length || new Set(stopSeqs).size !== stops.length)
      throw new AppError("VALIDATION_FAILED", "Give every stop exactly once.");
    if (stops.some((s) => s.status !== "PENDING" && stopSeqs.indexOf(s.seq) !== stops.indexOf(s)))
      throw new AppError("CONFLICT", "Visited stops cannot be moved.");
    const ordered = stopSeqs.map((q) => stops.find((s) => s.seq === q));
    const b = await this.db.m.Branch.findById(route.branchId).lean();
    const wh = await this.db.m.Warehouse.findOne({ branchId: route.branchId }).lean();
    let pos = this.snapshot.depot(b, wh);
    const emp = await this.db.m.Employee.findById(route.agentId).lean();
    let clock = new Date(ordered[0]?.etaStart ?? Date.now()).getTime();
    const out = ordered.map((s, i) => {
      const loc = { lat: s.location.coordinates[1], lng: s.location.coordinates[0] };
      if (i > 0) clock += fallbackTravelMinutes(pos, loc, emp?.vehicle?.type ?? "BIKE") * 60_000;
      const ws = istToUtc(route.date, WINDOWS[s.window ?? "W1"].start).getTime();
      clock = Math.max(clock, ws);
      const start = new Date(clock);
      clock += (s.serviceMinutes ?? 6) * 60_000;
      pos = loc;
      return {
        ...s.toObject(),
        parcelIds: s.parcelIds,
        seq: i + 1,
        etaStart: start,
        etaEnd: new Date(clock + 5 * 60_000),
      };
    });
    await this.db.m.Route.updateOne({ _id: route._id }, { $set: { stops: out }, $inc: { version: 1 } });
    for (const s of out)
      await this.db.m.Assignment.updateMany(
        { parcelId: { $in: s.parcelIds ?? [] }, status: "ACTIVE" },
        { $set: { stopSeq: s.seq } },
      );
    await this.audit.log(by, {
      action: "route.reorder",
      object: { kind: "route", id: String(route._id) },
      branchId: route.branchId,
      before: { order: stops.map((s) => s.seq) },
      after: { order: stopSeqs },
      reason,
    });
    this.rt.emit(`agent:${route.agentId}`, "route.updated", { type: "route", id: String(route._id), patch: {} });
    return this.db.m.Route.findById(route._id).lean();
  }
  /** Dispatch board (03 §3): columns per agent and an unassigned column. */
  async board(b, date) {
    // Independent reads in parallel; routes only need the ETA fields.
    const [agents, allAgents, parcels, asg, routes] = await Promise.all([
      this.snapshot.agents(b._id, date),
      this.db.m.Employee.find({ branchId: b._id, role: "DELIVERY_AGENT", status: "ACTIVE" })
        .select("code name vehicle")
        .lean(),
      this.db.m.Parcel.find({
        branchId: b._id,
        deliveryDate: date,
        status: { $in: ["SCHEDULED", "ASSIGNED", "OUT_FOR_DELIVERY", "DELIVERED", "ATTEMPT_FAILED"] },
      })
        .select("code status window units class pin assignmentId codAmountPaise fragile missed")
        .lean(),
      this.db.m.Assignment.find({ branchId: b._id, date, status: "ACTIVE" })
        .select("agentId source assignedBy stopSeq decisionId")
        .lean(),
      this.db.m.Route.find({ branchId: b._id, date }).select("agentId stops.etaEnd stops.status").lean(),
    ]);
    const am = new Map(asg.map((a) => [String(a._id), a]));
    // Zones: each parcel's zone and each agent's zones for the day (from the plan's territories).
    const zones = await ensureBranchZones(this.db, b);
    const zoneOf = (pin) => zoneOfPin(zones, pin);
    const plan = await this.db.m.SlotPlan.findOne({
      branchId: b._id,
      date,
      status: { $in: ["OPEN", "CLOSED", "HELD", "PROPOSED"] },
    })
      .sort({ createdAt: -1 })
      .select("territories")
      .lean();
    const terr = new Map((plan?.territories ?? []).map((t) => [String(t.agentId), t.zones]));
    for (const p of parcels) p.zone = zoneOf(p.pin);
    // Without saved zones, an agent's zones are the ones that hold at least a fifth of their parcels.
    const mainZones = (list) => {
      const n = {};
      for (const p of list) n[p.zone] = (n[p.zone] ?? 0) + 1;
      return Object.entries(n)
        .filter(([, c]) => c >= list.length / 5)
        .sort((a, b) => b[1] - a[1])
        .map(([z]) => z);
    };
    const users = new Map(
      (
        await this.db.m.User.find({ _id: { $in: asg.map((a) => a.assignedBy).filter(Boolean) } })
          .select("name")
          .lean()
      ).map((u) => [String(u._id), u.name]),
    );
    const columns = allAgents.map((e) => {
      const av = agents.find((a) => a.id === String(e._id));
      const mine = parcels.filter(
        (p) => p.assignmentId && String(am.get(String(p.assignmentId))?.agentId) === String(e._id),
      );
      const units = mine.reduce((s, p) => s + (p.units ?? 1), 0);
      const r = routes.filter((x) => String(x.agentId) === String(e._id));
      // Only stops still to do count towards the finish time (done or skipped stops do not make an agent late).
      const lastEta = r
        .flatMap((x) => x.stops)
        .filter((s) => ["PENDING", "ARRIVED"].includes(s.status ?? "PENDING"))
        .reduce((m, s) => Math.max(m, s.etaEnd?.getTime() ?? 0), 0);
      const shiftEnd = av ? istToUtc(date, av.shift[1]).getTime() : 0;
      return {
        agent: {
          id: String(e._id),
          code: e.code,
          name: e.name,
          vehicle: e.vehicle,
          available: !!av,
          shift: av?.shift ?? null,
          checkedIn: av?.checkedIn ?? false,
          zones: terr.get(String(e._id)) ?? mainZones(mine),
        },
        capacityUnits: av?.capacityUnits ?? e.vehicle?.capacityUnits ?? 40,
        maxStops: av?.maxStops ?? e.vehicle?.maxStops ?? 32,
        capacitySetByManager: av
          ? av.capacityUnits !== (e.vehicle?.capacityUnits ?? 40) || av.maxStops !== (e.vehicle?.maxStops ?? 32)
          : false,
        vehicleCapacityUnits: e.vehicle?.capacityUnits ?? 40,
        vehicleMaxStops: e.vehicle?.maxStops ?? 32,
        units,
        stops: new Set(mine.map((p) => String(p._id))).size,
        estimatedFinish: lastEta ? new Date(lastEta) : null,
        workloadWarning: !!(lastEta && shiftEnd && lastEta > shiftEnd),
        parcels: mine.map((p) => {
          const a = am.get(String(p.assignmentId));
          return {
            ...p,
            id: String(p._id),
            source: a.source,
            assignedBy: a.assignedBy ? users.get(String(a.assignedBy)) : "AI",
            stopSeq: a.stopSeq,
            decisionId: a.decisionId ? String(a.decisionId) : null,
          };
        }),
      };
    });
    return {
      date,
      zones: zones.map((z) => ({ code: z.code, name: z.name, color: z.color })),
      columns,
      // Missed parcels are listed separately (Missed parcels) and are not part of the bulk or AI actions.
      unassigned: parcels
        .filter((p) => p.status === "SCHEDULED" && !(p.missed?.reason && !p.missed.assignedAt))
        .map(({ missed: _m, ...p }) => ({ ...p, id: String(p._id) })),
      missedWaiting: parcels.filter((p) => p.status === "SCHEDULED" && p.missed?.reason && !p.missed.assignedAt).length,
    };
  }
}
