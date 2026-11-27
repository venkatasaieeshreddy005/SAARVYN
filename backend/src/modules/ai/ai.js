import * as S from "@saarvyn/shared";
import {
  AI_CAPABILITIES,
  AI_CAPABILITY_IDS,
  TRAINABLE_CAPABILITIES,
  addDays,
  istDate,
  istMinutes,
  istToUtc,
} from "@saarvyn/shared";
import { join } from "node:path";
import { config, repoRoot } from "../../config.js";
import { fallbackDemand } from "./fallbacks.js";
import { AuditService, DB, ScopeService, SettingsService } from "../../common/core.js";

import { AppError } from "../../common/errors.js";
import { SYSTEM } from "../../common/principal.js";
import { idOr, paginate } from "../../common/util.js";

import { DispatchService } from "../dispatch/dispatch.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { IncidentsCore } from "../parcels/parcels.js";
import { RealtimeService } from "../realtime/realtime.js";

import { SnapshotService } from "../scheduling/snapshot.service.js";
import { DecisionsService } from "./decisions.service.js";
import { SieClient } from "./sie.client.js";
export class AiOpsService {
  static {
    this.inject = [
      DB,
      SieClient,
      DecisionsService,
      SnapshotService,
      DispatchService,
      NotificationsService,
      IncidentsCore,
      RealtimeService,
    ];
  }
  constructor(db, sie, decisions, snapshot, dispatch, notify, incidents, rt) {
    this.db = db;
    this.sie = sie;
    this.decisions = decisions;
    this.snapshot = snapshot;
    this.dispatch = dispatch;
    this.notify = notify;
    this.incidents = incidents;
    this.rt = rt;
  }
  /** ai.trainingExport + ai.retrain: SIE reads the parquet history written by datagen and the training export. */
  dataUri() {
    return config().DATA_DIR ?? join(repoRoot, "data", "seed");
  }
  async retrain(capabilities, trigger) {
    const [job] = await this.db.m.AiJob.create([
      { name: "ai.retrain", scheduledFor: new Date(), startedAt: new Date(), status: "RUNNING" },
    ]);
    try {
      const r = await this.sie.call("/train", {
        capabilities,
        dataUri: this.dataUri(),
        fast: trigger === "USER",
      });
      const results = r.results;
      for (const x of results) {
        if (x.error) continue;
        await this.db.m.AiModel.updateOne(
          { capability: x.capability, version: x.version },
          {
            $set: {
              algorithm: x.algorithm,
              status: x.promoted ? "CHAMPION" : "RETIRED",
              trainedAt: new Date(),
              dataWindow: x.data_window,
              metrics: x.metrics,
              comparison: x.comparison,
              featureList: x.features,
              notes: x.reason,
              hubPath: `${x.capability}/${x.version}`,
            },
          },
          { upsert: true },
        );
        if (x.promoted)
          await this.db.m.AiModel.updateMany(
            { capability: x.capability, version: { $ne: x.version }, status: "CHAMPION" },
            { $set: { status: "RETIRED" } },
          );
      }
      await this.db.m.AiJob.updateOne({ _id: job._id }, { $set: { status: "OK", finishedAt: new Date() } });
      return { results };
    } catch (e) {
      await this.db.m.AiJob.updateOne(
        { _id: job._id },
        { $set: { status: "FAILED", finishedAt: new Date(), error: e.message } },
      );
      throw e;
    }
  }
  /** Mirrors SIE's model registry into ai_models so the command centre lists versions even after restarts. */
  async syncModels() {
    try {
      const m = await this.sie.get("/models");
      for (const [cap, list] of Object.entries(m.models)) {
        for (const v of list)
          await this.db.m.AiModel.updateOne(
            { capability: cap, version: v.version },
            {
              $set: {
                algorithm: v.algorithm,
                status: v.status,
                trainedAt: v.trainedAt ? new Date(v.trainedAt) : undefined,
                dataWindow: v.dataWindow,
                metrics: v.metrics,
                comparison: v.comparison,
                featureList: v.features,
                notes: v.notes,
                sha256: v.sha256,
                hubPath: `${cap}/${v.version}`,
              },
            },
            { upsert: true },
          );
      }
      return true;
    } catch {
      return false;
    }
  }
  /** ai.riskCheck (every 15 min, AI-19 + AI-04 + AI-22): at risk list; ≥ 0.8 auto swap between agents (AUTO mode). */
  async riskCheck(b) {
    const date = istDate();
    const routes = await this.db.m.Route.find({ branchId: b._id, date }).lean();
    const pending = routes.flatMap((r) => r.stops.filter((s) => s.status === "PENDING").map((s, i) => ({ r, s, i })));
    if (!pending.length) return { atRisk: 0 };
    const pids = pending.flatMap((x) => x.s.parcelIds ?? []);
    const parcels = new Map(
      (
        await this.db.m.Parcel.find({ _id: { $in: pids } })
          .select("code status window attemptCount codAmountPaise customerId class units")
          .lean()
      ).map((p) => [String(p._id), p]),
    );
    const positions = new Map();
    for (const r of routes) {
      const l = await this.db.m.AgentLocation.findOne({ agentId: r.agentId }).sort({ at: -1 }).lean();
      if (l?.location)
        positions.set(String(r.agentId), { lat: l.location.coordinates[1], lng: l.location.coordinates[0] });
    }
    const stops = pending
      .map(({ r, s, i }) => {
        const p = parcels.get(String(s.parcelIds?.[0]));
        if (!p || !s.window) return null;
        return {
          id: String(p._id),
          agentId: String(r.agentId),
          window: s.window,
          etaMin: istMinutes(s.etaStart ?? new Date()),
          lat: s.location.coordinates[1],
          lng: s.location.coordinates[0],
          units: p.units ?? 1,
          stopsBefore: i,
          attempts: p.attemptCount ?? 0,
          codAmount: p.codAmountPaise ?? 0,
          parcelIds: (s.parcelIds ?? []).map(String),
          ...(positions.get(String(r.agentId)) ? { agentPosition: positions.get(String(r.agentId)) } : {}),
        };
      })
      .filter(Boolean);
    const agents = routes.map((r) => {
      const left = r.stops.filter((s) => s.status === "PENDING");
      const lastEta = left.reduce((m, s) => Math.max(m, s.etaEnd?.getTime() ?? 0), 0);
      return {
        id: String(r.agentId),
        position: positions.get(String(r.agentId)),
        slackMin: Math.max(0, (istToUtc(date, "21:00").getTime() - lastEta) / 60000),
        unitsFree: 10,
      };
    });
    const env = await this.sie.call("/risk/check", { date, nowMin: istMinutes(), stops, agents }).catch(() => {
      // Fallback (AI-19 rule): ETA later than the window end, or within 15 minutes of it, is at risk. No automatic swaps.
      const hm = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
      const atRisk = stops
        .map((x) => ({ x, slack: hm(S.WINDOWS[x.window].end) - x.etaMin }))
        .filter((r) => r.slack < 15)
        .map((r) => ({
          id: r.x.id,
          agentId: r.x.agentId,
          window: r.x.window,
          riskProb: r.slack < 0 ? 0.9 : 0.65,
          action: r.slack < 0 ? "CALL_CUSTOMER" : "RESEQUENCE",
          recommendation: {
            text: r.slack < 0 ? "Call the customer and offer the next window." : "Move this stop earlier in the route.",
          },
        }));
      return {
        decision: { atRisk, swaps: [] },
        explanation: `AI engine unavailable: ${atRisk.length} stops flagged by comparing ETA with the window end.`,
        fallbackUsed: true,
        modelVersions: {},
        latencyMs: 0,
      };
    });
    const auto = (b.slotSettings?.autonomyMode ?? "AUTO") === "AUTO";
    // Guardrail 4: parcels out for delivery are never moved automatically; only stops still at the warehouse are swapped.
    const swaps = env.decision.swaps.filter((sw) => sw.parcelIds.every((id) => parcels.get(id)?.status === "ASSIGNED"));
    const decision = await this.decisions.record({
      capability: "AI-19",
      branchId: b._id,
      date,
      trigger: "SCHEDULE",
      title: `SLA risk check ${S.istTime()}`,
      request: { stops: stops.length },
      envelope: env,
      applied: auto && swaps.length > 0,
      undoUntil: auto && swaps.length ? new Date(Date.now() + 10 * 60_000) : null,
      isDemo: !!b.isDemo,
    });
    for (const r of env.decision.atRisk) {
      await this.db.m.Parcel.updateOne({ _id: r.id }, { $set: { riskScore: r.riskProb } });
      await this.decisions.logPredictions([
        {
          capability: "AI-19",
          subject: { kind: "parcel", id: r.id },
          target: "late",
          predicted: r.riskProb,
          modelVersion: env.modelVersions["AI-04"],
          branchId: b._id,
        },
      ]);
    }
    if (auto && swaps.length) {
      const before = await this.dispatch.apply(
        b,
        date,
        {
          assignments: swaps.flatMap((sw) => sw.parcelIds.map((pid) => ({ parcelId: pid, agentId: sw.toAgentId }))),
          routes: [],
          unassigned: [],
          agentSummaries: [],
        },
        "ACTIVE",
        SYSTEM,
        decision._id,
        { source: "AI", reason: { code: "WORKLOAD", text: "SLA risk swap" } },
      );
      await this.decisions.patch(decision._id, {
        before,
        affected: swaps.flatMap((sw) => sw.parcelIds.map((id) => ({ kind: "parcel", id }))),
      });
      await this.dispatch.recomputeAgents(
        b,
        date,
        [...new Set(swaps.flatMap((s) => [s.fromAgentId, s.toAgentId]))],
        SYSTEM,
      );
    }
    const high = env.decision.atRisk.filter((r) => r.riskProb >= 0.8 && !swaps.some((s) => s.parcelIds.includes(r.id)));
    if (high.length)
      await this.notify.notifyBranch(b._id, {
        kind: "AI",
        title: `${high.length} stops likely to miss their window`,
        body: high[0].recommendation?.text,
        link: "/branch",
        severity: "HIGH",
      });
    this.rt.emit(`branch:${b._id}`, "ai.decision", {
      type: "risk",
      id: String(decision._id),
      patch: { atRisk: env.decision.atRisk.length },
    });
    return { atRisk: env.decision.atRisk.length, swaps: swaps.length };
  }
  /** ai.partnerMonitor (AI-24) every 10 min: opens PARTNER_INTEGRATION incidents. */
  async partnerMonitor() {
    const partners = await this.db.m.Partner.find({}).lean();
    const payload = [];
    for (const p of partners) {
      const win = async (from, to) => {
        const rows = await this.db.m.WebhookDelivery.find({ partnerId: p._id, updatedAt: { $gte: from, $lt: to } })
          .select("status responseMs")
          .lean();
        const att = rows.filter((r) => r.status !== "PENDING");
        const ms = att.map((r) => r.responseMs ?? 0).sort((a, b) => a - b);
        return {
          successRate: att.length ? att.filter((r) => r.status === "DELIVERED").length / att.length : 1,
          p95Ms: ms.length ? ms[Math.floor(ms.length * 0.95)] : 0,
          manifestErrorRate: 0,
        };
      };
      const now = new Date();
      const current = { ...(await win(new Date(now.getTime() - 3600_000), now)), consecutiveFailures: 0 };
      const last = await this.db.m.WebhookDelivery.find({ partnerId: p._id, status: { $ne: "PENDING" } })
        .sort({ updatedAt: -1 })
        .limit(10)
        .select("status")
        .lean();
      for (const l of last) {
        if (l.status === "DELIVERED") break;
        current.consecutiveFailures++;
      }
      const baseline = [];
      for (let d = 1; d <= 7; d++)
        baseline.push(
          await win(new Date(now.getTime() - (d + 1) * 86400_000), new Date(now.getTime() - d * 86400_000)),
        );
      payload.push({ partnerId: String(p._id), code: p.code, current, baseline });
    }
    const env = await this.sie.call("/partners/monitor", { partners: payload }).catch(() => ({
      // Fallback rule: webhook success under 90% or 5 failures in a row.
      decision: {
        partners: payload.map((x) => ({
          partnerId: x.partnerId,
          code: x.code,
          status: x.current.successRate < 0.9 || x.current.consecutiveFailures >= 5 ? "DEGRADED" : "OK",
          text: `${x.code}: webhook success ${Math.round(x.current.successRate * 100)}%, ${x.current.consecutiveFailures} failures in a row`,
        })),
      },
      explanation: "AI engine unavailable: rule based partner check.",
      fallbackUsed: true,
      modelVersions: {},
      latencyMs: 0,
    }));
    for (const r of env.decision.partners.filter((x) => x.status !== "OK")) {
      const open = await this.db.m.Incident.exists({
        partnerId: r.partnerId,
        type: "PARTNER_INTEGRATION",
        status: { $ne: "RESOLVED" },
      });
      if (!open)
        await this.incidents.open({
          type: "PARTNER_INTEGRATION",
          severity: "HIGH",
          partnerId: r.partnerId,
          note: r.text,
          by: SYSTEM,
        });
    }
    return env.decision;
  }
  /** AI-18 nightly: agent day vectors → ANOMALY incidents with evidence. */
  async anomalies(date) {
    const agents = await this.db.m.Employee.find({ role: "DELIVERY_AGENT", status: "ACTIVE" }).lean();
    const start = istToUtc(date, "00:00");
    const end = istToUtc(addDays(date, 1), "00:00");
    const rows = [];
    for (const a of agents) {
      const att = await this.db.m.DeliveryAttempt.find({
        agentId: a._id,
        finishedAt: { $gte: start, $lt: end },
      }).lean();
      if (!att.length) continue;
      const manual = await this.db.m.AuditLog.countDocuments({
        "actor.userId": a.userId,
        action: "scan.manual",
        at: { $gte: start, $lt: end },
      });
      const dep = await this.db.m.CodDeposit.findOne({ agentId: a._id, date }).lean();
      rows.push({
        agentId: String(a._id),
        branchId: String(a.branchId),
        date,
        success_rate: att.filter((x) => x.outcome === "DELIVERED").length / att.length,
        gps_far_m: att.reduce((t, x) => t + (x.distanceMeters ?? 0), 0) / att.length,
        manual_entries: manual,
        min_per_stop: att.reduce((t, x) => t + (x.serviceMinutes ?? 6), 0) / att.length + 8,
        cod_variance: dep ? Math.abs((dep.countedCashPaise ?? 0) - (dep.expectedCashPaise ?? 0)) / 100 : 0,
        otp_locks: await this.db.m.Incident.countDocuments({
          agentId: a._id,
          type: "OTP_LOCKED",
          createdAt: { $gte: start, $lt: end },
        }),
      });
    }
    if (!rows.length) return { flagged: 0 };
    const env = await this.sie.call("/anomalies", { agentDays: rows }).catch(() => ({
      // Fallback rules (AI-18): many typed codes, far from the address, or cash short.
      decision: {
        anomalies: rows
          .map((r) => ({
            r,
            evidence: [
              r.manual_entries >= 5 ? `${r.manual_entries} typed codes` : "",
              r.gps_far_m > 300 ? `${Math.round(r.gps_far_m)} m from addresses on average` : "",
              r.cod_variance >= 200 ? `cash short by ₹${r.cod_variance}` : "",
            ].filter(Boolean),
          }))
          .filter((x) => x.evidence.length)
          .map((x) => ({
            agentId: x.r.agentId,
            evidence: x.evidence,
            severity: x.evidence.length > 1 ? "HIGH" : "MEDIUM",
          })),
      },
      explanation: "AI engine unavailable: rule based anomaly checks.",
      fallbackUsed: true,
      modelVersions: {},
      latencyMs: 0,
    }));
    for (const x of env.decision.anomalies) {
      const r = rows.find((y) => y.agentId === x.agentId);
      await this.incidents.open({
        type: "ANOMALY",
        severity: x.severity,
        branchId: r?.branchId,
        agentId: x.agentId,
        note: x.evidence.join("; "),
        by: SYSTEM,
        evidence: { ...r, modelVersions: env.modelVersions },
      });
    }
    return { flagged: env.decision.anomalies.length };
  }
  /** AI-20 digital twin / what if: snapshot of a branch day plus scenario parameters. */
  async whatIf(by, b, branch) {
    let params;
    if (b.newCity) {
      const planned = await this.db.m.Branch.findOne(idOr(b.newCity.plannedBranchId)).lean();
      if (!planned?.location) throw new AppError("NOT_FOUND", "Planned city not found.");
      const c = { lat: planned.location.coordinates[1], lng: planned.location.coordinates[0] };
      const pins = Array.from({ length: 8 }, (_, i) => ({
        pin: `NEW${i}`,
        lat: c.lat + Math.sin(i) * 0.04,
        lng: c.lng + Math.cos(i) * 0.04,
        share: 1,
      }));
      params = {
        depot: [c.lat, c.lng],
        pins,
        demand: b.newCity.expectedVolume,
        agents: Array.from({ length: b.newCity.agents }, (_, i) => ({
          id: `NEW-A${i + 1}`,
          shift: i % 2 ? ["11:30", "21:00"] : ["08:30", "18:00"],
          vehicle: "BIKE",
          noShowProb: 0.05,
        })),
      };
    } else {
      if (!branch) throw new AppError("VALIDATION_FAILED", "Choose a branch or a planned city.");
      const snap = await this.snapshot.slotPlanSnapshot(branch, b.date);
      let agents = snap.request.agents;
      if (!agents.length)
        agents = (await this.snapshot.agents(branch._id, addDays(b.date, -7))).map(
          ({ recentAbsences, tenureDays, ...a }) => (void recentAbsences, void tenureDays, a),
        );
      const hist = snap.request.history.filter((h) => S.weekday(h.date) === S.weekday(b.date));
      const byDate = new Map();
      for (const h of hist) byDate.set(h.date, (byDate.get(h.date) ?? 0) + h.parcels);
      const avg = byDate.size
        ? [...byDate.values()].reduce((x, y) => x + y, 0) / byDate.size
        : snap.request.parcels.length;
      const share = new Map();
      for (const h of snap.request.history) share.set(h.pin, (share.get(h.pin) ?? 0) + h.parcels);
      params = {
        depot: [snap.request.depot.lat, snap.request.depot.lng],
        pins: snap.request.pins.map((p) => ({ ...p, share: share.get(p.pin) ?? 1 })),
        demand: Math.max(avg, snap.request.parcels.length),
        agents,
      };
    }
    const env = await this.sie
      .call("/whatif", {
        ...params,
        demandChangePct: b.demandChangePct,
        agentsAbsent: b.agentsAbsent,
        extraAgents: b.extraAgents,
        trafficSlowdownPct: b.trafficSlowdownPct,
        runs: b.runs,
        failProb: 0.065,
      })
      .catch(() => {
        // Fallback estimate: stops per agent hour against demand, no simulation.
        const stopsDemand = Number(params.demand) * (1 + b.demandChangePct / 100);
        const agentsN = Math.max(0, params.agents.length - b.agentsAbsent + b.extraAgents);
        const perAgent = (570 * 0.82) / ((6.5 + 9) * (1 + b.trafficSlowdownPct / 100));
        const capacity = Math.round(agentsN * perAgent);
        const served = Math.min(capacity, stopsDemand);
        const onTime = stopsDemand ? Math.max(0, Math.min(1, served / stopsDemand)) * 0.95 : 1;
        const stat = (v) => ({ mean: Math.round(v * 1000) / 1000, p90: Math.round(v * 1000) / 1000 });
        return {
          decision: {
            runs: 0,
            capacityStops: capacity,
            expectedOnTimeRate: stat(onTime),
            lateStops: stat(Math.max(0, stopsDemand - served)),
            failedAttempts: stat(served * 0.065),
            overtimeMinutes: stat(0),
            costPaise: stat(agentsN * (71154 + 1200 * 20)),
            unservedShare: stat(stopsDemand ? 1 - served / stopsDemand : 0),
            recommendedAgents: Math.ceil(stopsDemand / perAgent),
            agentsUsed: agentsN,
            timeline: [],
          },
          explanation: "AI engine unavailable: capacity estimate without simulation.",
          fallbackUsed: true,
          modelVersions: {},
          latencyMs: 0,
        };
      });
    const d = await this.decisions.record({
      capability: "AI-20",
      branchId: branch?._id,
      date: b.date,
      trigger: "USER",
      title: "What if scenario",
      request: { ...b, params: { ...params, agents: params.agents.length } },
      envelope: { ...env, decision: { ...env.decision, timeline: undefined } },
      applied: false,
    });
    void by;
    return {
      ...env.decision,
      explanation: env.explanation,
      fallbackUsed: env.fallbackUsed,
      decisionId: String(d._id),
      scenario: b,
    };
  }
  /** Demand heatmap: tomorrow's AI-01 forecast by PIN. */
  async heatmap(branch, date) {
    const snap = await this.snapshot.slotPlanSnapshot(branch, date);
    try {
      const env = await this.sie.call("/forecast/demand", {
        branchCode: branch.code,
        history: snap.request.history,
        pins: snap.request.pins.map((p) => p.pin),
        dates: [date],
      });
      return {
        date,
        fallbackUsed: env.fallbackUsed,
        modelVersions: env.modelVersions,
        explanation: env.explanation,
        pins: snap.request.pins.map((p) => ({
          ...p,
          locality: S.pinInfo(p.pin)?.locality,
          ...env.decision.byPin[p.pin]?.[date],
        })),
        total: env.decision.totals[date],
      };
    } catch {
      const counts = new Map();
      for (const p of snap.request.parcels) counts.set(p.pin, (counts.get(p.pin) ?? 0) + 1);
      const pins = snap.request.pins.map((p) => p.pin);
      const f = fallbackDemand(snap.request.history, pins, date, counts);
      return {
        date,
        fallbackUsed: true,
        explanation:
          "The AI engine is not reachable, so this uses the same weekday average of the last 4 weeks and the parcels already received.",
        pins: snap.request.pins.map((p) => ({
          ...p,
          locality: S.pinInfo(p.pin)?.locality,
          ...f.byPin[p.pin],
        })),
        total: f.total,
      };
    }
  }
  async evaluation(capability) {
    const rows = await this.db.m.AiPrediction.aggregate([
      { $match: { capability, resolvedAt: { $ne: null } } },
      {
        $group: {
          _id: "$modelVersion",
          n: { $sum: 1 },
          mae: { $avg: { $abs: { $subtract: ["$predicted", "$actual"] } } },
          meanPred: { $avg: "$predicted" },
          meanAct: { $avg: "$actual" },
        },
      },
    ]);
    const recent = await this.db.m.AiPrediction.find({ capability, resolvedAt: { $ne: null } })
      .sort({ resolvedAt: -1 })
      .limit(500)
      .select("predicted actual predictedAt modelVersion")
      .lean();
    // Calibration buckets for probability targets.
    const buckets = Array.from({ length: 10 }, (_, i) => ({ bucket: i / 10, n: 0, predicted: 0, actual: 0 }));
    for (const r of recent) {
      if (r.predicted === undefined || r.predicted === null || r.predicted > 1) continue;
      const b = buckets[Math.min(9, Math.floor((r.predicted ?? 0) * 10))];
      b.n++;
      b.predicted += r.predicted ?? 0;
      b.actual += r.actual ?? 0;
    }
    const models = await this.db.m.AiModel.find({ capability }).sort({ trainedAt: -1 }).lean();
    return {
      capability,
      byVersion: rows,
      calibration: buckets
        .filter((b) => b.n)
        .map((b) => ({ bucket: b.bucket, predicted: b.predicted / b.n, actual: b.actual / b.n, n: b.n })),
      recent: recent.slice(0, 200),
      models,
    };
  }
}
export class AiController {
  static {
    this.prefix = "ai";
  }
  static {
    this.inject = [DB, AiOpsService, DecisionsService, SieClient, SettingsService, AuditService, ScopeService];
  }
  static {
    this.classMeta = { tags: ["ai"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "decisions",
        handler: "list",
        meta: { perm: ["ai.commandCentre"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "get",
        path: "decisions/:id",
        handler: "get",
        meta: { perm: ["ai.commandCentre"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "get",
        path: "decisions/:id/snapshot",
        handler: "snapshot",
        meta: { perm: ["ai.evaluation"] },
        args: [{ kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "decisions/:id/undo",
        handler: "undo",
        status: 200,
        meta: { perm: ["aiDecision.undo"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      { method: "get", path: "models", handler: "models", meta: { perm: ["ai.commandCentre"] }, args: [] },
      {
        method: "post",
        path: "models/:capability/retrain",
        handler: "retrain",
        status: 200,
        meta: { perm: ["ai.serviceToggle"] },
        args: [{ kind: "me" }, { kind: "param", name: "capability" }],
      },
      {
        method: "post",
        path: "models/:capability/rollback",
        handler: "rollback",
        status: 200,
        meta: { perm: ["ai.serviceToggle"], reauth: "ai.modelRollback" },
        args: [{ kind: "me" }, { kind: "param", name: "capability" }],
      },
      { method: "get", path: "services", handler: "services", meta: { perm: ["ai.commandCentre"] }, args: [] },
      {
        method: "put",
        path: "services",
        handler: "toggle",
        meta: { perm: ["ai.serviceToggle"] },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.aiServicesBody }],
      },
      { method: "get", path: "autonomy", handler: "autonomy", meta: { perm: ["ai.commandCentre"] }, args: [] },
      {
        method: "put",
        path: "autonomy",
        handler: "setAutonomy",
        meta: { perm: ["ai.autonomyMode.set"], reauth: "ai.autonomyMode.set" },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.autonomyBody }],
      },
      {
        method: "get",
        path: "evaluation/:capability",
        handler: "evaluation",
        meta: { perm: ["ai.evaluation"] },
        args: [{ kind: "param", name: "capability" }],
      },
      {
        method: "get",
        path: "jobs",
        handler: "jobs",
        meta: { perm: ["ai.commandCentre"] },
        args: [{ kind: "query", name: "page" }],
      },
      {
        method: "post",
        path: "whatif",
        handler: "whatIf",
        status: 200,
        meta: { perm: ["ai.whatIf"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.whatIfBody }],
      },
      {
        method: "get",
        path: "heatmap",
        handler: "heatmap",
        meta: { perm: ["ai.commandCentre"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "post",
        path: "risk-check/run",
        handler: "risk",
        status: 200,
        meta: { perm: ["ai.commandCentre"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "body" }],
      },
      { method: "get", path: "crisis", handler: "crisis", meta: { perm: ["dashboard.company"] }, args: [] },
    ];
  }
  constructor(db, ops, decisions, sie, settings, audit, scope) {
    this.db = db;
    this.ops = ops;
    this.decisions = decisions;
    this.sie = sie;
    this.settings = settings;
    this.audit = audit;
    this.scope = scope;
  }
  async list(p, g, q) {
    const f = await this.scope.filter(p, g, "decision");
    if (q.capability) f.capability = q.capability;
    if (q.open === "true") Object.assign(f, { undoUntil: { $gt: new Date() }, undoneAt: null, applied: true });
    const page = await paginate(
      this.db.m.AiDecision,
      f,
      { page: Number(q.page ?? 1), pageSize: Number(q.pageSize ?? 25), sort: "-createdAt" },
      ["createdAt"],
      "-request -response -before",
    );
    const branches = new Map(
      (await this.db.m.Branch.find({}).select("code").lean()).map((b) => [String(b._id), b.code]),
    );
    return {
      ...page,
      items: page.items.map((d) => ({
        ...d,
        id: String(d._id),
        branchCode: branches.get(String(d.branchId)),
        undoable: !!(d.applied && d.undoUntil && d.undoUntil.getTime() > Date.now() && !d.undoneAt),
        trainedOnSimulatedData: (AI_CAPABILITIES[d.capability]?.type ?? []).includes("ML"),
      })),
    };
  }
  async get(p, g, id) {
    const d = await this.db.m.AiDecision.findOne(idOr(id)).lean();
    await this.scope.assertIn(p, g, "decision", d, "Decision");
    return d;
  }
  /** Snapshot viewer (admins only). */
  async snapshot(id) {
    const d = await this.db.m.AiDecision.findOne(idOr(id)).lean();
    if (!d?.snapshotKey) throw new AppError("NOT_FOUND", "Snapshot not found.");
    const { LocalDiskStorage } = await import("../../common/core.js");
    return new LocalDiskStorage().getJsonGz(d.snapshotKey);
  }
  async undo(p, g, id) {
    const d = await this.db.m.AiDecision.findOne(idOr(id)).lean();
    await this.scope.assertIn(p, g, "decision", d, "Decision");
    return this.decisions.undo(String(d._id), p);
  }
  async models() {
    await this.ops.syncModels();
    const all = await this.db.m.AiModel.find({}).sort({ trainedAt: -1 }).lean();
    let health = {};
    try {
      health = await this.sie.get("/health");
    } catch {
      /* SIE down: show stored registry */
    }
    return {
      label: "Models are trained on simulated operational data.",
      routing: health.routing ?? "unknown",
      capabilities: TRAINABLE_CAPABILITIES.map((c) => ({
        capability: c,
        name: AI_CAPABILITIES[c].name,
        live: all.find((m) => m.capability === c && m.status === "CHAMPION") ?? null,
        challenger: all.find((m) => m.capability === c && m.status !== "CHAMPION") ?? null,
        versions: all.filter((m) => m.capability === c),
        mode: health.capabilities?.[c]?.mode ?? "UNKNOWN",
      })),
    };
  }
  async retrain(p, cap) {
    if (!TRAINABLE_CAPABILITIES.includes(cap)) throw new AppError("VALIDATION_FAILED", `${cap} is not trainable.`);
    await this.audit.log(p, { action: "ai.retrain", object: { kind: "ai_model", id: cap } });
    return this.ops.retrain([cap], "USER");
  }
  async rollback(p, cap) {
    const r = await this.sie.call("/models/rollback", { capability: cap }).catch((e) => {
      throw e.details ? new AppError("CONFLICT", "There is no earlier version to roll back to.") : e;
    });
    const champion = r.champion;
    await this.db.m.AiModel.updateMany({ capability: cap, status: "CHAMPION" }, { $set: { status: "RETIRED" } });
    await this.db.m.AiModel.updateOne({ capability: cap, version: champion }, { $set: { status: "CHAMPION" } });
    await this.audit.log(p, {
      action: "ai.modelRollback",
      object: { kind: "ai_model", id: cap, code: champion },
      category: "PERMISSION",
    });
    return { capability: cap, champion };
  }
  async services() {
    const s = await this.settings.get();
    let health = {};
    let reachable = true;
    try {
      health = await this.sie.get("/health");
    } catch {
      reachable = false;
    }
    return {
      reachable,
      routing: health.routing ?? (reachable ? "unknown" : "fallback"),
      items: AI_CAPABILITY_IDS.map((c) => ({
        capability: c,
        ...AI_CAPABILITIES[c],
        enabled: s.aiServices[c] !== false,
        mode: reachable ? (health.capabilities?.[c]?.mode ?? "READY") : "UNREACHABLE",
        version: health.capabilities?.[c]?.version ?? null,
        fallbackNote: FALLBACK_NOTES[c],
      })),
    };
  }
  async toggle(p, b) {
    const s = await this.settings.get();
    await this.settings.patch({ aiServices: { ...s.aiServices, [b.capability]: b.enabled } });
    await this.audit.log(p, {
      action: "ai.serviceToggle",
      object: { kind: "ai_capability", id: b.capability },
      before: { enabled: s.aiServices[b.capability] !== false },
      after: { enabled: b.enabled },
      category: "PERMISSION",
    });
    return { capability: b.capability, enabled: b.enabled };
  }
  async autonomy() {
    const s = await this.settings.get();
    const branches = await this.db.m.Branch.find({ status: { $in: ["ACTIVE", "PAUSED", "DRAFT"] } })
      .select("code city slotSettings")
      .lean();
    return {
      companyDefault: s.autonomyDefault,
      branches: branches.map((b) => ({
        branchId: String(b._id),
        code: b.code,
        city: b.city,
        mode: b.slotSettings?.autonomyMode ?? "AUTO",
      })),
    };
  }
  async setAutonomy(p, b) {
    if (b.companyDefault) await this.settings.patch({ autonomyDefault: b.companyDefault });
    for (const x of b.branches ?? []) {
      const br = await this.db.m.Branch.findOne(idOr(x.branchId)).lean();
      if (!br) continue;
      await this.db.m.Branch.updateOne({ _id: br._id }, { $set: { "slotSettings.autonomyMode": x.mode } });
      await this.audit.log(p, {
        action: "ai.autonomyMode.set",
        object: { kind: "branch", id: String(br._id), code: br.code },
        branchId: br._id,
        before: { mode: br.slotSettings?.autonomyMode },
        after: { mode: x.mode },
        category: "PERMISSION",
      });
    }
    return this.autonomy();
  }
  evaluation(cap) {
    return this.ops.evaluation(cap);
  }
  async jobs(page) {
    const [runs, aiJobs] = await Promise.all([
      paginate(this.db.m.JobRun, {}, { page: Number(page ?? 1), pageSize: 50, sort: "-createdAt" }),
      this.db.m.AiJob.find({}).sort({ createdAt: -1 }).limit(50).lean(),
    ]);
    return { schedule: JOB_SCHEDULE, runs, aiJobs };
  }
  async whatIf(p, g, b) {
    let branch = null;
    const bid = g === "BRANCH" || p.actingBranchId ? (p.actingBranchId ?? p.branchId) : b.branchId;
    if (bid) branch = await this.db.m.Branch.findOne(idOr(bid)).lean();
    if (g === "BRANCH" && b.newCity) throw new AppError("FORBIDDEN", "New city scenarios are for admins.");
    return this.ops.whatIf(p, b, branch);
  }
  async heatmap(p, g, q) {
    const bid = g === "BRANCH" || p.actingBranchId ? (p.actingBranchId ?? p.branchId) : q.branchId;
    const b = await this.db.m.Branch.findOne(idOr(bid ?? "")).lean();
    if (!b) throw new AppError("VALIDATION_FAILED", "Choose a branch.");
    return this.ops.heatmap(b, q.date ?? addDays(istDate(), 1));
  }
  async risk(p, g, body) {
    const bid = g === "BRANCH" || p.actingBranchId ? (p.actingBranchId ?? p.branchId) : body?.branchId;
    const b = await this.db.m.Branch.findOne(idOr(bid ?? "")).lean();
    if (!b) throw new AppError("VALIDATION_FAILED", "Choose a branch.");
    return this.ops.riskCheck(b);
  }
  async crisis() {
    const tomorrow = addDays(istDate(), 1);
    const branches = await this.db.m.Branch.find({ status: "ACTIVE" }).lean();
    const rows = [];
    for (const b of branches) {
      const plan = await this.db.m.SlotPlan.findOne({ branchId: b._id, date: tomorrow, status: { $ne: "DISCARDED" } })
        .sort({ createdAt: -1 })
        .lean();
      const rostered = await this.db.m.Shift.countDocuments({ branchId: b._id, date: tomorrow, status: "ROSTERED" });
      const needed = plan?.summary?.agentMinutesNeeded
        ? Math.ceil(plan.summary.agentMinutesNeeded / (570 * 0.82))
        : rostered;
      rows.push({
        branchId: String(b._id),
        code: b.code,
        requiredAgents: needed,
        rosteredAgents: rostered,
        expectedAbsent: plan?.summary?.expectedAbsent ?? 0,
        planUtilisation: plan?.summary?.utilisation ?? 0,
      });
    }
    try {
      const env = await this.sie.call("/risk/check", {
        date: tomorrow,
        stops: [],
        agents: [],
        branches: rows,
      });
      return { items: env.decision.crisis };
    } catch {
      return { items: rows.map((r) => ({ ...r, expectedMissRate: null, crisis: false })) };
    }
  }
}
const FALLBACK_NOTES = {
  "AI-01": "Same weekday average of the last 4 weeks × recent trend",
  "AI-02": "6, 7 or 9 minutes by class, plus 3 with COD",
  "AI-03": "Straight line × 1.35 at 22 km/h (bike) or 18 km/h (van)",
  "AI-04": "Rule score from attempts, W1 first timers, COD and preferences",
  "AI-05": "4% base, 9% festival, 12% Monday after festival",
  "AI-06": "Recent return rate × recent deliveries",
  "AI-07": "Agents × 7 stops per window × units factor minus buffer",
  "AI-08": "Cluster by PIN, round robin by remaining capacity",
  "AI-09": "Nearest neighbour inside each window",
  "AI-12": "Pickups added as nearest neighbour stops",
  "AI-13": "Copy last week's roster",
  "AI-14": "Shows screen links when the assistant is unavailable",
  "AI-15": "Shows screen links when the assistant is unavailable",
  "AI-18": "Rules only (manual entries, GPS distance, COD variance)",
  "AI-19": "Rule score from window slack",
  "AI-20": "Not available without the AI engine",
  "AI-21": "Keyword rules",
};
export const JOB_SCHEDULE = [
  { name: "metrics.rollup", cron: "30 0 * * *" },
  { name: "ledger.dailyAccruals", cron: "5 0 * * *" },
  { name: "ai.trainingExport", cron: "45 0 * * *" },
  { name: "ai.retrain", cron: "0 1 * * *" },
  { name: "dispatch.provisional", cron: "0 6 * * *" },
  { name: "attendance.markAbsent", cron: "30 8 * * *" },
  { name: "dispatch.final", cron: "45 8 * * *" },
  { name: "ai.riskCheck", cron: "*/15 9-21 * * *" },
  { name: "slots.plan", cron: "0 18 * * *" },
  { name: "slots.publish", cron: "every minute" },
  { name: "email.dispatch", cron: "every 10 s" },
  { name: "slots.autoAssign", cron: "0 22 * * *" },
  { name: "slots.close", cron: "15 22 * * *" },
  { name: "reports.daily", cron: "30 23 * * *" },
  { name: "webhooks.deliver", cron: "continuous" },
  { name: "ai.partnerMonitor", cron: "*/10 * * * *" },
  { name: "otp.expire", cron: "5 0 * * *" },
  { name: "invoices.monthly", cron: "0 2 1 * *" },
  { name: "privacy.retention", cron: "15 2 * * *" },
  { name: "demo.simulatorTick", cron: "every 2 s while running" },
  { name: "demo.idleStop", cron: "every minute" },
];
