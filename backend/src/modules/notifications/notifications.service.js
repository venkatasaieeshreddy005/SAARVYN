import nodemailer from "nodemailer";
import { config } from "../../config.js";
import { DB } from "../../common/core.js";
import { signGuest } from "../../common/crypto.js";
import { logger } from "../../common/logger.js";
import { RealtimeService } from "../realtime/realtime.js";
import { renderEmail } from "./templates.js";
export class NotificationsService {
  static {
    this.inject = [DB, RealtimeService];
  }
  constructor(db, rt) {
    this.db = db;
    this.rt = rt;
    this.transporter = null;
  }
  /** Queues an email in email_outbox; AI caused customer emails pass sendAfter = now + 15 min and the decision id. */
  async email(to, template, data, o = {}) {
    const category = template === "daily_branch_report" ? "REPORT" : "TRANSACTIONAL";
    const [doc] = await this.db.m.EmailOutbox.create(
      [
        {
          to,
          template,
          data,
          sendAfter: o.sendAfter ?? new Date(),
          status: "QUEUED",
          causedByDecisionId: o.decisionId,
          parcelId: o.parcelId,
          category,
          isDemo: !!o.isDemo,
        },
      ],
      { session: o.session },
    );
    return doc;
  }
  /** Undo cancels any email that has not been sent yet (04 §14). */
  async cancelForDecision(decisionId, session) {
    const r = await this.db.m.EmailOutbox.updateMany(
      { causedByDecisionId: decisionId, status: "QUEUED" },
      { $set: { status: "CANCELLED" } },
      { session },
    );
    return r.modifiedCount;
  }
  mailer() {
    if (!this.transporter) {
      const c = config();
      this.transporter = nodemailer.createTransport({
        host: c.SMTP_HOST,
        port: c.SMTP_PORT,
        secure: c.SMTP_PORT === 465,
        auth: c.SMTP_USER ? { user: c.SMTP_USER, pass: c.SMTP_PASS } : undefined,
        tls: { rejectUnauthorized: c.NODE_ENV === "production" },
      });
    }
    return this.transporter;
  }
  setTransport(t) {
    this.transporter = t;
  }
  /** email.dispatch (every 10 s): sends due rows; 5 tries then FAILED. */
  async dispatchDue(limit = 50) {
    let sent = 0;
    let failed = 0;
    for (let i = 0; i < limit; i++) {
      const row = await this.db.m.EmailOutbox.findOneAndUpdate(
        { status: "QUEUED", sendAfter: { $lte: new Date() }, attempts: { $lt: 5 } },
        { $inc: { attempts: 1 } },
        { sort: { sendAfter: 1 }, new: true },
      );
      if (!row) break;
      try {
        const r = await renderEmail(row.template, row.data ?? {});
        const info = await this.mailer().sendMail({
          from: config().EMAIL_FROM,
          to: row.to,
          subject: r.subject,
          html: r.html,
          text: r.text,
          headers: r.unsubscribeUrl
            ? { "List-Unsubscribe": `<${r.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
            : undefined,
        });
        await this.db.m.EmailOutbox.updateOne(
          { _id: row._id },
          { $set: { status: "SENT", sentAt: new Date(), messageId: info.messageId } },
        );
        sent++;
      } catch (e) {
        const final = row.attempts >= 5;
        await this.db.m.EmailOutbox.updateOne(
          { _id: row._id },
          {
            $set: {
              lastError: e.message.slice(0, 300),
              status: final ? "FAILED" : "QUEUED",
              sendAfter: new Date(Date.now() + 60_000 * row.attempts),
            },
          },
        );
        failed++;
        logger.warn({ template: row.template, err: e.message }, "email send failed");
        if (e.code === "ECONNREFUSED") break;
      }
    }
    return { sent, failed };
  }
  /** In app notification + realtime push to the user's room. */
  async inApp(userIds, n, session) {
    const uniq = [...new Set(userIds.map(String))];
    if (!uniq.length) return;
    const docs = await this.db.m.Notification.create(
      uniq.map((userId) => ({
        userId,
        kind: n.kind,
        title: n.title,
        body: n.body,
        link: n.link,
        severity: n.severity ?? "LOW",
      })),
      { session, ordered: true },
    );
    for (const d of docs)
      this.rt.emit(`user:${d.userId}`, "notification", {
        type: "notification",
        id: String(d._id),
        patch: { title: d.title, kind: d.kind, link: d.link, severity: d.severity },
      });
  }
  /** Managers of a branch, plus Super Admin and Ops Admins when the branch has no manager or severity is high. */
  async recipientsForBranch(branchId, includeAdmins = false) {
    const ids = [];
    if (branchId) {
      const b = await this.db.m.Branch.findById(branchId).select("managerUserId").lean();
      if (b?.managerUserId) ids.push(String(b.managerUserId));
      if (!b?.managerUserId) includeAdmins = true;
    }
    if (includeAdmins) {
      const admins = await this.db.m.User.find({ role: { $in: ["SUPER_ADMIN", "OPS_ADMIN"] }, status: "ACTIVE" })
        .select("_id")
        .lean();
      ids.push(...admins.map((a) => String(a._id)));
    }
    return ids;
  }
  async notifyBranch(branchId, n, includeAdmins = false) {
    await this.inApp(await this.recipientsForBranch(branchId, includeAdmins), n);
  }
}
/** Builds a guest link for a parcel (04 §13). */
export function guestLink(parcelId, customerId, tokenVersion, scope = ["view", "schedule", "otp"]) {
  const token = signGuest({
    p: String(parcelId),
    c: String(customerId),
    exp: Math.floor(Date.now() / 1000) + 7 * 86400,
    s: scope,
    tv: tokenVersion,
  });
  return `${config().WEB_ORIGIN}/g/${token}`;
}
