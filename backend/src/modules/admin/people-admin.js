/**
 * Company people tools for admins: one directory of every staff account, and temporary passwords.
 *
 * A temporary password is shown once to the Super Admin, signs the person out everywhere, and must be changed at
 * their next sign in. Only the Super Admin can set one, for any role except Super Admin (they use their own account
 * page instead). The action asks for the Super Admin's password first and is written to the audit log.
 */
import * as S from "@saarvyn/shared";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { AuditService, DB } from "../../common/core.js";
import { hashPassword } from "../../common/crypto.js";
import { AppError } from "../../common/errors.js";
import { escapeRegex } from "../../common/util.js";

const STAFF = [
  "OPS_ADMIN",
  "BRANCH_MANAGER",
  "WAREHOUSE_OPERATOR",
  "DELIVERY_AGENT",
  "SUPPORT_EXECUTIVE",
  "PARTNER_USER",
];
const usersQuery = z.object({
  role: z.enum(S.ROLES).optional(),
  branchId: z.string().optional(),
  q: z.string().trim().max(80).optional(),
});

/** Easy to read and type: two words, four digits and a symbol, for example "River-Mango-4821!". */
const WORDS = [
  "River",
  "Mango",
  "Lotus",
  "Cedar",
  "Amber",
  "Coral",
  "Maple",
  "Tiger",
  "Pearl",
  "Ocean",
  "Saffron",
  "Monsoon",
  "Jasmine",
  "Falcon",
  "Indigo",
  "Banyan",
];
export function temporaryPassword() {
  const w = () => WORDS[randomInt(WORDS.length)];
  return `${w()}-${w()}-${String(randomInt(1000, 10000))}!`;
}

export class CompanyPeopleController {
  static prefix = "";
  static inject = [DB, AuditService];
  static classMeta = { tags: ["people"] };
  static routes = [
    {
      method: "get",
      path: "users",
      handler: "list",
      meta: { perm: ["user.list"] },
      args: [{ kind: "zquery", schema: usersQuery }],
    },
    {
      method: "post",
      path: "users/:id/temporary-password",
      handler: "temporary",
      status: 200,
      meta: { perm: ["user.tempPassword"], reauth: "user.tempPassword" },
      args: [{ kind: "me" }, { kind: "param", name: "id" }],
    },
  ];
  constructor(db, audit) {
    this.db = db;
    this.audit = audit;
  }

  /** Every staff and partner account: role, branch, status and last sign in. */
  async list(q) {
    const filter = { role: q.role ? q.role : { $in: [...STAFF, "SUPER_ADMIN"] } };
    if (q.branchId) filter.branchId = q.branchId;
    if (q.q) {
      const rx = new RegExp(escapeRegex(q.q), "i");
      filter.$or = [{ name: rx }, { username: rx }, { email: rx }];
    }
    const users = await this.db.m.User.find(filter).sort({ role: 1, name: 1 }).limit(500).lean();
    const branches = new Map(
      (await this.db.m.Branch.find({}).select("code city").lean()).map((b) => [String(b._id), b]),
    );
    const partners = new Map(
      (await this.db.m.Partner.find({}).select("code name").lean()).map((p) => [String(p._id), p]),
    );
    return {
      items: users.map((u) => ({
        id: String(u._id),
        name: u.name,
        username: u.username,
        email: u.email,
        role: u.role,
        roleLabel: S.ROLE_LABEL?.[u.role] ?? u.role,
        branch: u.branchId ? (branches.get(String(u.branchId))?.code ?? null) : null,
        partner: u.partnerId ? (partners.get(String(u.partnerId))?.name ?? null) : null,
        status: u.status,
        lastLoginAt: u.lastLoginAt ?? null,
        mustChangePassword: !!u.tempPassword || !!u.mustChangePassword,
        canSetTemporaryPassword: u.role !== "SUPER_ADMIN",
      })),
    };
  }

  async temporary(by, id) {
    const u = await this.db.m.User.findById(id).lean();
    if (!u) throw new AppError("NOT_FOUND", "Account not found.");
    if (u.role === "SUPER_ADMIN")
      throw new AppError("FORBIDDEN", "The Super Admin changes their own password on the account page.");
    if (!STAFF.includes(u.role))
      throw new AppError("FORBIDDEN", "Customers reset their own password from the sign in page.");
    const password = temporaryPassword();
    await this.db.m.User.updateOne(
      { _id: u._id },
      {
        $set: {
          passwordHash: await hashPassword(password),
          tempPassword: true,
          mustChangePassword: true,
          status: u.status === "LOCKED" ? "ACTIVE" : u.status,
          failedLogins: 0,
          lockedUntil: null,
        },
        $inc: { tokenVersion: 1 },
      },
    );
    await this.db.m.Session.updateMany(
      { userId: u._id, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: "TEMP_PASSWORD" } },
    ).catch(() => undefined);
    await this.audit.log(by, {
      action: "user.temporaryPassword",
      object: { kind: "user", id: String(u._id), code: u.username },
      branchId: u.branchId,
      category: "PERMISSION",
    });
    return {
      username: u.username,
      name: u.name,
      temporaryPassword: password,
      note: "Shown only now. Give it to the person directly. They must choose a new password when they sign in.",
    };
  }
}
