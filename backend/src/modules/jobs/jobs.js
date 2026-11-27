import { addDays, istDate, istMinutes } from "@saarvyn/shared";
import { Queue, Worker } from "bullmq";
import { config } from "../../config.js";
import { DB, LocalDiskStorage } from "../../common/core.js";
import { logger } from "../../common/logger.js";
import { SYSTEM } from "../../common/principal.js";
import { newRedis, redis, withLock } from "../../common/redis.js";
import { AiOpsService } from "../ai/ai.js";
import { InsightsService } from "../analytics/analytics.js";
import { MetricsService } from "../analytics/metrics.service.js";

import { DispatchService } from "../dispatch/dispatch.service.js";
import { LedgerService } from "../finance/ledger.service.js";
import { IncidentsCore } from "../parcels/parcels.js";
import { NotificationsService } from "../notifications/notifications.service.js";

import { SchedulingService } from "../scheduling/scheduling.service.js";
import { ensureRoster } from "../scheduling/zones.js";
import { WebhooksService } from "../webhooks/webhooks.js";
import { ShiftStartService } from "../delivery/shift-start.js";
import { IntakeService } from "../warehouse/intake.js";
import { CustomersService } from "../customers/customers.js";
/** 07 §2 scheduled jobs (BullMQ job schedulers, timezone Asia/Kolkata). */
export const SCHEDULE = [
  { name: "metrics.rollup", pattern: "30 0 * * *" },
  { name: "ledger.dailyAccruals", pattern: "5 0 * * *" },
  { name: "ai.trainingExport", pattern: "45 0 * * *" },
  { name: "ai.retrain", pattern: "0 1 * * *" },
  { name: "ai.anomalies", pattern: "50 0 * * *" },
  { name: "dispatch.provisional", pattern: "0 6 * * *" },
  { name: "attendance.markAbsent", pattern: "30 8 * * *" },
  { name: "dispatch.final", pattern: "45 8 * * *" },
  { name: "ai.riskCheck", pattern: "*/15 9-22 * * *" },
  { name: "slots.plan", pattern: "0 18 * * *" },
  { name: "slots.publish", every: 60_000 },
  { name: "email.dispatch", every: 10_000 },
  { name: "webhooks.deliver", every: 15_000 },
  { name: "slots.autoAssign", pattern: "0 22 * * *" },
  { name: "slots.close", pattern: "15 22 * * *" },
  { name: "reports.daily", pattern: "30 23 * * *" },
  { name: "ai.partnerMonitor", pattern: "*/10 * * * *" },
  { name: "otp.expire", pattern: "5 0 * * *" },
  { name: "invoices.monthly", pattern: "0 2 1 * *" },
  { name: "privacy.retention", pattern: "15 2 * * *" },
  { name: "roster.autofill", pattern: "20 0 * * *" },
  // 23:00 day close: shifts still open end; undelivered parcels go back to slot choice as missed parcels.
  // Repeats every 15 minutes until midnight in case a run is missed.
  { name: "shift.close", pattern: "*/15 23 * * *" },
  // Expected against received parcels per partner: a big gap opens an incident for the manager.
  { name: "arrivals.check", pattern: "30 21 * * *" },
];
export class JobsService {
  static {
    this.inject = [
      DB,
      SchedulingService,
      DispatchService,
      MetricsService,
      LedgerService,
      AiOpsService,
      InsightsService,
      WebhooksService,
      NotificationsService,
      IncidentsCore,
      LocalDiskStorage,
      CustomersService,
      ShiftStartService,
      IntakeService,
    ];
  }
  constructor(
    db,
    scheduling,
    dispatch,
    metrics,
    ledger,
    ai,
    insights,
    webhooks,
    notify,
    incidents,
    storage,
    customers,
    shiftStart,
    intake,
  ) {
    this.shiftStart = shiftStart;
    this.intake = intake;
    this.db = db;
    this.scheduling = scheduling;
    this.dispatch = dispatch;
    this.metrics = metrics;
    this.ledger = ledger;
    this.ai = ai;
    this.insights = insights;
    this.webhooks = webhooks;
    this.notify = notify;
    this.incidents = incidents;
    this.storage = storage;
    this.customers = customers;
    this.queue = null;
    this.worker = null;
    this.quick = [];
    this.handlers = new Map();
    const tomorrow = () => addDays(istDate(), 1);
    const perBranch = (fn) => async () => {
      const out = {};
      for (const b of await this.activeBranches()) out[b.code] = await this.locked(`${b.code}`, () => fn(b));
      return out;
    };
    this.handlers.set("shift.close", () => this.shiftStart.closeDay());
    this.handlers.set("arrivals.check", () => this.intake.checkMismatch());
    this.handlers.set("metrics.rollup", () => this.metrics.rollup(addDays(istDate(), -1)));
    this.handlers.set("ledger.dailyAccruals", () => this.ledger.dailyAccruals(addDays(istDate(), -1)));
    this.handlers.set("ai.trainingExport", () => this.trainingExport());
    this.handlers.set("ai.retrain", () =>
      this.ai.retrain(["AI-01", "AI-02", "AI-03", "AI-04", "AI-05", "AI-06", "AI-18"], "SCHEDULE"),
    );
    this.handlers.set("ai.anomalies", () => this.ai.anomalies(addDays(istDate(), -1)));
    this.handlers.set(
      "dispatch.provisional",
      perBranch((b) => this.dispatch.run(b, istDate(), "PROVISIONAL", "SCHEDULE", SYSTEM)),
    );
    this.handlers.set(
      "attendance.markAbsent",
      perBranch((b) => this.markAbsent(b._id)),
    );
    this.handlers.set(
      "dispatch.final",
      perBranch((b) => this.dispatch.run(b, istDate(), "FINAL", "SCHEDULE", SYSTEM)),
    );
    this.handlers.set(
      "ai.riskCheck",
      perBranch((b) => this.ai.riskCheck(b)),
    );
    this.handlers.set(
      "slots.plan",
      perBranch((b) => this.scheduling.runPlan(b, tomorrow(), "SCHEDULE", SYSTEM)),
    );
    this.handlers.set("slots.publish", () => this.scheduling.publishDue());
    // Every day of the next week has agents rostered (copied from the same weekday last week); managers adjust it.
    this.handlers.set(
      "roster.autofill",
      perBranch(async (b) => {
        let added = 0;
        for (let i = 0; i <= 7; i++) added += await ensureRoster(this.db, b, addDays(istDate(), i));
        return { added };
      }),
    );
    this.handlers.set("email.dispatch", () => this.notify.dispatchDue());
    this.handlers.set("webhooks.deliver", () => this.webhooks.deliverDue());
    this.handlers.set(
      "slots.autoAssign",
      perBranch((b) => this.scheduling.autoAssign(b, tomorrow())),
    );
    this.handlers.set(
      "slots.close",
      perBranch((b) => this.scheduling.close(b, tomorrow())),
    );
    this.handlers.set(
      "reports.daily",
      perBranch(async (b) => {
        const r = await this.insights.dailyReport(b, istDate());
        await this.insights.emailDailyReport(b, r.toObject());
        return r.title;
      }),
    );
    this.handlers.set("ai.partnerMonitor", () => this.ai.partnerMonitor());
    this.handlers.set(
      "otp.expire",
      async () =>
        (await this.db.m.Parcel.updateMany({ "otp.expiresAt": { $lt: new Date() } }, { $unset: { otp: "" } }))
          .modifiedCount,
    );
    this.handlers.set("invoices.monthly", async () => {
      const prev = addDays(`${istDate().slice(0, 7)}-01`, -1).slice(0, 7);
      await this.ledger.closeMonth(prev);
      return this.insights.generateInvoices(prev);
    });
    this.handlers.set("privacy.retention", () => this.retention());
  }
  async activeBranches() {
    return this.db.m.Branch.find({ status: "ACTIVE" }).lean();
  }
  async locked(key, fn) {
    return withLock(key, 600, fn);
  }
  /** Runs a job now with a Redis lock per (job, date) and a job_runs row; 3 retries then a HIGH incident. */
  async run(name, opts = {}) {
    const fn = this.handlers.get(name);
    if (!fn) throw new Error(`unknown job ${name}`);
    const frequent = ["slots.publish", "email.dispatch", "webhooks.deliver"].includes(name);
    const lockKey = `job:${name}:${frequent ? Math.floor(Date.now() / 10_000) : istDate() + ":" + istMinutes()}`;
    const started = new Date();
    const run = frequent
      ? null
      : await this.db.m.JobRun.create({ name, scheduledFor: started, startedAt: started, status: "RUNNING", lockKey });
    try {
      const out = await withLock(opts.force ? `${lockKey}:${Date.now()}` : lockKey, 900, fn);
      if (run)
        await this.db.m.JobRun.updateOne(
          { _id: run._id },
          {
            $set: {
              status: out === "LOCKED" ? "SKIPPED" : "OK",
              finishedAt: new Date(),
              durationMs: Date.now() - started.getTime(),
            },
          },
        );
      return out;
    } catch (e) {
      if (run)
        await this.db.m.JobRun.updateOne(
          { _id: run._id },
          {
            $set: {
              status: "FAILED",
              finishedAt: new Date(),
              error: e.message.slice(0, 500),
              durationMs: Date.now() - started.getTime(),
            },
          },
        );
      throw e;
    }
  }
  async markAbsent(branchId) {
    const date = istDate();
    const shifts = await this.db.m.Shift.find({ branchId, date, status: "ROSTERED", template: "MORNING" }).lean();
    let n = 0;
    for (const s of shifts) {
      const a = await this.db.m.Attendance.findOne({ agentId: s.agentId, date }).lean();
      if (a?.checkInAt || a?.status === "LEAVE") continue;
      await this.db.m.Attendance.updateOne(
        { agentId: s.agentId, date },
        { $set: { status: "ABSENT", branchId } },
        { upsert: true },
      );
      n++;
    }
    if (n)
      await this.notify.notifyBranch(branchId, {
        kind: "ALERT",
        title: `${n} agents did not check in by 08:30. Final dispatch will recover their stops.`,
        link: "/branch/dispatch",
        severity: "HIGH",
      });
    return n;
  }
  /** Writes finished outcomes for training (the demo also keeps the datagen parquet). */
  async trainingExport() {
    const date = addDays(istDate(), -1);
    const attempts = await this.db.m.DeliveryAttempt.find({
      finishedAt: { $gte: new Date(`${date}T00:00:00+05:30`), $lt: new Date(`${istDate()}T00:00:00+05:30`) },
    }).lean();
    const key = `training/${date}/attempts.json`;
    await this.storage.put(
      key,
      Buffer.from(
        JSON.stringify(
          attempts.map((a) => ({
            agentId: String(a.agentId),
            outcome: a.outcome,
            failureReason: a.failureReason,
            serviceMinutes: a.serviceMinutes,
            window: a.window,
            attemptNo: a.attemptNo,
            distanceMeters: a.distanceMeters,
          })),
        ),
      ),
    );
    return { key, rows: attempts.length };
  }
  /** 12 §4 retention: proofs 180 days, customer data 2 years after last parcel (auto erasure). */
  async retention() {
    const cutoff = new Date(Date.now() - 2 * 365 * 86400_000);
    const stale = await this.db.m.Customer.find({
      status: { $in: ["UNCLAIMED", "ACTIVE"] },
      isDemo: false,
      updatedAt: { $lt: cutoff },
    })
      .select("_id")
      .limit(500)
      .lean();
    let erased = 0;
    for (const c of stale) {
      const recent = await this.db.m.Parcel.exists({ customerId: c._id, updatedAt: { $gte: cutoff } });
      if (!recent) {
        await this.customers.erase(String(c._id)).catch(() => undefined);
        erased++;
      }
    }
    const proofs = await this.db.m.DeliveryAttempt.updateMany(
      { finishedAt: { $lt: new Date(Date.now() - 180 * 86400_000) }, "photoKeys.0": { $exists: true } },
      { $set: { photoKeys: [] } },
    );
    return { erased, proofsCleared: proofs.modifiedCount };
  }
  async onModuleInit() {
    const c = config();
    if (c.NODE_ENV === "test") return;
    const connection = newRedis();
    this.queue = new Queue("saarvyn-jobs", { connection });
    if (c.RUN_SCHEDULERS) {
      for (const s of SCHEDULE) {
        try {
          await this.queue.upsertJobScheduler(
            s.name,
            s.pattern ? { pattern: s.pattern, tz: "Asia/Kolkata" } : { every: s.every },
            {
              name: s.name,
              opts: {
                removeOnComplete: 100,
                removeOnFail: 200,
                attempts: 3,
                backoff: { type: "exponential", delay: 30_000 },
              },
            },
          );
        } catch (e) {
          logger.warn({ err: e.message, job: s.name }, "could not register job scheduler");
        }
      }
    }
    // Fill rosters soon after start, so no day of the next week plans with zero agents. It waits until the demo seed
    // (a separate container on a fresh install) has finished, so the two never write the same days at once.
    if (c.RUN_SCHEDULERS) {
      const fill = async (tries = 0) => {
        const seeding = await redis()
          .exists("sar:demo:seeding")
          .catch(() => 0);
        const seeded = await this.db.m.User.exists({ username: "owner.admin" }).catch(() => null);
        if (c.DEMO_MODE && (seeding || !seeded) && tries < 60)
          return void setTimeout(() => void fill(tries + 1), 15_000);
        await this.run("roster.autofill").catch(() => undefined);
      };
      setTimeout(() => void fill(), 5000);
    }
    if (c.RUN_WORKER) {
      this.worker = new Worker("saarvyn-jobs", async (job) => this.run(job.name), {
        connection: newRedis(),
        concurrency: 4,
      });
      this.worker.on("failed", (job, err) => {
        logger.error({ job: job?.name, err: err.message }, "job failed");
        if (job && job.attemptsMade >= 3)
          void this.incidents
            .open({
              type: "ANOMALY",
              severity: "HIGH",
              note: `Job ${job.name} failed 3 times: ${err.message}`,
              by: SYSTEM,
            })
            .catch(() => undefined);
      });
    }
  }
  async onModuleDestroy() {
    for (const t of this.quick) clearInterval(t);
    await this.worker?.close().catch(() => undefined);
    await this.queue?.close().catch(() => undefined);
  }
}
