import { cityOf, counterKey, decisionCode, istDate } from "@saarvyn/shared";
import { createHash } from "node:crypto";
import { AuditService, CounterService, DB, LocalDiskStorage, OutboxService } from "../../common/core.js";
import { AppError } from "../../common/errors.js";
import { RealtimeService } from "../realtime/realtime.js";
/** Records every SIE output as an ai_decision with its gzipped planning snapshot so it can be replayed (08 §1). */
export class DecisionsService {
  static {
    this.inject = [DB, CounterService, LocalDiskStorage, AuditService, OutboxService, RealtimeService];
  }
  constructor(db, counters, storage, audit, outbox, rt) {
    this.db = db;
    this.counters = counters;
    this.storage = storage;
    this.audit = audit;
    this.outbox = outbox;
    this.rt = rt;
    this.undoHandlers = new Map();
  }
  registerUndo(kind, fn) {
    this.undoHandlers.set(kind, fn);
  }
  async record(r, session) {
    let city = "ALL";
    if (r.branchId) {
      const b = await this.db.m.Branch.findById(r.branchId).select("code").lean();
      if (b) city = cityOf(b.code);
    }
    const today = istDate();
    const seq = await this.counters.next(counterKey.decision(today, city));
    const code = decisionCode(today, city, seq);
    const json = JSON.stringify(r.request ?? {});
    const snapshotKey = `snapshots/${code}.json.gz`;
    await this.storage.putJsonGz(snapshotKey, r.request ?? {});
    const trimmed = json.length > 20000 ? { trimmed: true, size: json.length } : r.request;
    const resp = JSON.stringify(r.envelope.decision ?? {});
    const [doc] = await this.db.m.AiDecision.create(
      [
        {
          code,
          capability: r.capability,
          branchId: r.branchId ?? undefined,
          date: r.date,
          trigger: r.trigger,
          title: r.title,
          snapshotKey,
          snapshotHash: createHash("sha256").update(json).digest("hex"),
          request: trimmed,
          response:
            resp.length > 200_000
              ? { trimmed: true, size: resp.length, summary: summarise(r.envelope.decision) }
              : r.envelope.decision,
          modelVersions: r.envelope.modelVersions ?? {},
          fallbackUsed: !!r.envelope.fallbackUsed,
          latencyMs: r.envelope.latencyMs ?? 0,
          applied: r.applied,
          appliedAt: r.applied ? new Date() : undefined,
          undoUntil: r.undoUntil ?? undefined,
          before: {
            ...(typeof r.before === "object" && r.before ? r.before : {}),
            ...(r.undoKind ? { undoKind: r.undoKind } : {}),
          },
          affected: r.affected ?? [],
          explanation: r.envelope.explanation ?? "",
          guardrailErrors: r.guardrailErrors ?? [],
          isDemo: !!r.isDemo,
        },
      ],
      { session },
    );
    if (r.applied) {
      await this.outbox.emit(
        {
          type: "ai.decision.applied",
          aggregate: { kind: "ai_decision", id: String(doc._id), code },
          branchId: r.branchId ?? undefined,
          data: { capability: r.capability, title: r.title, undoUntil: r.undoUntil?.toISOString() },
        },
        session,
      );
    }
    return doc;
  }
  async patch(id, set, session) {
    await this.db.m.AiDecision.updateOne({ _id: id }, { $set: set }, { session });
  }
  /** 04 §14: undo restores the recorded `before` state, writes an audit log and cancels held emails. */
  async undo(id, by) {
    const d = await this.db.m.AiDecision.findOne(/^[a-f0-9]{24}$/i.test(String(id)) ? { _id: id } : { code: id });
    if (!d) throw new AppError("NOT_FOUND", "Decision not found.");
    if (d.undoneAt) throw new AppError("CONFLICT", "This decision was already undone.");
    if (!d.undoUntil || d.undoUntil.getTime() < Date.now())
      throw new AppError("CONFLICT", "The undo window for this decision has closed.");
    const kind = (d.before ?? {}).undoKind ?? d.capability;
    const handler = this.undoHandlers.get(kind);
    if (!handler) throw new AppError("CONFLICT", "This decision cannot be undone.");
    const result = await this.db.tx(async (s) => {
      const fresh = await this.db.m.AiDecision.findOneAndUpdate(
        { _id: d._id, undoneAt: null },
        { $set: { undoneAt: new Date(), undoneBy: by.userId } },
        { new: true, session: s },
      );
      if (!fresh) throw new AppError("CONFLICT", "This decision was already undone.");
      const r = await handler(fresh, by, s);
      await this.db.m.EmailOutbox.updateMany(
        { causedByDecisionId: d._id, status: "QUEUED" },
        { $set: { status: "CANCELLED" } },
        { session: s },
      );
      await this.audit.log(
        by,
        {
          action: "aiDecision.undo",
          object: { kind: "ai_decision", id: String(d._id), code: d.code },
          branchId: d.branchId,
          before: { applied: true },
          after: { undone: true, restored: r.restored },
        },
        s,
      );
      await this.outbox.emit(
        {
          type: "ai.decision.undone",
          aggregate: { kind: "ai_decision", id: String(d._id), code: d.code },
          branchId: d.branchId,
          actor: by,
          data: { capability: d.capability },
        },
        s,
      );
      return r;
    });
    this.rt.emit(d.branchId ? [`branch:${d.branchId}`, "company"] : "company", "ai.decision", {
      type: "ai.decision",
      id: String(d._id),
      patch: { undoneAt: new Date().toISOString() },
    });
    return { decision: d.code, ...result };
  }
  /** Every prediction used in a decision is logged for evaluation (08 §5.7). */
  async logPredictions(rows) {
    if (!rows.length) return;
    await this.db.m.AiPrediction.insertMany(
      rows.map((r) => ({ ...r, modelVersion: r.modelVersion ?? "fallback", predictedAt: new Date() })),
      { ordered: false },
    );
  }
  async resolvePredictions(subjectId, target, actual) {
    await this.db.m.AiPrediction.updateMany(
      { "subject.id": subjectId, target, resolvedAt: null },
      { $set: { actual, resolvedAt: new Date() } },
    );
  }
}
function summarise(d) {
  if (!d || typeof d !== "object") return {};
  const out = {};
  for (const [k, v] of Object.entries(d))
    out[k] = Array.isArray(v) ? `${v.length} items` : typeof v === "object" ? "object" : v;
  return out;
}
