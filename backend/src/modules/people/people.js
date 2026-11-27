import * as S from "@saarvyn/shared";
import { ROLE_LABEL, SHIFT_TEMPLATE_TIMES, addDays, cityOf, counterKey, istDate, staffCode } from "@saarvyn/shared";
import { config } from "../../config.js";
import { AuditService, CounterService, DB, OutboxService, ScopeService } from "../../common/core.js";

import { AppError, forbidden } from "../../common/errors.js";
import { isOid, mustFind, sid } from "../../common/util.js";
import { geo } from "../../db/schemas.js";
import { AuthService } from "../identity/auth.service.js";

import { NotificationsService } from "../notifications/notifications.service.js";
import { SieClient } from "../ai/sie.client.js";
import { DecisionsService } from "../ai/decisions.service.js";
const LETTER = {
  DELIVERY_AGENT: "A",
  WAREHOUSE_OPERATOR: "W",
  BRANCH_MANAGER: "M",
  SUPPORT_EXECUTIVE: "S",
  OPS_ADMIN: "O",
};
export class PeopleService {
  static {
    this.inject = [DB, AuditService, CounterService, NotificationsService, AuthService, OutboxService, ScopeService];
  }
  constructor(db, audit, counters, notify, auth, outbox, scope) {
    this.db = db;
    this.audit = audit;
    this.counters = counters;
    this.notify = notify;
    this.auth = auth;
    this.outbox = outbox;
    this.scope = scope;
  }
  async branchFor(idOrCode) {
    return mustFind(this.db.m.Branch, idOrCode, "Branch");
  }
  async uniqueUsername(email) {
    const base =
      email
        .split("@")[0]
        .toLowerCase()
        .replace(/[^a-z0-9.]/g, "")
        .slice(0, 30) || "user";
    let u = base;
    for (let i = 1; await this.db.m.User.exists({ username: u }); i++) u = `${base}${i}`;
    return u;
  }
  /** Creates an INVITED user + employee and sends a 72 h set password link (D-19). */
  async invite(by, input) {
    if (await this.db.m.User.exists({ email: input.email }))
      throw new AppError("CONFLICT", "An account with this email already exists.", {
        fieldErrors: { email: ["Already in use"] },
      });
    const branch = input.branchId ? await this.branchFor(input.branchId) : null;
    if (["BRANCH_MANAGER", "WAREHOUSE_OPERATOR", "DELIVERY_AGENT"].includes(input.role) && !branch)
      throw new AppError("VALIDATION_FAILED", "Choose a branch.", { fieldErrors: { branchId: ["Required"] } });
    if (input.role === "DELIVERY_AGENT" && !input.vehicle)
      throw new AppError("VALIDATION_FAILED", "Agents need a vehicle.", { fieldErrors: { vehicle: ["Required"] } });
    const city = branch ? cityOf(branch.code) : "HQ";
    const letter = LETTER[input.role] ?? "E";
    const seq = await this.counters.next(counterKey.employee(city, letter));
    const code = staffCode(city, letter, seq);
    const username = await this.uniqueUsername(input.email);
    const initials = input.name
      .split(/\s+/)
      .map((x) => x[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    const { user, emp } = await this.db.tx(async (s) => {
      const [user] = await this.db.m.User.create(
        [
          {
            username,
            name: input.name,
            email: input.email,
            phone: input.phone,
            role: input.role,
            status: "INVITED",
            branchId: branch?._id,
          },
        ],
        { session: s },
      );
      const [emp] = await this.db.m.Employee.create(
        [
          {
            code,
            userId: user._id,
            name: input.name,
            role: input.role,
            branchId: branch?._id,
            phone: input.phone,
            email: input.email,
            vehicle: input.vehicle,
            homeBase: input.homeBase ? geo(input.homeBase.lat, input.homeBase.lng) : undefined,
            emergencyContact: input.emergencyContact,
            salaryMonthlyPaise:
              input.salaryMonthlyPaise ??
              (input.role === "DELIVERY_AGENT" ? 1_850_000 : input.role === "WAREHOUSE_OPERATOR" ? 1_600_000 : 0),
            photoInitials: initials,
          },
        ],
        { session: s },
      );
      await this.db.m.User.updateOne({ _id: user._id }, { $set: { employeeId: emp._id } }, { session: s });
      await this.audit.log(
        by,
        {
          action: `employee.create`,
          object: { kind: "employee", id: String(emp._id), code },
          branchId: branch?._id,
          after: { role: input.role, email: S.maskEmail(input.email) },
          category: "PERMISSION",
        },
        s,
      );
      return { user, emp };
    });
    // A new agent is rostered at once (morning shift, today and the next 6 days) so they can be assigned straight away.
    if (input.role === "DELIVERY_AGENT" && branch) {
      const rows = [];
      for (let i = 0; i < 7; i++)
        rows.push({
          branchId: branch._id,
          agentId: emp._id,
          date: S.addDays(S.istDate(), i),
          template: "MORNING",
          ...S.SHIFT_TEMPLATE_TIMES.MORNING,
          source: "AI_SUGGESTION",
          status: "ROSTERED",
          isDemo: !!branch.isDemo,
        });
      await this.db.m.Shift.insertMany(rows, { ordered: false }).catch(() => undefined);
    }
    const token = await this.auth.issueToken("INVITE", user._id, 72 * 3600_000);
    await this.notify.email(input.email, "employee_invite", {
      firstName: input.name.split(" ")[0],
      roleLabel: ROLE_LABEL[input.role],
      branch: branch?.city,
      invitedBy: by.name,
      link: `${config().WEB_ORIGIN}/invite/${token}`,
    });
    return { userId: String(user._id), employeeId: String(emp._id), code, username, status: "INVITED" };
  }
  async resendInvite(by, userId) {
    const u = await this.db.m.User.findById(userId);
    if (!u) throw new AppError("NOT_FOUND", "User not found.");
    if (u.status !== "INVITED") throw new AppError("CONFLICT", "This person has already set a password.");
    const token = await this.auth.issueToken("INVITE", u._id, 72 * 3600_000);
    const b = u.branchId ? await this.db.m.Branch.findById(u.branchId).select("city").lean() : null;
    await this.notify.email(u.email, u.role === "PARTNER_USER" ? "partner_user_invite" : "employee_invite", {
      firstName: u.name.split(" ")[0],
      roleLabel: ROLE_LABEL[u.role],
      branch: b?.city,
      invitedBy: by.name,
      link: `${config().WEB_ORIGIN}/invite/${token}`,
    });
    await this.audit.log(by, { action: "user.resendInvite", object: { kind: "user", id: String(u._id) } });
    return { resent: true };
  }
  /* ---------- managers (D-15, D-16, 04 §11) ---------- */
  async managers() {
    const users = await this.db.m.User.find({ role: "BRANCH_MANAGER" }).sort({ name: 1 }).lean();
    const branches = await this.db.m.Branch.find({ _id: { $in: users.map((u) => u.branchId).filter(Boolean) } })
      .select("code city managerUserId")
      .lean();
    const bm = new Map(branches.map((b) => [String(b._id), b]));
    return {
      items: users.map((u) => ({
        userId: String(u._id),
        employeeId: sid(u.employeeId),
        name: u.name,
        email: u.email,
        phone: u.phone ? S.maskPhone(u.phone) : undefined,
        status: u.status,
        branch: u.branchId
          ? { id: String(u.branchId), code: bm.get(String(u.branchId))?.code, city: bm.get(String(u.branchId))?.city }
          : null,
        isCurrentManager: u.branchId ? String(bm.get(String(u.branchId))?.managerUserId) === String(u._id) : false,
        lastLoginAt: u.lastLoginAt,
      })),
    };
  }
  async vacate(by, branchId, mode, moveToBranchId, session) {
    const b = await this.db.m.Branch.findById(branchId).session(session);
    if (!b?.managerUserId) return;
    if (!mode)
      throw new AppError("CONFLICT", `${b.city} already has a manager. Choose to deactivate or move them.`, {
        requires: "replaceExisting",
      });
    const current = b.managerUserId;
    if (mode === "DEACTIVATE") {
      await this.db.m.User.updateOne(
        { _id: current },
        { $set: { status: "DEACTIVATED" }, $unset: { branchId: "" }, $inc: { tokenVersion: 1 } },
        { session },
      );
      await this.db.m.Employee.updateOne({ userId: current }, { $set: { status: "INACTIVE" } }, { session });
      await this.db.m.Session.updateMany(
        { userId: current, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: "MANAGER_REPLACED" } },
        { session },
      );
    } else {
      if (!moveToBranchId) throw new AppError("VALIDATION_FAILED", "Choose the branch to move the current manager to.");
      const target = await mustFind(this.db.m.Branch, moveToBranchId, "Branch");
      if (target.managerUserId) throw new AppError("CONFLICT", `${target.city} already has a manager.`);
      await this.db.m.Branch.updateOne({ _id: target._id }, { $set: { managerUserId: current } }, { session });
      await this.db.m.User.updateOne(
        { _id: current },
        { $set: { branchId: target._id }, $inc: { tokenVersion: 1 } },
        { session },
      );
      await this.db.m.Employee.updateOne({ userId: current }, { $set: { branchId: target._id } }, { session });
    }
    await this.db.m.Branch.updateOne({ _id: b._id }, { $unset: { managerUserId: "" } }, { session });
    await this.audit.log(
      by,
      {
        action: mode === "DEACTIVATE" ? "manager.deactivate" : "manager.transfer",
        object: { kind: "user", id: String(current) },
        branchId: b._id,
        reason: "Replaced by a new manager",
        category: "PERMISSION",
      },
      session,
    );
  }
  async inviteManager(by, body) {
    const branch = await this.branchFor(body.branchId);
    if (branch.managerUserId) {
      await this.db.tx((s) => this.vacate(by, branch._id, body.replaceExisting, body.moveToBranchId, s));
    }
    const r = await this.invite(by, {
      name: body.name,
      email: body.email,
      phone: body.phone,
      role: "BRANCH_MANAGER",
      branchId: String(branch._id),
    });
    await this.db.m.Branch.updateOne({ _id: branch._id }, { $set: { managerUserId: r.userId } });
    await this.outbox.emit({
      type: "manager.changed",
      aggregate: { kind: "branch", id: String(branch._id), code: branch.code },
      branchId: branch._id,
      actor: by,
      data: { managerUserId: r.userId },
    });
    return r;
  }
  /** Transfer: target must have no manager (or replace chosen); source becomes managerless ("Acting manager: you"). */
  async transferManager(by, userId, body) {
    const u = await this.db.m.User.findById(userId);
    if (!u || u.role !== "BRANCH_MANAGER") throw new AppError("NOT_FOUND", "Manager not found.");
    const target = await this.branchFor(body.toBranchId);
    if (u.branchId && String(u.branchId) === String(target._id))
      throw new AppError("CONFLICT", "This manager already runs that branch.");
    await this.db.tx(async (s) => {
      if (target.managerUserId) await this.vacate(by, target._id, body.replaceExisting, body.moveToBranchId, s);
      if (u.branchId)
        await this.db.m.Branch.updateOne(
          { _id: u.branchId, managerUserId: u._id },
          { $unset: { managerUserId: "" } },
          { session: s },
        );
      await this.db.m.Branch.updateOne({ _id: target._id }, { $set: { managerUserId: u._id } }, { session: s });
      await this.db.m.User.updateOne(
        { _id: u._id },
        { $set: { branchId: target._id }, $inc: { tokenVersion: 1 } },
        { session: s },
      );
      await this.db.m.Employee.updateOne({ userId: u._id }, { $set: { branchId: target._id } }, { session: s });
      await this.db.m.Session.updateMany(
        { userId: u._id, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: "TRANSFERRED" } },
        { session: s },
      );
      await this.audit.log(
        by,
        {
          action: "manager.transfer",
          object: { kind: "user", id: String(u._id) },
          branchId: target._id,
          before: { branchId: sid(u.branchId) },
          after: { branchId: String(target._id) },
          category: "PERMISSION",
        },
        s,
      );
      await this.outbox.emit(
        {
          type: "manager.changed",
          aggregate: { kind: "branch", id: String(target._id), code: target.code },
          branchId: target._id,
          actor: by,
          data: { managerUserId: String(u._id), fromBranchId: sid(u.branchId) },
        },
        s,
      );
    });
    return { transferred: true, fromBranchId: sid(u.branchId), toBranchId: String(target._id) };
  }
  async deactivateManager(by, userId) {
    const u = await this.db.m.User.findById(userId);
    if (!u || u.role !== "BRANCH_MANAGER") throw new AppError("NOT_FOUND", "Manager not found.");
    await this.db.tx(async (s) => {
      if (u.branchId)
        await this.db.m.Branch.updateOne(
          { _id: u.branchId, managerUserId: u._id },
          { $unset: { managerUserId: "" } },
          { session: s },
        );
      await this.db.m.User.updateOne(
        { _id: u._id },
        { $set: { status: "DEACTIVATED" }, $inc: { tokenVersion: 1 } },
        { session: s },
      );
      await this.db.m.Employee.updateOne({ userId: u._id }, { $set: { status: "INACTIVE" } }, { session: s });
      await this.db.m.Session.updateMany(
        { userId: u._id, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: "DEACTIVATED" } },
        { session: s },
      );
      await this.audit.log(
        by,
        {
          action: "manager.deactivate",
          object: { kind: "user", id: String(u._id) },
          branchId: u.branchId,
          category: "PERMISSION",
        },
        s,
      );
    });
    return { deactivated: true, branchManagerless: !!u.branchId };
  }
  /* ---------- employees ---------- */
  async employees(p, grant, q) {
    const f = await this.scope.filter(p, grant, "employee");
    if (grant === "BRANCH")
      f.role = {
        $in: ["WAREHOUSE_OPERATOR", "DELIVERY_AGENT", ...(p.role === "BRANCH_MANAGER" ? [] : ["BRANCH_MANAGER"])],
      };
    if (q.branchId && grant === "ALL")
      f.branchId = isOid(q.branchId) ? q.branchId : (await this.branchFor(q.branchId))._id;
    if (q.role) f.role = q.role;
    if (q.status) f.status = q.status;
    if (q.q) f.name = { $regex: q.q.replace(/[^\w\s]/g, ""), $options: "i" };
    const items = await this.db.m.Employee.find(f).sort({ code: 1 }).lean();
    const users = await this.db.m.User.find({ _id: { $in: items.map((e) => e.userId) } })
      .select("status username lastLoginAt")
      .lean();
    const um = new Map(users.map((u) => [String(u._id), u]));
    const today = istDate();
    const att = await this.db.m.Attendance.find({ agentId: { $in: items.map((e) => e._id) }, date: today }).lean();
    const am = new Map(att.map((a) => [String(a.agentId), a]));
    return {
      items: items.map((e) => ({
        ...e,
        id: String(e._id),
        phone: S.maskPhone(e.phone),
        email: e.email ? S.maskEmail(e.email) : undefined,
        userStatus: um.get(String(e.userId))?.status,
        username: um.get(String(e.userId))?.username,
        lastLoginAt: um.get(String(e.userId))?.lastLoginAt,
        today: am.get(String(e._id))?.status ?? null,
        consent: e.locationConsent?.granted ?? false,
      })),
    };
  }
  async employee(p, grant, id) {
    const e = await mustFind(this.db.m.Employee, id, "Employee");
    await this.scope.assertIn(p, grant, "employee", e, "Employee");
    if (grant === "BRANCH" && !["WAREHOUSE_OPERATOR", "DELIVERY_AGENT"].includes(e.role)) throw forbidden();
    return e;
  }
  async patchEmployee(by, grant, id, body) {
    const e = await this.employee(by, grant, id);
    const set = { ...body };
    if (body.homeBase) set.homeBase = geo(body.homeBase.lat, body.homeBase.lng);
    await this.db.m.Employee.updateOne({ _id: e._id }, { $set: set });
    if (body.name || body.phone)
      await this.db.m.User.updateOne(
        { _id: e.userId },
        { $set: { ...(body.name ? { name: body.name } : {}), ...(body.phone ? { phone: body.phone } : {}) } },
      );
    await this.audit.log(by, {
      action: "employee.edit",
      object: { kind: "employee", id: String(e._id), code: e.code },
      branchId: e.branchId,
      before: { vehicle: e.vehicle, salaryMonthlyPaise: e.salaryMonthlyPaise },
      after: { ...body, phone: body.phone ? S.maskPhone(body.phone) : undefined },
    });
    return this.db.m.Employee.findById(e._id).lean();
  }
  /** "Deactivate agent Kiran Reddy? 12 parcels assigned for tomorrow will return to the dispatch board." */
  async deactivateEmployee(by, grant, id) {
    const e = await this.employee(by, grant, id);
    let released = 0;
    await this.db.tx(async (s) => {
      await this.db.m.Employee.updateOne({ _id: e._id }, { $set: { status: "INACTIVE" } }, { session: s });
      await this.db.m.User.updateOne(
        { _id: e.userId },
        { $set: { status: "DEACTIVATED" }, $inc: { tokenVersion: 1 } },
        { session: s },
      );
      await this.db.m.Session.updateMany(
        { userId: e.userId, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: "DEACTIVATED" } },
        { session: s },
      );
      if (e.role === "DELIVERY_AGENT") {
        const today = istDate();
        await this.db.m.Shift.updateMany(
          { agentId: e._id, date: { $gte: today } },
          { $set: { status: "CANCELLED" } },
          { session: s },
        );
        const asg = await this.db.m.Assignment.find({ agentId: e._id, status: "ACTIVE", date: { $gte: today } })
          .session(s)
          .lean();
        for (const a of asg) {
          const parcel = a.parcelId ? await this.db.m.Parcel.findById(a.parcelId).session(s).lean() : null;
          if (parcel && parcel.status === "ASSIGNED") {
            await this.db.m.Assignment.updateOne({ _id: a._id }, { $set: { status: "CANCELLED" } }, { session: s });
            await this.db.m.Parcel.updateOne(
              { _id: parcel._id },
              { $set: { status: "SCHEDULED" }, $unset: { assignmentId: "" } },
              { session: s },
            );
            await this.db.m.ParcelEvent.create(
              [
                {
                  parcelId: parcel._id,
                  type: "parcel.unassigned",
                  from: "ASSIGNED",
                  to: "SCHEDULED",
                  at: new Date(),
                  actor: { kind: "USER", userId: by.userId, role: by.role, name: by.name },
                  data: { reason: "Agent deactivated" },
                },
              ],
              { session: s },
            );
            released++;
          }
        }
      }
      await this.audit.log(
        by,
        {
          action: "employee.deactivate",
          object: { kind: "employee", id: String(e._id), code: e.code },
          branchId: e.branchId,
          after: { releasedParcels: released },
          category: "PERMISSION",
        },
        s,
      );
    });
    return { deactivated: true, releasedParcels: released };
  }
  async impactOfDeactivation(p, grant, id) {
    const e = await this.employee(p, grant, id);
    const n = await this.db.m.Assignment.countDocuments({
      agentId: e._id,
      status: "ACTIVE",
      date: { $gte: istDate() },
    });
    return { name: e.name, assignedParcels: n };
  }
  async resetPassword(by, grant, id) {
    const e = await this.employee(by, grant, id);
    const u = await this.db.m.User.findById(e.userId);
    if (!u) throw new AppError("NOT_FOUND", "User not found.");
    const token = await this.auth.issueToken("RESET", u._id, 3600_000);
    await this.notify.email(u.email, "password_reset", { link: `${config().WEB_ORIGIN}/reset/${token}` });
    await this.audit.log(by, {
      action: "employee.resetPassword",
      object: { kind: "employee", id: String(e._id), code: e.code },
      branchId: e.branchId,
      category: "PERMISSION",
    });
    return { sent: true };
  }
  /* ---------- shifts, attendance, leave ---------- */
  async shifts(p, grant, q) {
    const branchId = await this.resolveBranch(p, grant, q.branchId);
    const agents = await this.db.m.Employee.find({ branchId, role: "DELIVERY_AGENT", status: "ACTIVE" })
      .sort({ code: 1 })
      .lean();
    const [shifts, leave, attendance] = await Promise.all([
      this.db.m.Shift.find({ branchId, date: { $gte: q.from, $lte: q.to } }).lean(),
      this.db.m.LeaveRequest.find({ branchId, from: { $lte: q.to }, to: { $gte: q.from } }).lean(),
      this.db.m.Attendance.find({ branchId, date: { $gte: q.from, $lte: q.to } }).lean(),
    ]);
    return {
      agents: agents.map((a) => ({ id: String(a._id), code: a.code, name: a.name, vehicle: a.vehicle?.type })),
      shifts,
      leave,
      attendance,
    };
  }
  async resolveBranch(p, grant, branchId) {
    if (grant === "ALL" && !p.actingBranchId) {
      if (!branchId)
        throw new AppError("VALIDATION_FAILED", "Choose a branch.", { fieldErrors: { branchId: ["Required"] } });
      return (await this.branchFor(branchId))._id;
    }
    const own = this.scope.branchOf(p);
    if (!own) throw forbidden();
    if (branchId && branchId !== own) {
      const b = await this.branchFor(branchId);
      if (String(b._id) !== own) throw forbidden("That branch is outside your scope.");
    }
    return (await this.branchFor(own))._id;
  }
  async bulkShifts(by, grant, body, source = "MANAGER") {
    const branchId = await this.resolveBranch(by, grant, body.branchId);
    let changed = 0;
    for (const s of body.shifts) {
      const agent = await mustFind(this.db.m.Employee, s.agentId, "Agent");
      if (String(agent.branchId) !== String(branchId))
        throw new AppError("VALIDATION_FAILED", `${agent.name} is not in this branch.`);
      if (s.cancel) {
        await this.db.m.Shift.updateOne({ agentId: agent._id, date: s.date }, { $set: { status: "CANCELLED" } });
      } else {
        const t =
          s.template === "CUSTOM"
            ? { start: s.start ?? "09:00", end: s.end ?? "18:00" }
            : SHIFT_TEMPLATE_TIMES[s.template];
        await this.db.m.Shift.updateOne(
          { agentId: agent._id, date: s.date },
          { $set: { branchId, template: s.template, start: t.start, end: t.end, source, status: "ROSTERED" } },
          { upsert: true },
        );
      }
      changed++;
    }
    await this.audit.log(by, {
      action: "shift.bulk",
      object: { kind: "branch", id: String(branchId) },
      branchId,
      after: { changed, source },
    });
    return { changed };
  }
  async attendance(p, grant, q) {
    const branchId = await this.resolveBranch(p, grant, q.branchId);
    const date = q.date ?? istDate();
    const agents = await this.db.m.Employee.find({ branchId, role: "DELIVERY_AGENT" }).lean();
    const rows = await this.db.m.Attendance.find({ branchId, date }).lean();
    const shifts = await this.db.m.Shift.find({ branchId, date, status: "ROSTERED" }).lean();
    const rm = new Map(rows.map((r) => [String(r.agentId), r]));
    const sm = new Map(shifts.map((s) => [String(s.agentId), s]));
    return {
      date,
      items: agents.map((a) => ({
        agent: { id: String(a._id), code: a.code, name: a.name },
        shift: sm.get(String(a._id)) ?? null,
        attendance: rm.get(String(a._id)) ?? null,
      })),
    };
  }
  async correctAttendance(by, grant, id, body) {
    const a = await this.db.m.Attendance.findById(id).lean();
    if (!a) throw new AppError("NOT_FOUND", "Attendance record not found.");
    await this.scope.assertIn(by, grant, "employee", a, "Attendance record");
    await this.db.m.Attendance.updateOne(
      { _id: a._id },
      {
        $set: {
          status: body.status,
          correctedBy: by.userId,
          correctionReason: body.reason,
          ...(body.checkInAt ? { checkInAt: new Date(body.checkInAt) } : {}),
        },
      },
    );
    await this.audit.log(by, {
      action: "attendance.correct",
      object: { kind: "attendance", id: String(a._id) },
      branchId: a.branchId,
      before: { status: a.status },
      after: { status: body.status },
      reason: body.reason,
    });
    return this.db.m.Attendance.findById(a._id).lean();
  }
  async leaveRequests(p, grant, q) {
    const f =
      p.role === "DELIVERY_AGENT" || p.role === "WAREHOUSE_OPERATOR"
        ? { agentId: p.employeeId }
        : await this.scope.filter(p, grant, "employee");
    if (q.status) f.status = q.status;
    const items = await this.db.m.LeaveRequest.find(f).sort({ createdAt: -1 }).limit(200).lean();
    const emps = await this.db.m.Employee.find({ _id: { $in: items.map((i) => i.agentId) } })
      .select("name code")
      .lean();
    const em = new Map(emps.map((e) => [String(e._id), e]));
    return { items: items.map((i) => ({ ...i, agent: em.get(String(i.agentId)) })) };
  }
  async requestLeave(p, body) {
    const e = await this.db.m.Employee.findById(p.employeeId).lean();
    if (!e) throw forbidden();
    const [l] = await this.db.m.LeaveRequest.create([
      { agentId: e._id, branchId: e.branchId, ...body, status: "PENDING" },
    ]);
    await this.notify.notifyBranch(e.branchId, {
      kind: "INFO",
      title: `${e.name} requested leave ${body.from} to ${body.to}`,
      link: "/branch/shifts",
    });
    return l.toObject();
  }
  async decideLeave(by, grant, id, body) {
    const l = await this.db.m.LeaveRequest.findById(id).lean();
    if (!l) throw new AppError("NOT_FOUND", "Leave request not found.");
    await this.scope.assertIn(by, grant, "employee", l, "Leave request");
    if (l.status !== "PENDING") throw new AppError("CONFLICT", "This request was already decided.");
    await this.db.tx(async (s) => {
      await this.db.m.LeaveRequest.updateOne(
        { _id: l._id },
        { $set: { status: body.decision, decidedBy: by.userId, decisionNote: body.note } },
        { session: s },
      );
      if (body.decision === "APPROVED") {
        for (let d = l.from; d <= l.to; d = addDays(d, 1)) {
          await this.db.m.Shift.updateOne(
            { agentId: l.agentId, date: d },
            { $set: { status: "CANCELLED" } },
            { session: s },
          );
          await this.db.m.Attendance.updateOne(
            { agentId: l.agentId, date: d },
            { $set: { status: "LEAVE", branchId: l.branchId } },
            { upsert: true, session: s },
          );
        }
      }
      await this.audit.log(
        by,
        {
          action: "leave.decide",
          object: { kind: "leave", id: String(l._id) },
          branchId: l.branchId,
          after: { status: body.decision },
          reason: body.note,
        },
        s,
      );
    });
    const agentUser = await this.db.m.Employee.findById(l.agentId).select("userId").lean();
    if (agentUser?.userId)
      await this.notify.inApp([agentUser.userId], {
        kind: "INFO",
        title: `Leave ${body.decision === "APPROVED" ? "approved" : "rejected"}`,
        link: "/agent/me",
      });
    return { status: body.decision };
  }
  async availability(p, body) {
    const e = await this.db.m.Employee.findById(p.employeeId).lean();
    if (!e) throw forbidden();
    const [r] = await this.db.m.AvailabilityReport.create([
      {
        agentId: e._id,
        branchId: e.branchId,
        kind: body.kind,
        from: new Date(body.from),
        to: body.to ? new Date(body.to) : undefined,
        note: body.note,
      },
    ]);
    await this.notify.notifyBranch(e.branchId, {
      kind: "ALERT",
      title: `${e.name}: ${body.kind.toLowerCase().replace(/_/g, " ")}`,
      body: body.note,
      link: "/branch/agents",
      severity: body.kind === "VEHICLE_PROBLEM" ? "HIGH" : "MEDIUM",
    });
    if (body.kind === "VEHICLE_PROBLEM") {
      await this.outbox.emit({
        type: "agent.absent",
        aggregate: { kind: "employee", id: String(e._id), code: e.code },
        branchId: e.branchId,
        actor: p,
        data: { kind: body.kind },
      });
    }
    return r.toObject();
  }
  async listAvailability(p, grant) {
    const f = await this.scope.filter(p, grant, "employee");
    return { items: await this.db.m.AvailabilityReport.find(f).sort({ createdAt: -1 }).limit(100).lean() };
  }
}
export class PeopleController {
  static {
    this.prefix = "";
  }
  static {
    this.inject = [PeopleService, DB, SieClient, DecisionsService];
  }
  static {
    this.classMeta = { tags: ["people"] };
  }
  static {
    this.routes = [
      { method: "get", path: "managers", handler: "managers", meta: { perm: ["manager.manage"] }, args: [] },
      {
        method: "post",
        path: "managers/invite",
        handler: "inviteManager",
        meta: { perm: ["manager.manage"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.inviteManagerBody }],
      },
      {
        method: "post",
        path: "managers/:userId/resend-invite",
        handler: "resend",
        status: 200,
        meta: { perm: ["manager.manage"] },
        args: [{ kind: "me" }, { kind: "param", name: "userId" }],
      },
      {
        method: "post",
        path: "managers/:userId/transfer",
        handler: "transfer",
        status: 200,
        meta: { perm: ["manager.manage"], reauth: "manager.transfer" },
        args: [{ kind: "me" }, { kind: "param", name: "userId" }, { kind: "zbody", schema: S.transferManagerBody }],
      },
      {
        method: "post",
        path: "managers/:userId/deactivate",
        handler: "deactivateManager",
        status: 200,
        meta: { perm: ["manager.manage"], reauth: "manager.deactivate" },
        args: [{ kind: "me" }, { kind: "param", name: "userId" }],
      },
      {
        method: "get",
        path: "employees",
        handler: "employees",
        meta: { perm: ["employee.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "post",
        path: "employees",
        handler: "createEmployee",
        meta: { perm: ["employee.create"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.createEmployeeBody }],
      },
      {
        method: "get",
        path: "employees/:id",
        handler: "employee",
        meta: { perm: ["employee.view"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "get",
        path: "employees/:id/deactivation-impact",
        handler: "impact",
        meta: { perm: ["employee.edit"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "patch",
        path: "employees/:id",
        handler: "patch",
        meta: { perm: ["employee.edit"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.patchEmployeeBody },
        ],
      },
      {
        method: "post",
        path: "employees/:id/deactivate",
        handler: "deactivate",
        status: 200,
        meta: { perm: ["employee.edit"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      {
        method: "post",
        path: "employees/:id/reset-password",
        handler: "reset",
        status: 200,
        meta: { perm: ["employee.resetPassword"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "id" }],
      },
      { method: "get", path: "ops-admins", handler: "opsAdmins", meta: { perm: ["opsAdmin.manage"] }, args: [] },
      {
        method: "post",
        path: "ops-admins",
        handler: "createOps",
        meta: { perm: ["opsAdmin.manage"], reauth: "opsAdmin.create", idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.createOpsAdminBody }],
      },
      {
        method: "get",
        path: "shifts",
        handler: "shifts",
        meta: { perm: ["shift.manage"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zquery", schema: S.shiftsQuery }],
      },
      {
        method: "put",
        path: "shifts/bulk",
        handler: "bulk",
        meta: { perm: ["shift.manage"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.shiftsBulkBody }],
      },
      {
        method: "post",
        path: "shifts/suggest",
        handler: "suggest",
        status: 200,
        meta: { perm: ["shift.manage"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "zbody", schema: S.shiftSuggestBody }],
      },
      {
        method: "post",
        path: "shifts/suggest/:decisionId/apply",
        handler: "apply",
        status: 200,
        meta: { perm: ["shift.manage"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "param", name: "decisionId" }],
      },
      {
        method: "get",
        path: "attendance",
        handler: "attendance",
        meta: { perm: ["attendance.correct"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "patch",
        path: "attendance/:id",
        handler: "correct",
        meta: { perm: ["attendance.correct"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.attendanceCorrectionBody },
        ],
      },
      {
        method: "get",
        path: "leave-requests",
        handler: "leave",
        meta: { perm: ["leave.approve", "leave.request"] },
        args: [{ kind: "me" }, { kind: "grant" }, { kind: "query" }],
      },
      {
        method: "post",
        path: "leave-requests",
        handler: "requestLeave",
        meta: { perm: ["leave.request"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.leaveRequestBody }],
      },
      {
        method: "post",
        path: "leave-requests/:id/decide",
        handler: "decide",
        status: 200,
        meta: { perm: ["leave.approve"] },
        args: [
          { kind: "me" },
          { kind: "grant" },
          { kind: "param", name: "id" },
          { kind: "zbody", schema: S.leaveDecisionBody },
        ],
      },
      {
        method: "post",
        path: "availability-reports",
        handler: "availability",
        meta: { perm: ["leave.request"], idempotent: { required: false } },
        args: [{ kind: "me" }, { kind: "zbody", schema: S.availabilityReportBody }],
      },
      {
        method: "get",
        path: "availability-reports",
        handler: "listAvailability",
        meta: { perm: ["shift.manage"] },
        args: [{ kind: "me" }, { kind: "grant" }],
      },
    ];
  }
  constructor(svc, db, sie, decisions) {
    this.svc = svc;
    this.db = db;
    this.sie = sie;
    this.decisions = decisions;
  }
  managers() {
    return this.svc.managers();
  }
  inviteManager(p, b) {
    return this.svc.inviteManager(p, b);
  }
  resend(p, id) {
    return this.svc.resendInvite(p, id);
  }
  transfer(p, id, b) {
    return this.svc.transferManager(p, id, b);
  }
  deactivateManager(p, id) {
    return this.svc.deactivateManager(p, id);
  }
  employees(p, g, q) {
    return this.svc.employees(p, g, q);
  }
  async createEmployee(p, g, b) {
    const settings = await this.db.m.Settings.findById("company").lean();
    const toggles = { ...S.DEFAULT_PERMISSION_TOGGLES, ...(settings?.permissionToggles ?? {}) };
    if (b.role === "OPS_ADMIN") throw forbidden("Use Ops Admins to create an Ops Admin.");
    if (b.role === "SUPPORT_EXECUTIVE" && !S.can(p.role, "employee.createSupport", toggles))
      throw forbidden("You cannot create support executives.");
    let branchId = b.branchId;
    if (g === "BRANCH" || p.actingBranchId) branchId = p.actingBranchId ?? p.branchId;
    return this.svc.invite(p, { ...b, branchId });
  }
  async employee(p, g, id) {
    const e = await this.svc.employee(p, g, id);
    const [shifts, attendance, leave, incidents, user] = await Promise.all([
      this.db.m.Shift.find({ agentId: e._id }).sort({ date: -1 }).limit(30).lean(),
      this.db.m.Attendance.find({ agentId: e._id }).sort({ date: -1 }).limit(30).lean(),
      this.db.m.LeaveRequest.find({ agentId: e._id }).sort({ createdAt: -1 }).limit(20).lean(),
      this.db.m.Incident.find({ agentId: e._id }).sort({ createdAt: -1 }).limit(20).lean(),
      this.db.m.User.findById(e.userId).select("username status lastLoginAt").lean(),
    ]);
    return {
      ...e,
      phone: S.maskPhone(e.phone),
      email: e.email ? S.maskEmail(e.email) : undefined,
      user,
      shifts,
      attendance,
      leave,
      incidents,
    };
  }
  impact(p, g, id) {
    return this.svc.impactOfDeactivation(p, g, id);
  }
  patch(p, g, id, b) {
    return this.svc.patchEmployee(p, g, id, b);
  }
  deactivate(p, g, id) {
    return this.svc.deactivateEmployee(p, g, id);
  }
  reset(p, g, id) {
    return this.svc.resetPassword(p, g, id);
  }
  async opsAdmins() {
    return { items: await this.db.m.User.find({ role: "OPS_ADMIN" }).select("name email status lastLoginAt").lean() };
  }
  createOps(p, b) {
    return this.svc.invite(p, { ...b, role: "OPS_ADMIN" });
  }
  shifts(p, g, q) {
    return this.svc.shifts(p, g, q);
  }
  bulk(p, g, b) {
    return this.svc.bulkShifts(p, g, b);
  }
  /** AI-13 suggestion (not applied). */
  async suggest(p, g, b) {
    const branchId = await this.svc.resolveBranch(p, g, b.branchId);
    const agents = await this.db.m.Employee.find({ branchId, role: "DELIVERY_AGENT", status: "ACTIVE" }).lean();
    const days = Array.from({ length: 7 }, (_, i) => addDays(b.weekStart, i));
    const leave = {};
    const approved = await this.db.m.LeaveRequest.find({
      branchId,
      status: "APPROVED",
      from: { $lte: days[6] },
      to: { $gte: days[0] },
    }).lean();
    for (const l of approved)
      for (const d of days) if (d >= l.from && d <= l.to) (leave[String(l.agentId)] ??= []).push(d);
    // Expected stops per window: same weekday average of the last 4 weeks.
    const demand = {};
    for (const d of days) {
      const past = [7, 14, 21, 28].map((k) => addDays(d, -k));
      const counts = await this.db.m.Parcel.aggregate([
        { $match: { branchId, deliveryDate: { $in: past } } },
        { $group: { _id: "$window", n: { $sum: 1 } } },
      ]);
      demand[d] = Object.fromEntries(counts.map((c) => [c._id, Math.round(c.n / 4)]));
    }
    const lastWeek = await this.db.m.Shift.find({
      branchId,
      date: { $gte: addDays(b.weekStart, -7), $lt: b.weekStart },
      status: "ROSTERED",
    }).lean();
    const request = {
      agents: agents.map((a) => ({ id: String(a._id) })),
      weekStart: b.weekStart,
      demand,
      leave,
      lastWeek: lastWeek.map((s) => ({
        agentId: String(s.agentId),
        date: s.date,
        template: s.template,
        start: s.start,
        end: s.end,
      })),
    };
    let env;
    try {
      env = await this.sie.call("/shifts/suggest", request);
    } catch {
      // AI-13 fallback when the engine is down: copy last week's roster by weekday, skipping approved leave.
      const shifts = [];
      for (const a of agents) {
        for (const d of days) {
          if (leave[String(a._id)]?.includes(d)) continue;
          const prev = lastWeek.find((s) => String(s.agentId) === String(a._id) && s.date === addDays(d, -7));
          if (prev)
            shifts.push({
              agentId: String(a._id),
              date: d,
              template: prev.template,
              start: prev.start,
              end: prev.end,
            });
          else if (lastWeek.length === 0 && new Date(`${d}T00:00:00Z`).getUTCDay() !== 0)
            shifts.push({ agentId: String(a._id), date: d, template: "MORNING", start: "08:30", end: "18:00" });
        }
      }
      env = {
        decision: { shifts },
        explanation: `The AI engine is unavailable, so last week's roster was copied for ${shifts.length} shifts, skipping approved leave.`,
        fallbackUsed: true,
        modelVersions: {},
        latencyMs: 0,
      };
    }
    const d = await this.decisions.record({
      capability: "AI-13",
      branchId,
      date: b.weekStart,
      trigger: "USER",
      title: `Shift suggestion for week of ${S.formatDay(b.weekStart)}`,
      request,
      envelope: env,
      applied: false,
    });
    const names = new Map(agents.map((a) => [String(a._id), a.name]));
    return {
      decisionId: String(d._id),
      code: d.code,
      explanation: env.explanation,
      fallbackUsed: env.fallbackUsed,
      shifts: env.decision.shifts.map((s) => ({ ...s, agentName: names.get(s.agentId) })),
    };
  }
  async apply(p, g, id) {
    const d = await this.db.m.AiDecision.findById(id).lean();
    if (!d || d.capability !== "AI-13") throw new AppError("NOT_FOUND", "Suggestion not found.");
    if (d.applied) throw new AppError("CONFLICT", "This suggestion was already applied.");
    const shifts = (d.response?.shifts ?? []).map((s) => ({ agentId: s.agentId, date: s.date, template: s.template }));
    const res = await this.svc.bulkShifts(p, g, { branchId: String(d.branchId), shifts }, "AI_SUGGESTION");
    await this.db.m.AiDecision.updateOne({ _id: d._id }, { $set: { applied: true, appliedAt: new Date() } });
    return res;
  }
  attendance(p, g, q) {
    return this.svc.attendance(p, g, q);
  }
  correct(p, g, id, b) {
    return this.svc.correctAttendance(p, g, id, b);
  }
  leave(p, g, q) {
    return this.svc.leaveRequests(p, g, q);
  }
  requestLeave(p, b) {
    return this.svc.requestLeave(p, b);
  }
  decide(p, g, id, b) {
    return this.svc.decideLeave(p, g, id, b);
  }
  availability(p, b) {
    return this.svc.availability(p, b);
  }
  listAvailability(p, g) {
    return this.svc.listAvailability(p, g);
  }
}
