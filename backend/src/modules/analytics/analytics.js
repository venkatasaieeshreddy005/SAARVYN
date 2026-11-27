import * as S from "@saarvyn/shared";
import { addDays, formatINR, invoiceCode, istDate } from "@saarvyn/shared";
import PDFDocument from "pdfkit";
import { Types } from "mongoose";
import { AuditService, DB, LocalDiskStorage, ScopeService, SettingsService } from "../../common/core.js";

import { AppError, forbidden } from "../../common/errors.js";
import { idOr, paginate, toCsv } from "../../common/util.js";
import { cached } from "../../common/redis.js";
import { DecisionsService } from "../ai/decisions.service.js";
import { SieClient } from "../ai/sie.client.js";
import { LedgerService } from "../finance/ledger.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { MetricsService } from "./metrics.service.js";
export class InsightsService {
  static {
    this.inject = [DB, MetricsService, SieClient, DecisionsService, NotificationsService, LocalDiskStorage];
  }
  constructor(db, metrics, sie, decisions, notify, storage) {
    this.db = db;
    this.metrics = metrics;
    this.sie = sie;
    this.decisions = decisions;
    this.notify = notify;
    this.storage = storage;
  }
  /** AI-16 health score and ranking from 7 day metrics. */
  async ranking() {
    const branches = await this.db.m.Branch.find({ status: { $in: ["ACTIVE", "PAUSED"] } }).lean();
    const to = addDays(istDate(), -1);
    const from = addDays(to, -6);
    const input = [];
    for (const b of branches) {
      const k = await this.metrics.kpis({ branchId: b._id }, from, to);
      const prev = await this.metrics.kpis({ branchId: b._id }, addDays(from, -7), addDays(to, -7));
      const util = await this.metrics.agentUtilisation(b._id, from, to);
      const daily = [];
      for (let d = from; d <= to; d = addDays(d, 1)) {
        const dk = await this.metrics.delivery({ branchId: b._id }, d, d);
        daily.push({
          onTimeRate: dk.onTimeRate ?? 0,
          firstAttemptSuccess: dk.firstAttemptSuccess ?? 0,
          failedRate: dk.failedAttemptRate ?? 0,
          utilisation: util.overall ?? 0.8,
        });
      }
      const risk = await this.db.m.Parcel.countDocuments({ branchId: b._id, deliveryDate: istDate(), flags: "LATE" });
      const today = await this.db.m.Parcel.countDocuments({ branchId: b._id, deliveryDate: istDate() });
      const failedBy = await this.db.m.DeliveryAttempt.aggregate([
        { $match: { branchId: b._id, outcome: "FAILED", finishedAt: { $gte: S.istToUtc(from, "00:00") } } },
        { $lookup: { from: "parcels", localField: "parcelIds", foreignField: "_id", as: "p" } },
        { $unwind: "$p" },
        { $group: { _id: { w: "$window", pin: "$p.pin" }, n: { $sum: 1 } } },
        { $sort: { n: -1 } },
        { $limit: 3 },
      ]);
      input.push({
        branchId: String(b._id),
        code: b.code,
        city: b.city,
        metrics: {
          onTimeRate: k.onTimeRate ?? 0,
          firstAttemptSuccess: k.firstAttemptSuccess ?? 0,
          failedRate: k.failedAttemptRate ?? 0,
          utilisation: util.overall ?? 0,
          slaRiskShare: today ? risk / today : 0,
          costPerDelivery: k.costPerDeliveryPaise ?? 0,
        },
        prevMetrics: { onTimeRate: prev.onTimeRate ?? 0, failedRate: prev.failedAttemptRate ?? 0 },
        daily,
        failedByWindowPin: failedBy.map((f) => ({
          window: f._id.w,
          pin: f._id.pin,
          locality: S.pinInfo(f._id.pin)?.locality ?? f._id.pin,
          failed: f.n,
        })),
        kpis: k,
      });
    }
    try {
      const env = await this.sie.call("/branch/health", { branches: input });
      for (const r of env.decision.ranking)
        await this.db.m.DailyMetric.updateOne(
          {
            date: istDate(),
            branchId: new Types.ObjectId(r.branchId),
            partnerId: null,
            agentId: null,
            metric: "healthScore",
          },
          { $set: { value: r.score, basis: "ACTUAL" } },
          { upsert: true },
        );
      return {
        ranking: env.decision.ranking.map((r) => ({ ...r, kpis: input.find((i) => i.branchId === r.branchId)?.kpis })),
        explanation: env.explanation,
        fallbackUsed: env.fallbackUsed,
      };
    } catch {
      return {
        ranking: input.map((i, n) => ({
          branchId: i.branchId,
          code: i.code,
          city: i.city,
          score: Math.round(100 * (i.metrics.onTimeRate * 0.6 + i.metrics.firstAttemptSuccess * 0.4)),
          trend: "FLAT",
          drivers: ["AI engine unavailable: simple score shown"],
          rank: n + 1,
          kpis: i.kpis,
        })),
        fallbackUsed: true,
      };
    }
  }
  /** AI-17 cost insights. */
  async costInsights(branchId) {
    const to = addDays(istDate(), -1);
    const from = addDays(to, -29);
    const util = await this.metrics.agentUtilisation(branchId, from, to);
    const names = new Map(
      (
        await this.db.m.Employee.find({ _id: { $in: util.perAgent.map((a) => a.agentId) } })
          .select("name")
          .lean()
      ).map((e) => [String(e._id), e.name]),
    );
    const repeat = await this.db.m.DeliveryAttempt.countDocuments({
      ...(branchId ? { branchId } : {}),
      attemptNo: { $gt: 1 },
      finishedAt: { $gte: S.istToUtc(from, "00:00") },
    });
    const pens = await this.db.m.LedgerEntry.aggregate([
      { $match: { kind: "SLA_PENALTY", date: { $gte: from, $lte: to }, ...(branchId ? { branchId } : {}) } },
      { $addFields: { pid: { $toObjectId: "$refId" } } },
      { $lookup: { from: "parcels", localField: "pid", foreignField: "_id", as: "p" } },
      { $unwind: "$p" },
      { $group: { _id: { pin: "$p.pin", w: "$p.window" }, n: { $sum: 1 }, t: { $sum: "$amountPaise" } } },
      { $sort: { n: -1 } },
      { $limit: 5 },
    ]);
    const routes = await this.db.m.Route.find({
      ...(branchId ? { branchId } : {}),
      date: { $gte: from, $lte: to },
      run: { $gt: 1 },
    })
      .select("distanceKm")
      .lean();
    const lateDays = await this.db.m.Route.aggregate([
      { $match: { ...(branchId ? { branchId } : {}), date: { $gte: from, $lte: to } } },
      { $unwind: "$stops" },
      { $match: { $expr: { $gt: [{ $hour: { date: "$stops.etaEnd", timezone: "Asia/Kolkata" } }, 21] } } },
      { $group: { _id: "$agentId", n: { $addToSet: "$date" } } },
      { $project: { n: { $size: "$n" } } },
    ]);
    const od = new Map(lateDays.map((l) => [String(l._id), l.n]));
    const body = {
      days: 30,
      agents: util.perAgent.map((a) => ({
        id: a.agentId,
        name: names.get(a.agentId) ?? a.agentId,
        utilisation: a.utilisation,
        overtimeRiskDays: od.get(a.agentId) ?? 0,
      })),
      repeatAttempts: repeat,
      repeatAttemptCostPaise: 2500,
      penaltiesByPinWindow: pens.map((p) => ({
        pin: p._id.pin,
        locality: S.pinInfo(p._id.pin)?.locality,
        window: p._id.w,
        count: p.n,
        paise: -p.t,
      })),
      emptyKmBetweenRuns: routes.reduce((t, r) => t + (r.distanceKm ?? 0) * 0.15, 0),
      costPerKmPaise: 600,
    };
    try {
      const env = await this.sie.call("/cost/insights", body);
      return { ...env.decision, explanation: env.explanation, basis: "ESTIMATE" };
    } catch {
      return { recommendations: [], monthlySavingPaise: 0, basis: "ESTIMATE", explanation: "AI engine unavailable." };
    }
  }
  /** AI-25 daily branch report (23:30). */
  async dailyReport(b, date) {
    const k = await this.metrics.kpis({ branchId: b._id }, date, date);
    const planned = await this.db.m.Parcel.countDocuments({ branchId: b._id, deliveryDate: date });
    const issues = await this.db.m.Incident.aggregate([
      {
        $match: {
          branchId: b._id,
          createdAt: { $gte: S.istToUtc(date, "00:00") },
          severity: { $in: ["HIGH", "CRITICAL", "MEDIUM"] },
        },
      },
      { $group: { _id: "$type", n: { $sum: 1 } } },
    ]);
    const dec = await this.db.m.AiDecision.countDocuments({
      branchId: b._id,
      createdAt: { $gte: S.istToUtc(date, "00:00") },
      applied: true,
    });
    const undone = await this.db.m.AiDecision.countDocuments({
      branchId: b._id,
      createdAt: { $gte: S.istToUtc(date, "00:00") },
      undoneAt: { $ne: null },
    });
    const plan = await this.db.m.SlotPlan.findOne({ branchId: b._id, date, status: { $ne: "DISCARDED" } })
      .sort({ createdAt: -1 })
      .lean();
    const tomorrowPlan = await this.db.m.SlotPlan.findOne({
      branchId: b._id,
      date: addDays(date, 1),
      status: { $ne: "DISCARDED" },
    })
      .sort({ createdAt: -1 })
      .lean();
    const cod = await this.db.m.CodCollection.aggregate([
      { $match: { branchId: b._id, date } },
      { $group: { _id: null, t: { $sum: "$amountPaise" } } },
    ]);
    const picked = await this.db.m.ReturnRequest.countDocuments({
      branchId: b._id,
      pickedUpAt: { $gte: S.istToUtc(date, "00:00"), $lt: S.istToUtc(addDays(date, 1), "00:00") },
    });
    const body = {
      branchCode: b.code,
      date,
      kpis: {
        delivered: k.delivered,
        planned,
        onTimeRate: k.onTimeRate ?? 0,
        firstAttemptSuccess: k.firstAttemptSuccess ?? 0,
        failed: k.failedAttempts,
        returnsPicked: picked,
        revenue: formatINR(k.revenuePaise),
        cost: formatINR(k.costPaise),
        cod: formatINR(cod[0]?.t ?? 0),
      },
      issues: issues.map((i) => ({ label: S.INCIDENT_TYPE_LABEL[i._id], count: i.n })),
      aiDecisions: dec,
      aiUndone: undone,
      forecast: plan?.summary?.forecastParcels ?? 0,
      actual: planned,
      tomorrow: tomorrowPlan
        ? `Plan ${tomorrowPlan.status?.toLowerCase()}: ${tomorrowPlan.summary?.capacityUnits ?? 0} units of capacity for about ${tomorrowPlan.summary?.forecastParcels ?? 0} parcels with ${tomorrowPlan.summary?.agentsRostered ?? 0} agents.`
        : "Tomorrow's plan has not run yet.",
    };
    let report = {
      title: `Daily report ${b.code} ${date}`,
      sections: [],
      text: "",
    };
    let decisionId;
    try {
      const env = await this.sie.call("/reports/daily", body);
      report = env.decision;
      decisionId = (
        await this.decisions.record({
          capability: "AI-25",
          branchId: b._id,
          date,
          trigger: "SCHEDULE",
          title: report.title,
          request: body,
          envelope: env,
          applied: true,
          isDemo: !!b.isDemo,
        })
      )._id;
    } catch {
      report.text = `Delivered ${k.delivered} of ${planned}. On time ${((k.onTimeRate ?? 0) * 100).toFixed(1)}%.`;
    }
    const aiSummary = await this.llmSummary(report.text);
    const doc = await this.db.m.Report.findOneAndUpdate(
      { kind: "DAILY_BRANCH", branchId: b._id, date },
      {
        $set: {
          title: report.title,
          sections: report.sections,
          text: report.text,
          aiSummary,
          kpis: body.kpis,
          decisionId,
          isDemo: !!b.isDemo,
        },
      },
      { upsert: true, new: true },
    );
    return doc;
  }
  /** Optional 3 sentence summary when OpenRouter is configured, labelled "AI summary". */
  async llmSummary(text) {
    const { config } = await import("../../config.js");
    const c = config();
    if (!c.OPENROUTER_API_KEY || !c.OPENROUTER_MODELS) return undefined;
    for (const model of c.OPENROUTER_MODELS.split(",")
      .map((m) => m.trim())
      .filter(Boolean)) {
      try {
        const r = await fetch(c.OPENROUTER_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${c.OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: "system",
                content: "Summarise this logistics report in exactly 3 plain sentences. Use only the given numbers.",
              },
              { role: "user", content: text },
            ],
          }),
          signal: AbortSignal.timeout(30000),
        });
        if (!r.ok) continue;
        const j = await r.json();
        const out = j.choices?.[0]?.message?.content?.trim();
        if (out) return out;
      } catch {
        /* next model */
      }
    }
    return undefined;
  }
  async generateInvoices(month, partnerId) {
    const b = { month, partnerId };
    const partners = b.partnerId
      ? [await this.db.m.Partner.findOne(idOr(b.partnerId)).lean()]
      : await this.db.m.Partner.find({}).lean();
    const from = `${b.month}-01`;
    const [y, m] = b.month.split("-").map(Number);
    const to = addDays(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`, -1);
    const out = [];
    for (const partner of partners) {
      if (!partner) continue;
      const rows = await this.db.m.LedgerEntry.aggregate([
        { $match: { partnerId: partner._id, date: { $gte: from, $lte: to } } },
        { $group: { _id: "$kind", n: { $sum: 1 }, t: { $sum: "$amountPaise" } } },
      ]);
      const labels = {
        REVENUE_DELIVERY: "Delivered parcels",
        REVENUE_FRAGILE: "Fragile handling",
        REVENUE_COD_FEE: "COD handling",
        REVENUE_RETURN: "Return pickups",
        REVENUE_RTO: "Return to origin handovers",
      };
      const lines = rows
        .filter((r) => labels[r._id])
        .map((r) => ({ kind: r._id, label: labels[r._id], count: r.n, amountPaise: r.t }));
      const penalties = -(rows.find((r) => r._id === "SLA_PENALTY")?.t ?? 0);
      const cod = await this.db.m.CodCollection.aggregate([
        { $match: { partnerId: partner._id, date: { $gte: from, $lte: to } } },
        { $group: { _id: null, t: { $sum: "$amountPaise" } } },
      ]);
      const codFees = rows.find((r) => r._id === "REVENUE_COD_FEE")?.t ?? 0;
      const total = lines.reduce((t, l) => t + l.amountPaise, 0) - penalties;
      const code = invoiceCode(partner.code, y, m);
      const inv = await this.db.m.Invoice.findOneAndUpdate(
        { code },
        {
          $set: {
            partnerId: partner._id,
            period: { from, to },
            lines,
            penaltiesPaise: penalties,
            codRemitPaise: (cod[0]?.t ?? 0) - codFees,
            totalPaise: total,
            isDemo: !!partner.isDemo,
          },
          $setOnInsert: { status: "DRAFT" },
        },
        { upsert: true, new: true },
      );
      const pdf = await this.invoicePdf(inv.toObject(), partner.name);
      const key = `invoices/${code}.pdf`;
      await this.storage.put(key, pdf);
      await this.db.m.Invoice.updateOne({ _id: inv._id }, { $set: { pdfKey: key } });
      out.push({ code, totalPaise: total });
    }
    return { generated: out };
  }
  async invoicePdf(inv, partnerName) {
    const doc = new PDFDocument({ size: "A4", margin: 48 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    const done = new Promise((r) => doc.on("end", () => r(Buffer.concat(chunks))));
    doc.font("Helvetica-Bold").fontSize(20).text("SAARVYN");
    doc
      .font("Helvetica")
      .fontSize(10)
      .text("Simulated demonstration invoice. SAARVYN is not a registered company.")
      .moveDown();
    doc.fontSize(14).text(`Invoice ${inv.code}`);
    doc
      .fontSize(10)
      .text(`Partner: ${partnerName}`)
      .text(`Period: ${inv.period?.from} to ${inv.period?.to}`)
      .text(`Status: ${inv.status}`)
      .moveDown();
    for (const l of inv.lines ?? [])
      doc
        .font("Courier")
        .text(
          `${(l.label ?? "").padEnd(32)} ${String(l.count).padStart(6)}  ${formatINR(l.amountPaise ?? 0, { decimals: true }).padStart(16)}`,
        );
    doc
      .moveDown()
      .text(
        `${"SLA penalties credited".padEnd(40)} ${("-" + formatINR(inv.penaltiesPaise ?? 0, { decimals: true })).padStart(16)}`,
      );
    doc
      .font("Courier-Bold")
      .text(`${"Total due".padEnd(40)} ${formatINR(inv.totalPaise ?? 0, { decimals: true }).padStart(16)}`);
    doc
      .moveDown()
      .font("Helvetica")
      .text(`COD collected and remitted (net of COD fee): ${formatINR(inv.codRemitPaise ?? 0, { decimals: true })}`);
    doc.end();
    return done;
  }
  async emailDailyReport(b, report) {
    const to = [];
    if (b.managerUserId) {
      const m = await this.db.m.User.findById(b.managerUserId).lean();
      if (m && b.notificationPrefs?.dailyReportEmail !== false) to.push(m.email);
    }
    const sa = await this.db.m.User.findOne({ role: "SUPER_ADMIN" }).lean();
    if (sa) to.push(sa.email);
    for (const t of to) {
      const u = await this.db.m.User.findOne({ email: t }).select("_id").lean();
      await this.notify.email(t, "daily_branch_report", {
        branchCode: b.code,
        date: report.date,
        text: `${report.aiSummary ? `AI summary: ${report.aiSummary}\n\n` : ""}${report.text}`,
        unsubscribeToken: String(u?._id ?? ""),
      });
    }
  }
}
/** Partners see what they are billed, credited and collected, never SAARVYN's internal costs or margin. */
function partnerSafe(k) {
  const out = { ...k };
  for (const f of ["costPaise", "marginPaise", "estimatePaise", "costPerDeliveryPaise"]) delete out[f];
  if (out.byKind && typeof out.byKind === "object")
    out.byKind = Object.fromEntries(Object.entries(out.byKind).filter(([x]) => !x.startsWith("COST_")));
  return out;
}
export class AnalyticsController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [
      DB,
      MetricsService,
      InsightsService,
      ScopeService,
      LedgerService,
      AuditService,
      LocalDiskStorage,
      SettingsService,
    ];
  }
  static {
    this.classMeta = { tags: ["dashboards", "analytics", "finance", "reports"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "dashboard/company",
        handler: "company",
        meta: { perm: ["dashboard.company"] },
        args: [{ kind: "me" }],
      },
      {
        method: "get",
        path: "dashboard/branch/:id",
        handler: "branch",
        meta: { perm: ["dashboard.branch"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "get",
        path: "dashboard/partner",
        handler: "partner",
        meta: { perm: ["dashboard.partner"] },
        args: [{ kind: "me" }, { kind: "query", name: "partnerId" }],
      },
      {
        method: "get",
        path: "dashboard/agent",
        handler: "agent",
        meta: { perm: ["dashboard.agent"] },
        args: [{ kind: "me" }, { kind: "query", name: "agentId" }],
      },
      {
        method: "get",
        path: "map/live",
        handler: "live",
        meta: { perm: ["map.live"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query", name: "branchId" }],
      },
      {
        method: "get",
        path: "analytics/:metric",
        handler: "analytics",
        meta: { perm: ["analytics.view"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "metric" },
          { kind: "zquery", schema: S.analyticsQuery },
        ],
      },
      { method: "get", path: "ai/branch-ranking", handler: "ranking", meta: { perm: ["dashboard.company"] }, args: [] },
      {
        method: "get",
        path: "ai/cost-insights",
        handler: "cost",
        meta: { perm: ["finance.view"] },
        args: [{ kind: "me" }, { kind: "query", name: "branchId" }],
      },
      {
        method: "get",
        path: "finance/summary",
        handler: "summary",
        meta: { perm: ["finance.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "get",
        path: "finance/ledger",
        handler: "ledgerList",
        meta: { perm: ["finance.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zquery", schema: S.ledgerQuery }],
      },
      {
        method: "get",
        path: "finance/ledger.csv",
        handler: "ledgerCsv",
        meta: { perm: ["ledger.export"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }, { kind: "res" }],
      },
      {
        method: "post",
        path: "finance/adjustments",
        handler: "adjust",
        meta: { perm: ["finance.adjust"], reauth: "finance.adjust", idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.financeAdjustmentBody }],
      },
      {
        method: "get",
        path: "finance/invoices",
        handler: "invoices",
        meta: { perm: ["finance.view"] },
        args: [{ kind: "me" }, { kind: "grant" }],
      },
      {
        method: "post",
        path: "finance/invoices/generate",
        handler: "generate",
        status: 200,
        meta: { perm: ["finance.adjust"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.invoiceGenerateBody }],
      },
      {
        method: "get",
        path: "finance/invoices/:id/pdf",
        handler: "invoiceFile",
        meta: { perm: ["finance.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }, { kind: "res" }],
      },
      {
        method: "patch",
        path: "finance/invoices/:id",
        handler: "patchInvoice",
        meta: { perm: ["finance.adjust"] },
        args: [{ kind: "me" }, { kind: "param", name: "id" }, { kind: "zbody", schema: S.patchInvoiceBody }],
      },
      {
        method: "get",
        path: "finance/reconciliation",
        handler: "recon",
        meta: { perm: ["partner.settings.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "get",
        path: "reports",
        handler: "reports",
        meta: { perm: ["reports.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "get",
        path: "reports/:id",
        handler: "report",
        meta: { perm: ["reports.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "reports/generate",
        handler: "generateReport",
        status: 200,
        meta: { perm: ["reports.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
    ];
  }
  constructor(db, metrics, insights, scope, ledger, audit, storage, settings) {
    this.db = db;
    this.metrics = metrics;
    this.insights = insights;
    this.scope = scope;
    this.ledger = ledger;
    this.audit = audit;
    this.storage = storage;
    this.settings = settings;
  }
  company(p) {
    return cached(`dash:company:${p.role}`, 10, () => this.companyLive(p));
  }
  async companyLive(p) {
    const today = istDate();
    const mtdFrom = `${today.slice(0, 7)}-01`;
    const [statusToday, kToday, kMtd, activeAgents, openIncidents, ranking, alerts, branches, partners] =
      await Promise.all([
        this.metrics.statusCounts({}, today),
        this.metrics.kpis({}, today, today),
        this.metrics.kpis({}, mtdFrom, today),
        this.db.m.Attendance.countDocuments({ date: today, status: { $in: ["PRESENT", "LATE"] }, checkOutAt: null }),
        this.db.m.Incident.countDocuments({ status: { $ne: "RESOLVED" } }),
        this.insights.ranking(),
        this.db.m.AiDecision.find({})
          .sort({ createdAt: -1 })
          .limit(10)
          .select("code capability title explanation createdAt applied undoneAt undoUntil fallbackUsed branchId")
          .lean(),
        this.db.m.Branch.find({ status: { $in: ["ACTIVE", "PAUSED", "PLANNED", "DRAFT"] } })
          .select("code city status location")
          .lean(),
        this.db.m.Partner.find({}).select("code name").lean(),
      ]);
    const showFinance = S.can(p.role, "finance.view", (await this.settings.get()).permissionToggles);
    const webhook = [];
    for (const x of partners) {
      const w = await this.db.m.WebhookDelivery.aggregate([
        { $match: { partnerId: x._id, createdAt: { $gte: new Date(Date.now() - 86400_000) } } },
        { $group: { _id: "$status", n: { $sum: 1 } } },
      ]);
      const by = Object.fromEntries(w.map((r) => [r._id, r.n]));
      const att = (by.DELIVERED ?? 0) + (by.FAILED ?? 0) + (by.DEAD ?? 0);
      webhook.push({
        partner: x.code,
        name: x.name,
        delivered: by.DELIVERED ?? 0,
        failed: by.FAILED ?? 0,
        dead: by.DEAD ?? 0,
        successRate: att ? (by.DELIVERED ?? 0) / att : null,
      });
    }
    return {
      kpis: {
        parcelsToday: statusToday,
        onTimeRate: kToday.onTimeRate,
        firstAttemptSuccess: kToday.firstAttemptSuccess,
        activeAgents,
        openIncidents,
        revenueTodayPaise: showFinance ? kToday.revenuePaise : null,
        marginMtdPaise: showFinance ? kMtd.marginPaise : null,
        basis: kMtd.basis,
      },
      ranking: ranking.ranking,
      alerts,
      branches: branches.map((b) => ({
        id: String(b._id),
        code: b.code,
        city: b.city,
        status: b.status,
        location: b.location ? { lat: b.location.coordinates[1], lng: b.location.coordinates[0] } : null,
        health: ranking.ranking.find((r) => r.branchId === String(b._id))?.score ?? null,
      })),
      webhookHealth: webhook,
    };
  }
  async branch(p, g, id) {
    const b = await this.db.m.Branch.findOne(idOr(id)).lean();
    await this.scope.assertIn(p, g, "branch", b, "Branch");
    return cached(`dash:branch:${String(b._id)}`, 10, () => this.branchLive(b));
  }
  async branchLive(b) {
    const today = istDate();
    const tomorrow = addDays(today, 1);
    const start = S.istToUtc(today, "00:00");
    const [
      received,
      awaiting,
      schedTomorrow,
      ofd,
      delivered,
      failed,
      returnsPending,
      att,
      rostered,
      risks,
      decisions,
      incidents,
      windowRows,
    ] = await Promise.all([
      this.db.m.Parcel.countDocuments({ branchId: b._id, receivedAt: { $gte: start } }),
      this.db.m.Parcel.countDocuments({ branchId: b._id, status: "AWAITING_SLOT" }),
      this.db.m.Parcel.countDocuments({
        branchId: b._id,
        deliveryDate: tomorrow,
        status: { $in: ["SCHEDULED", "ASSIGNED"] },
      }),
      this.db.m.Parcel.countDocuments({ branchId: b._id, status: "OUT_FOR_DELIVERY" }),
      this.db.m.Parcel.countDocuments({ branchId: b._id, status: "DELIVERED", deliveredAt: { $gte: start } }),
      this.db.m.DeliveryAttempt.countDocuments({ branchId: b._id, outcome: "FAILED", finishedAt: { $gte: start } }),
      this.db.m.ReturnRequest.countDocuments({
        branchId: b._id,
        status: { $in: ["REQUESTED", "AWAITING_SLOT", "SCHEDULED", "ASSIGNED", "PICKED_UP", "RECEIVED_AT_HUB"] },
      }),
      this.db.m.Attendance.find({ branchId: b._id, date: today }).lean(),
      this.db.m.Shift.countDocuments({ branchId: b._id, date: today, status: "ROSTERED" }),
      this.db.m.AiDecision.findOne({ branchId: b._id, capability: "AI-19" }).sort({ createdAt: -1 }).lean(),
      this.db.m.AiDecision.find({ branchId: b._id, createdAt: { $gte: start } })
        .sort({ createdAt: -1 })
        .limit(20)
        .select("code capability title explanation createdAt applied undoneAt undoUntil fallbackUsed modelVersions")
        .lean(),
      this.db.m.Incident.find({ branchId: b._id, status: { $ne: "RESOLVED" } })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      this.db.m.Parcel.aggregate([
        { $match: { branchId: b._id, deliveryDate: today } },
        { $group: { _id: { w: "$window", s: "$status" }, n: { $sum: 1 } } },
      ]),
    ]);
    const present = att.filter((a) => ["PRESENT", "LATE"].includes(a.status)).length;
    const absent = att.filter((a) => a.status === "ABSENT").length;
    const atRisk = (risks?.response?.atRisk ?? []).slice(0, 10);
    const windows = S.WINDOW_IDS.map((w) => {
      const rows = windowRows.filter((r) => r._id.w === w);
      const n = (s) => rows.filter((r) => s.includes(r._id.s)).reduce((t, r) => t + r.n, 0);
      return {
        window: w,
        delivered: n(["DELIVERED"]),
        remaining: n(["SCHEDULED", "ASSIGNED", "OUT_FOR_DELIVERY"]),
        failed: n(["ATTEMPT_FAILED", "AT_HUB_AFTER_ATTEMPT"]),
        atRisk: atRisk.filter((r) => r.window === w).length,
      };
    });
    const codes = new Map(
      (
        await this.db.m.Parcel.find({
          _id: { $in: atRisk.map((r) => (r.id.match(/^[a-f0-9]{24}$/) ? r.id : null)).filter(Boolean) },
        })
          .select("code")
          .lean()
      ).map((x) => [String(x._id), x.code]),
    );
    return {
      branch: {
        id: String(b._id),
        code: b.code,
        city: b.city,
        status: b.status,
        autonomyMode: b.slotSettings?.autonomyMode,
      },
      kpis: {
        receivedToday: received,
        awaitingSlot: awaiting,
        scheduledTomorrow: schedTomorrow,
        outForDelivery: ofd,
        delivered,
        failed,
        returnsPending,
        agentsPresent: present,
        agentsAbsent: absent,
        agentsRostered: rostered,
        slaRisks: atRisk.length,
      },
      windows,
      exceptions: atRisk.map((r) => ({ ...r, parcelCode: codes.get(r.id) })),
      decisions,
      incidents,
    };
  }
  async partner(p, partnerId) {
    const pid = p.role === "PARTNER_USER" ? p.partnerId : partnerId;
    if (!pid) throw new AppError("VALIDATION_FAILED", "Choose a partner.");
    const today = istDate();
    const month = `${today.slice(0, 7)}-01`;
    const [status, k30, penalties, returns, wh] = await Promise.all([
      this.metrics.statusCounts({ partnerId: pid }, today),
      this.metrics.kpis({ partnerId: pid }, addDays(today, -29), today),
      this.db.m.LedgerEntry.aggregate([
        { $match: { partnerId: new Types.ObjectId(pid), kind: "SLA_PENALTY", date: { $gte: month } } },
        { $group: { _id: null, t: { $sum: "$amountPaise" }, n: { $sum: 1 } } },
      ]),
      this.db.m.ReturnRequest.countDocuments({ partnerId: pid, status: { $nin: ["HANDED_TO_PARTNER", "CANCELLED"] } }),
      this.db.m.WebhookDelivery.aggregate([
        { $match: { partnerId: new Types.ObjectId(pid), createdAt: { $gte: new Date(Date.now() - 86400_000) } } },
        { $group: { _id: "$status", n: { $sum: 1 } } },
      ]),
    ]);
    const w = Object.fromEntries(wh.map((r) => [r._id, r.n]));
    return {
      shipmentsToday: status,
      onTimeRate: k30.onTimeRate,
      firstAttemptSuccess: k30.firstAttemptSuccess,
      failedAttempts: k30.failedAttempts,
      rto: k30.rtoHandedOver,
      openReturns: returns,
      slaPenaltiesThisMonthPaise: -(penalties[0]?.t ?? 0),
      slaPenaltyCount: penalties[0]?.n ?? 0,
      webhookHealth: w,
    };
  }
  async agent(p, agentId) {
    const id = p.role === "DELIVERY_AGENT" ? p.employeeId : agentId;
    if (!id) throw new AppError("VALIDATION_FAILED", "Choose an agent.");
    const e = await this.db.m.Employee.findOne(idOr(id)).lean();
    if (!e) throw new AppError("NOT_FOUND", "Agent not found.");
    if (p.role === "BRANCH_MANAGER" && String(e.branchId) !== (p.actingBranchId ?? p.branchId)) throw forbidden();
    const to = istDate();
    const from = addDays(to, -6);
    const k = await this.metrics.delivery({ agentId: e._id }, from, to);
    const u = await this.metrics.agentUtilisation(e.branchId ?? undefined, from, to);
    const peers = u.perAgent.map((x) => x.utilisation);
    const mine = u.perAgent.find((x) => x.agentId === String(e._id))?.utilisation ?? 0;
    const mean = peers.length ? peers.reduce((a, b) => a + b, 0) / peers.length : 0;
    return {
      agent: { id: String(e._id), code: e.code, name: e.name },
      ...k,
      utilisation: mine,
      fairnessScore: Math.round(100 * (1 - Math.min(1, Math.abs(mine - mean) / 0.5))),
      series: await this.metrics.series("delivered", { agentId: e._id }, addDays(to, -29), to),
    };
  }
  async live(p, g, branchId) {
    const bf = await this.scope.filter(p, g, "branch");
    if (branchId && g === "ALL") Object.assign(bf, idOr(branchId));
    const branches = await this.db.m.Branch.find({
      ...bf,
      status: { $in: ["ACTIVE", "PAUSED", "PLANNED", "DRAFT"] },
    }).lean();
    const ids = branches.filter((b) => b.status !== "PLANNED").map((b) => b._id);
    const since = new Date(Date.now() - 15 * 60_000);
    const locs = await this.db.m.AgentLocation.aggregate([
      { $match: { branchId: { $in: ids }, at: { $gte: since } } },
      { $sort: { at: -1 } },
      {
        $group: {
          _id: "$agentId",
          at: { $first: "$at" },
          loc: { $first: "$location" },
          branchId: { $first: "$branchId" },
        },
      },
    ]);
    const names = new Map(
      (
        await this.db.m.Employee.find({ _id: { $in: locs.map((l) => l._id) } })
          .select("name code")
          .lean()
      ).map((e) => [String(e._id), e]),
    );
    const warehouses = await this.db.m.Warehouse.find({ branchId: { $in: ids } })
      .select("code name location branchId")
      .lean();
    const today = istDate();
    const stops = await this.db.m.Route.find({ branchId: { $in: ids }, date: today })
      .select("agentId stops.seq stops.status stops.location stops.window stops.etaEnd")
      .lean();
    const alerts = await this.db.m.Incident.find({
      branchId: { $in: ids },
      status: { $ne: "RESOLVED" },
      severity: { $in: ["HIGH", "CRITICAL"] },
    })
      .select("code type branchId")
      .lean();
    return {
      branches: branches.map((b) => ({
        id: String(b._id),
        code: b.code,
        city: b.city,
        status: b.status,
        location: b.location ? { lat: b.location.coordinates[1], lng: b.location.coordinates[0] } : null,
      })),
      warehouses: warehouses.map((w) => ({
        code: w.code,
        name: w.name,
        branchId: String(w.branchId),
        location: w.location ? { lat: w.location.coordinates[1], lng: w.location.coordinates[0] } : null,
      })),
      agents: locs.map((l) => ({
        id: String(l._id),
        name: names.get(String(l._id))?.name,
        code: names.get(String(l._id))?.code,
        branchId: String(l.branchId),
        at: l.at,
        lat: l.loc.coordinates[1],
        lng: l.loc.coordinates[0],
      })),
      stops: stops.flatMap((r) =>
        r.stops.map((s) => ({
          agentId: String(r.agentId),
          seq: s.seq,
          status: s.status,
          window: s.window,
          lat: s.location?.coordinates[1],
          lng: s.location?.coordinates[0],
          late: s.status === "PENDING" && s.etaEnd ? s.etaEnd.getTime() < Date.now() : false,
        })),
      ),
      alerts,
    };
  }
  async analytics(p, g, metric, q) {
    const to = q.to ?? istDate();
    const from = q.from ?? addDays(to, -29);
    const s = {};
    if (g === "BRANCH" || p.actingBranchId) s.branchId = p.actingBranchId ?? p.branchId;
    else if (q.branchId) s.branchId = (await this.db.m.Branch.findOne(idOr(q.branchId)).select("_id").lean())?._id;
    if (g === "PARTNER") s.partnerId = p.partnerId;
    else if (q.partnerId) s.partnerId = q.partnerId;
    if (metric === "kpis" && !q.groupBy)
      return g === "PARTNER" ? partnerSafe(await this.metrics.kpis(s, from, to)) : this.metrics.kpis(s, from, to);
    if (metric === "by-window" || q.groupBy === "window") {
      const out = [];
      for (const w of S.WINDOW_IDS) {
        const r = await this.db.m.Parcel.aggregate([
          {
            $match: {
              ...(s.branchId ? { branchId: new Types.ObjectId(String(s.branchId)) } : {}),
              ...(s.partnerId ? { partnerId: new Types.ObjectId(String(s.partnerId)) } : {}),
              window: w,
              status: "DELIVERED",
              deliveredAt: { $gte: S.istToUtc(from, "00:00") },
            },
          },
          { $group: { _id: null, n: { $sum: 1 }, on: { $sum: { $cond: ["$onTime", 1, 0] } } } },
        ]);
        out.push({ window: w, delivered: r[0]?.n ?? 0, onTimeRate: r[0]?.n ? r[0].on / r[0].n : null });
      }
      return { metric, groupBy: "window", items: out };
    }
    if (q.groupBy === "branch") {
      const branches = await this.db.m.Branch.find({ status: { $in: ["ACTIVE", "PAUSED"] } }).lean();
      const items = [];
      for (const b of branches) {
        const k = await this.metrics.kpis({ ...s, branchId: b._id }, from, to);
        items.push({ branch: b.code, city: b.city, ...(g === "PARTNER" ? partnerSafe(k) : k) });
      }
      return { metric, groupBy: "branch", items };
    }
    if (q.groupBy === "pin") {
      const r = await this.db.m.Parcel.aggregate([
        {
          $match: {
            ...(s.branchId ? { branchId: new Types.ObjectId(String(s.branchId)) } : {}),
            ...(s.partnerId ? { partnerId: new Types.ObjectId(String(s.partnerId)) } : {}),
            status: "DELIVERED",
            deliveredAt: { $gte: S.istToUtc(from, "00:00") },
          },
        },
        { $group: { _id: "$pin", n: { $sum: 1 }, on: { $sum: { $cond: ["$onTime", 1, 0] } } } },
        { $sort: { n: -1 } },
      ]);
      return {
        metric,
        groupBy: "pin",
        items: r.map((x) => ({
          pin: x._id,
          locality: S.pinInfo(x._id)?.locality,
          delivered: x.n,
          onTimeRate: x.n ? x.on / x.n : null,
        })),
      };
    }
    return { metric, groupBy: "day", items: await this.metrics.series(metric, s, from, to) };
  }
  ranking() {
    return cached("dash:ranking", 60, () => this.insights.ranking());
  }
  async cost(p, branchId) {
    const bid =
      p.role === "BRANCH_MANAGER"
        ? p.branchId
        : branchId
          ? (await this.db.m.Branch.findOne(idOr(branchId)).lean())?._id
          : undefined;
    return this.insights.costInsights(bid ? new Types.ObjectId(String(bid)) : undefined);
  }
  /* ---------- finance ---------- */
  async summary(p, g, q) {
    const to = q.to ?? istDate();
    const from = q.from ?? `${to.slice(0, 7)}-01`;
    if (g === "PARTNER") {
      return {
        scope: "partner",
        ...partnerSafe(await this.metrics.money({ partnerId: p.partnerId }, from, to)),
        invoices: await this.db.m.Invoice.find({ partnerId: p.partnerId }).sort({ createdAt: -1 }).lean(),
      };
    }
    if (g === "BRANCH")
      return { scope: "branch", ...(await this.metrics.kpis({ branchId: p.actingBranchId ?? p.branchId }, from, to)) };
    const total = await this.metrics.kpis({}, from, to);
    const branches = await this.db.m.Branch.find({ status: { $in: ["ACTIVE", "PAUSED", "DEACTIVATED"] } }).lean();
    const byBranch = [];
    for (const b of branches)
      byBranch.push({ branch: b.code, city: b.city, ...(await this.metrics.kpis({ branchId: b._id }, from, to)) });
    const partners = await this.db.m.Partner.find({}).lean();
    const byPartner = [];
    for (const x of partners)
      byPartner.push({ partner: x.code, name: x.name, ...(await this.metrics.money({ partnerId: x._id }, from, to)) });
    const byDay = await this.db.m.LedgerEntry.aggregate([
      { $match: { date: { $gte: from, $lte: to } } },
      {
        $group: {
          _id: "$date",
          revenue: { $sum: { $cond: [{ $gt: ["$amountPaise", 0] }, "$amountPaise", 0] } },
          cost: { $sum: { $cond: [{ $lt: ["$amountPaise", 0] }, "$amountPaise", 0] } },
        },
      },
      { $sort: { _id: 1 } },
    ]);
    const accruals = await this.db.m.LedgerEntry.aggregate([
      {
        $match: {
          date: { $gte: from, $lte: to },
          kind: { $in: ["COST_SALARY_AGENT", "COST_INCENTIVE"] },
          agentId: { $ne: null },
        },
      },
      { $group: { _id: "$agentId", t: { $sum: "$amountPaise" } } },
    ]);
    const names = new Map(
      (
        await this.db.m.Employee.find({ _id: { $in: accruals.map((a) => a._id) } })
          .select("name code")
          .lean()
      ).map((e) => [String(e._id), e]),
    );
    return {
      scope: "company",
      from,
      to,
      total,
      byBranch,
      byPartner,
      byDay: byDay.map((d) => ({
        date: d._id,
        revenuePaise: d.revenue,
        costPaise: -d.cost,
        marginPaise: d.revenue + d.cost,
      })),
      agentPay: accruals.map((a) => ({
        agent: names.get(String(a._id))?.name,
        code: names.get(String(a._id))?.code,
        accruedPaise: -a.t,
        basis: "ESTIMATE",
      })),
    };
  }
  async ledgerList(p, g, q) {
    const f = {};
    if (g === "PARTNER") Object.assign(f, { partnerId: p.partnerId, kind: { $not: /^COST_/ } });
    else if (g === "BRANCH") f.branchId = p.actingBranchId ?? p.branchId;
    else {
      if (q.branchId) f.branchId = (await this.db.m.Branch.findOne(idOr(q.branchId)).lean())?._id;
      if (q.partnerId) f.partnerId = (await this.db.m.Partner.findOne(idOr(q.partnerId)).lean())?._id;
    }
    if (q.kind && !(g === "PARTNER" && q.kind.startsWith("COST_"))) f.kind = q.kind;
    if (q.from || q.to) f.date = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
    return paginate(this.db.m.LedgerEntry, f, q, ["date", "amountPaise", "kind", "createdAt"]);
  }
  async ledgerCsv(p, g, q, res) {
    const f = { date: { $gte: q.from ?? addDays(istDate(), -30), $lte: q.to ?? istDate() } };
    if (g === "PARTNER") Object.assign(f, { partnerId: p.partnerId, kind: { $not: /^COST_/ } });
    const rows = await this.db.m.LedgerEntry.find(f).sort({ date: 1 }).limit(50000).lean();
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", "attachment; filename=ledger.csv");
    res.send(
      toCsv(
        rows.map((r) => ({
          date: r.date,
          kind: r.kind,
          amountRupees: (r.amountPaise / 100).toFixed(2),
          basis: r.basis,
          branchId: r.branchId,
          partnerId: r.partnerId,
          refType: r.refType,
          refId: r.refId,
          reason: r.reason,
        })),
      ),
    );
  }
  async adjust(p, b) {
    const branch = await this.db.m.Branch.findOne(idOr(b.branchId)).lean();
    if (!branch) throw new AppError("NOT_FOUND", "Branch not found.");
    const partner = b.partnerId ? await this.db.m.Partner.findOne(idOr(b.partnerId)).lean() : null;
    await this.ledger.entry({
      date: b.date,
      branchId: branch._id,
      partnerId: partner?._id,
      kind: "ADJUSTMENT",
      amountPaise: b.amountPaise,
      basis: "ACTUAL",
      createdBy: p.userId,
      reason: b.reason,
    });
    await this.audit.log(p, {
      action: "finance.adjust",
      object: { kind: "ledger", id: String(branch._id), code: branch.code },
      branchId: branch._id,
      after: { amountPaise: b.amountPaise, date: b.date },
      reason: b.reason,
      category: "FINANCE",
    });
    return { ok: true };
  }
  async invoices(p, g) {
    if (g === "BRANCH") throw forbidden("Invoices are company level.");
    const f = g === "PARTNER" ? { partnerId: p.partnerId } : {};
    const items = await this.db.m.Invoice.find(f).sort({ createdAt: -1 }).lean();
    const partners = new Map(
      (await this.db.m.Partner.find({}).select("code name").lean()).map((x) => [String(x._id), x]),
    );
    return { items: items.map((i) => ({ ...i, id: String(i._id), partner: partners.get(String(i.partnerId)) })) };
  }
  /** Monthly invoice per partner: lines from the ledger, penalties credited, COD remittance. */
  async generate(p, b) {
    const r = await this.insights.generateInvoices(b.month, b.partnerId);
    await this.audit.log(p, {
      action: "invoice.generate",
      object: { kind: "invoice", id: b.month },
      after: { invoices: r.generated.length },
      category: "FINANCE",
    });
    return r;
  }
  async invoiceFile(p, g, id, res) {
    const inv = await this.db.m.Invoice.findOne(idOr(id)).lean();
    if (!inv || (g === "PARTNER" && String(inv.partnerId) !== p.partnerId) || g === "BRANCH")
      throw new AppError("NOT_FOUND", "Invoice not found.");
    res.setHeader("Content-Type", "application/pdf");
    res.send(await this.storage.get(inv.pdfKey ?? `invoices/${inv.code}.pdf`));
  }
  async patchInvoice(p, id, b) {
    const inv = await this.db.m.Invoice.findOne(idOr(id)).lean();
    if (!inv) throw new AppError("NOT_FOUND", "Invoice not found.");
    await this.db.m.Invoice.updateOne({ _id: inv._id }, { $set: { status: b.status } });
    await this.audit.log(p, {
      action: "invoice.status",
      object: { kind: "invoice", id: String(inv._id), code: inv.code },
      before: { status: inv.status },
      after: { status: b.status },
      category: "FINANCE",
    });
    return { status: b.status };
  }
  /** Partner reconciliation: handovers, deliveries with proofs, COD collected and remitted, invoices, penalties. */
  async recon(p, g, q) {
    const pid = g === "PARTNER" ? p.partnerId : q.partnerId;
    if (!pid) throw new AppError("VALIDATION_FAILED", "Choose a partner.");
    const to = q.to ?? istDate();
    const from = q.from ?? addDays(to, -29);
    const start = S.istToUtc(from, "00:00");
    const [manifests, delivered, cod, rto, penalties, invoices] = await Promise.all([
      this.db.m.Manifest.find({ partnerId: pid, submittedAt: { $gte: start } })
        .select("code expectedCount receivedCount missingCount unexpectedCount status submittedAt")
        .sort({ submittedAt: -1 })
        .limit(100)
        .lean(),
      this.db.m.Parcel.countDocuments({ partnerId: pid, status: "DELIVERED", deliveredAt: { $gte: start } }),
      this.db.m.CodCollection.aggregate([
        { $match: { partnerId: new Types.ObjectId(pid), date: { $gte: from, $lte: to } } },
        { $group: { _id: "$mode", t: { $sum: "$amountPaise" }, n: { $sum: 1 } } },
      ]),
      this.db.m.Parcel.countDocuments({ partnerId: pid, status: "RTO_HANDED_OVER", closedAt: { $gte: start } }),
      this.db.m.LedgerEntry.aggregate([
        { $match: { partnerId: new Types.ObjectId(pid), kind: "SLA_PENALTY", date: { $gte: from, $lte: to } } },
        { $group: { _id: null, t: { $sum: "$amountPaise" }, n: { $sum: 1 } } },
      ]),
      this.db.m.Invoice.find({ partnerId: pid }).sort({ createdAt: -1 }).limit(12).lean(),
    ]);
    return {
      from,
      to,
      manifests,
      delivered,
      codCollected: cod,
      rtoHandedOver: rto,
      penaltiesCreditedPaise: -(penalties[0]?.t ?? 0),
      penaltiesCount: penalties[0]?.n ?? 0,
      invoices,
    };
  }
  /* ---------- reports ---------- */
  async reports(p, g, q) {
    const f = await this.scope.filter(p, g, "incident");
    if (q.kind && !(g === "PARTNER" && q.kind.startsWith("COST_"))) f.kind = q.kind;
    return paginate(
      this.db.m.Report,
      f,
      { page: Number(q.page ?? 1), pageSize: 25, sort: "-date" },
      ["date"],
      "-sections",
    );
  }
  async report(p, g, id) {
    const r = await this.db.m.Report.findById(id).lean();
    if (r?.branchId) await this.scope.assertIn(p, g, "incident", r, "Report");
    if (!r) throw new AppError("NOT_FOUND", "Report not found.");
    return r;
  }
  async generateReport(p, g, q) {
    const bid = g === "BRANCH" || p.actingBranchId ? (p.actingBranchId ?? p.branchId) : q.branchId;
    const b = await this.db.m.Branch.findOne(idOr(bid ?? "")).lean();
    if (!b) throw new AppError("VALIDATION_FAILED", "Choose a branch.");
    return this.insights.dailyReport(b, q.date ?? istDate());
  }
}
