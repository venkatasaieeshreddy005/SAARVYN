/**
 * Customer feedback. After a delivery the customer gets an email with a link (valid 3 days) to five questions, each
 * rated with 1 to 5 stars. Managers and admins see the results: averages per question, per agent and over time.
 */
import { FEEDBACK_LINK_DAYS, FEEDBACK_QUESTIONS } from "@saarvyn/shared";
import { z } from "zod";
import { Types } from "mongoose";
import { DB, ScopeService } from "../../common/core.js";
import { randomToken, sha256 } from "../../common/crypto.js";
import { AppError, forbidden } from "../../common/errors.js";
import { config } from "../../config.js";

const KEYS = FEEDBACK_QUESTIONS.map((q) => q.key);
const star = z.number().int().min(1).max(5);
export const feedbackBody = z
  .object({
    ratings: z.object(Object.fromEntries(KEYS.map((k) => [k, star]))).strict(),
    comment: z.string().trim().max(500).optional(),
  })
  .strict();
export const feedbackSummaryQuery = z.object({
  branchId: z.string().optional(),
  days: z.coerce.number().int().min(1).max(365).default(30),
});

/** Creates the feedback request for a delivered parcel and emails the link (used right after delivery). */
export async function requestFeedback(db, notify, parcel, agentId, opts = {}) {
  const token = randomToken(24);
  const delivered = opts.deliveredAt ?? new Date();
  await db.m.Feedback.create(
    [
      {
        parcelId: parcel._id,
        parcelCode: parcel.code,
        customerId: parcel.customerId,
        agentId,
        branchId: parcel.branchId,
        partnerId: parcel.partnerId,
        tokenHash: sha256(token),
        expiresAt: new Date(delivered.getTime() + FEEDBACK_LINK_DAYS * 86400_000),
        deliveredAt: delivered,
        onTime: opts.onTime,
        isDemo: !!parcel.isDemo,
      },
    ],
    { session: opts.session },
  );
  if (opts.email === false) return token;
  const c = await db.m.Customer.findById(parcel.customerId)
    .session(opts.session ?? null)
    .lean();
  if (!c || c.status === "DELETED") return token;
  const agent = agentId ? await db.m.Employee.findById(agentId).select("name").lean() : null;
  await notify.email(
    c.email,
    "feedback_request",
    {
      parcelCode: parcel.code,
      agentFirstName: agent?.name?.split(" ")[0],
      link: `${config().WEB_ORIGIN}/feedback/${token}`,
    },
    { session: opts.session, parcelId: parcel._id, isDemo: !!parcel.isDemo },
  );
  return token;
}

export class FeedbackService {
  static {
    this.inject = [DB, ScopeService];
  }
  constructor(db, scope) {
    this.db = db;
    this.scope = scope;
  }

  async byToken(token) {
    const f = await this.db.m.Feedback.findOne({ tokenHash: sha256(String(token)) }).lean();
    if (!f) throw new AppError("NOT_FOUND", "This feedback link is not valid.");
    return f;
  }

  /** What the public feedback page shows (no personal data beyond the agent's first name). */
  async view(token) {
    const f = await this.byToken(token);
    const agent = f.agentId ? await this.db.m.Employee.findById(f.agentId).select("name").lean() : null;
    return {
      parcelCode: f.parcelCode,
      agentFirstName: agent?.name?.split(" ")[0] ?? null,
      deliveredAt: f.deliveredAt,
      expiresAt: f.expiresAt,
      expired: f.expiresAt < new Date(),
      submitted: !!f.submittedAt,
      ratings: f.ratings ?? null,
      questions: FEEDBACK_QUESTIONS,
    };
  }

  async submit(token, body) {
    const f = await this.byToken(token);
    if (f.submittedAt) throw new AppError("CONFLICT", "Thank you, your feedback is already in.");
    if (f.expiresAt < new Date())
      throw new AppError("CONFLICT", "This link has expired. Feedback can be given within 3 days of delivery.");
    await this.db.m.Feedback.updateOne(
      { _id: f._id, submittedAt: null },
      { $set: { ratings: body.ratings, comment: body.comment || undefined, submittedAt: new Date() } },
    );
    return { thanks: true };
  }

  /** Summary for the manager (own branch) or admins (one branch or all): averages, per agent, per day, comments. */
  async summary(p, g, q) {
    const match = { submittedAt: { $gte: new Date(Date.now() - q.days * 86400_000) } };
    const sent = { deliveredAt: { $gte: new Date(Date.now() - q.days * 86400_000) } };
    const own = this.scope.branchOf(p);
    let branchId = null;
    if (g !== "ALL" || p.actingBranchId) {
      if (!own) throw forbidden();
      branchId = own;
    } else if (q.branchId) {
      const b = await this.db.m.Branch.findOne(
        Types.ObjectId.isValid(q.branchId) ? { _id: q.branchId } : { code: q.branchId },
      )
        .select("_id")
        .lean();
      if (!b) throw new AppError("NOT_FOUND", "Branch not found.");
      branchId = String(b._id);
    }
    if (branchId) {
      match.branchId = new Types.ObjectId(branchId);
      sent.branchId = new Types.ObjectId(branchId);
    }
    const avgOf = Object.fromEntries(KEYS.map((k) => [k, { $avg: `$ratings.${k}` }]));
    const [totals, requested, byAgent, byDay, byBranch, recent] = await Promise.all([
      this.db.m.Feedback.aggregate([{ $match: match }, { $group: { _id: null, n: { $sum: 1 }, ...avgOf } }]),
      this.db.m.Feedback.countDocuments(sent),
      this.db.m.Feedback.aggregate([
        { $match: match },
        { $group: { _id: "$agentId", n: { $sum: 1 }, ...avgOf } },
        { $sort: { overall: -1 } },
      ]),
      this.db.m.Feedback.aggregate([
        { $match: match },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$submittedAt", timezone: "Asia/Kolkata" } },
            n: { $sum: 1 },
            overall: { $avg: "$ratings.overall" },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      branchId
        ? []
        : this.db.m.Feedback.aggregate([
            { $match: match },
            { $group: { _id: "$branchId", n: { $sum: 1 }, overall: { $avg: "$ratings.overall" } } },
          ]),
      this.db.m.Feedback.find({ ...match, comment: { $nin: [null, ""] } })
        .sort({ submittedAt: -1 })
        .limit(12)
        .select("parcelCode agentId ratings.overall comment submittedAt")
        .lean(),
    ]);
    const ids = [...new Set([...byAgent.map((a) => String(a._id)), ...recent.map((r) => String(r.agentId))])].filter(
      (x) => x !== "null",
    );
    const emps = await this.db.m.Employee.find({ _id: { $in: ids } })
      .select("name code branchId")
      .lean();
    const branches = await this.db.m.Branch.find({ _id: { $in: byBranch.map((x) => x._id) } })
      .select("code city")
      .lean();
    const name = (id) => emps.find((e) => String(e._id) === String(id))?.name ?? "Agent";
    const r1 = (v) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
    const t = totals[0];
    return {
      days: q.days,
      responses: t?.n ?? 0,
      requested,
      responseRate: requested ? (t?.n ?? 0) / requested : null,
      averages: Object.fromEntries(KEYS.map((k) => [k, r1(t?.[k])])),
      questions: FEEDBACK_QUESTIONS,
      byAgent: byAgent
        .filter((a) => a._id)
        .map((a) => ({
          agentId: String(a._id),
          name: name(a._id),
          code: emps.find((e) => String(e._id) === String(a._id))?.code,
          responses: a.n,
          ...Object.fromEntries(KEYS.map((k) => [k, r1(a[k])])),
        })),
      byDay: byDay.map((d) => ({ date: d._id, responses: d.n, overall: r1(d.overall) })),
      byBranch: byBranch.map((x) => {
        const b = branches.find((y) => String(y._id) === String(x._id));
        return { branch: b?.code ?? "—", city: b?.city, responses: x.n, overall: r1(x.overall) };
      }),
      comments: recent.map((r) => ({
        parcelCode: r.parcelCode,
        agent: name(r.agentId),
        overall: r.ratings?.overall,
        comment: r.comment,
        at: r.submittedAt,
      })),
    };
  }
}

export class FeedbackController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [FeedbackService];
  }
  static {
    this.classMeta = { tags: ["feedback"] };
  }
  static {
    this.routes = [
      {
        method: "get",
        path: "public/feedback/:token",
        handler: "view",
        meta: { public: true, rate: { name: "feedback", limit: 30, windowSec: 60, by: "ip" } },
        args: [{ kind: "param", name: "token" }],
      },
      {
        method: "post",
        path: "public/feedback/:token",
        handler: "submit",
        status: 200,
        meta: { public: true, rate: { name: "feedback", limit: 30, windowSec: 60, by: "ip" } },
        args: [
          { kind: "param", name: "token" },
          { kind: "zbody", schema: feedbackBody },
        ],
      },
      {
        method: "get",
        path: "feedback/summary",
        handler: "summary",
        meta: { perm: ["reports.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zquery", schema: feedbackSummaryQuery }],
      },
    ];
  }
  constructor(svc) {
    this.svc = svc;
  }
  view(token) {
    return this.svc.view(token);
  }
  submit(token, body) {
    return this.svc.submit(token, body);
  }
  summary(p, g, q) {
    return this.svc.summary(p, g, q);
  }
}
