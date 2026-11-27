import * as S from "@saarvyn/shared";
import {
  DEMO_ACCOUNTS,
  LIVE_BRANCHES,
  PARTNER_SEEDS,
  PLANNED_CITIES,
  WINDOWS,
  addDays,
  deliveryRevenue,
  istDate,
  istToUtc,
  zoneOfPin,
  zonesOfBranch,
} from "@saarvyn/shared";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Types } from "mongoose";
import { config, repoRoot } from "../config.js";
import { apiKeyPrefix, codeHash, encrypt, hashPassword, randomToken, sha256 } from "../common/crypto.js";
import { logger } from "../common/logger.js";
import { geo } from "../db/schemas.js";
export const DEMO_PASSWORDS = {
  "owner.admin": "DemoOnly!Owner2026",
  "ops.admin": "DemoOnly!Ops2026",
  "hyd.manager": "DemoOnly!Hyd2026",
  "blr.manager": "DemoOnly!Blr2026",
  "hyd.warehouse01": "DemoOnly!Wh2026",
  "blr.warehouse01": "DemoOnly!Wh2026",
  support01: "DemoOnly!Support2026",
  "amazon.partner": "DemoOnly!Partner2026",
  "flipkart.partner": "DemoOnly!Partner2026",
  "myntra.partner": "DemoOnly!Partner2026",
  "priya.sharma": "DemoOnly!Customer2026",
  "kavya.rao": "DemoOnly!Customer2026",
  "aditya.menon": "DemoOnly!Customer2026",
  "rahul.verma": "DemoOnly!Customer2026",
  agent: "DemoOnly!Agent2026",
};
export function dataDir() {
  return config().DATA_DIR ?? join(repoRoot, "data", "seed");
}
/** Runs `python -m sie.datagen` when the JSONL files are missing (needs uv and the ai folder). */
export function ensureData(log) {
  const dir = dataDir();
  if (existsSync(join(dir, "meta.json"))) return;
  log("Generating synthetic history (sie.datagen)…");
  const r = spawnSync(
    "uv",
    ["run", "python", "-m", "sie.datagen", "--seed", "2026", "--days", "90", "--anchor", "today", "--out", dir],
    { cwd: join(repoRoot, "ai"), stdio: "inherit" },
  );
  if (r.status !== 0 || !existsSync(join(dir, "meta.json")))
    throw new Error("Demo data is missing. Run `pnpm data:generate` first (needs Python 3.11 and uv).");
}
function readJsonl(file) {
  const p = join(dataDir(), file);
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}
/** Seed dates are relative to the day the seed runs (D-53): every date in the data shifts by (today − anchor). */
function shifter(anchor, today) {
  const days = S.daysBetween(anchor, today);
  const ms = days * 86400_000;
  const d = (x) => (x ? addDays(x, days) : x);
  const t = (x) => (x ? new Date(Date.parse(x) + ms) : undefined);
  return { days, d, t };
}
const DEMO_FLAG_COLLECTIONS = [
  "Branch",
  "Employee",
  "Partner",
  "Customer",
  "Manifest",
  "Parcel",
  "SlotPlan",
  "DeliverySlot",
  "SlotReservation",
  "Shift",
  "Attendance",
  "Feedback",
  "ExpectedArrival",
  "LeaveRequest",
  "AvailabilityReport",
  "Assignment",
  "Route",
  "DeliveryAttempt",
  "ReturnRequest",
  "CodCollection",
  "CodDeposit",
  "Incident",
  "SupportTicket",
  "EmailOutbox",
  "WebhookDelivery",
  "LedgerEntry",
  "Invoice",
  "AiDecision",
  "AiPrediction",
  "Report",
];
const DERIVED_COLLECTIONS = [
  "ParcelEvent",
  "CustodyEvent",
  "OutboxEvent",
  "Notification",
  "IdempotencyKey",
  "DailyMetric",
  "JobRun",
  "AiJob",
  "SimPartnerInbox",
  "AgentLocation",
  "Counter",
  "Session",
  "AuthToken",
  "AiChatSession",
  "PinCode",
  "Warehouse",
  "PartnerApiKey",
  "ConsentRecord",
  "AuditLog",
  "PartnerLead",
  "DataRequest",
];
export async function wipe(db) {
  const demoUsers = await db.m.User.find({ isDemo: true }).select("_id").lean();
  await db.m.User.deleteMany({ isDemo: true });
  for (const name of DEMO_FLAG_COLLECTIONS) await db.m[name].deleteMany({ isDemo: true });
  // Derived and supporting collections only ever hold demo data in a demo database.
  for (const name of DERIVED_COLLECTIONS) await db.m[name].deleteMany({});
  // Branches launched from a planned city during the demo go back to planned: remove them with their warehouses,
  // PIN codes and invited staff so the reseed can recreate the planned city.
  const plannedCodes = S.PLANNED_CITIES.map((c) => c.code);
  const launched = await db.m.Branch.find({ code: { $in: plannedCodes } })
    .select("_id")
    .lean();
  const ids = launched.map((b) => b._id);
  if (ids.length) {
    await db.m.Warehouse.deleteMany({ branchId: { $in: ids } });
    await db.m.PinCode.deleteMany({ branchId: { $in: ids } });
    await db.m.User.deleteMany({ branchId: { $in: ids }, role: { $ne: "SUPER_ADMIN" } });
    await db.m.Employee.deleteMany({ branchId: { $in: ids } });
  }
  await db.m.Branch.deleteMany({ $or: [{ status: "PLANNED" }, { code: { $in: plannedCodes } }] });
  await db.m.Settings.deleteMany({});
  return demoUsers.length;
}
export async function seedDemo(db, opts = {}) {
  const log = opts.log ?? ((s) => logger.info(s));
  const now = opts.now ?? new Date();
  const today = istDate(now);
  ensureData(log);
  const meta = JSON.parse(readFileSync(join(dataDir(), "meta.json"), "utf8"));
  const sh = shifter(meta.anchor, today);
  log(`Seeding demo for ${today} (data anchor ${meta.anchor}, shift ${sh.days} days)`);
  await db.syncIndexes();
  await wipe(db);
  const ctx = {
    db,
    log,
    today,
    now,
    branches: new Map(),
    partners: new Map(),
    employees: new Map(),
    customers: new Map(),
    users: new Map(),
  };
  await seedOrganisation(ctx);
  await seedPartners(ctx);
  const agents = readJsonl("agents.jsonl");
  await seedPeople(ctx, agents);
  const customers = readJsonl("customers.jsonl");
  await seedCustomers(ctx, customers);
  const parcels = readJsonl("parcels.jsonl");
  const attendance = readJsonl("attendance.jsonl");
  const returns = readJsonl("returns.jsonl");
  const incidents = readJsonl("incidents.jsonl");
  await seedShifts(ctx, attendance, sh);
  await seedHistory(
    ctx,
    parcels.filter((p) => ["DELIVERED", "RTO_HANDED_OVER"].includes(p.status)),
    sh,
  );
  await seedReturnsHistory(ctx, returns, sh);
  await seedIncidentHistory(ctx, incidents, sh);
  await seedAccruals(ctx);
  await seedMetrics(ctx);
  const live = parcels.filter((p) => !["DELIVERED", "RTO_HANDED_OVER"].includes(p.status));
  await seedLiveParcels(ctx, live, sh);
  await seedDemoCustomerParcels(ctx);
  await seedOpenItems(ctx);
  await seedFeedback(ctx);
  await seedExpectedArrivals(ctx);
  await seedCounters(ctx);
  await clampFuture(ctx);
  log("Demo seed complete.");
  const counts = {};
  for (const n of [
    "User",
    "Customer",
    "Parcel",
    "ParcelEvent",
    "LedgerEntry",
    "ReturnRequest",
    "Incident",
    "SupportTicket",
    "DailyMetric",
  ])
    counts[n] = await db.m[n].countDocuments();
  return { today, counts };
}
/* ------------------------------------------------------------------ organisation */
async function seedOrganisation(ctx) {
  const { db } = ctx;
  await db.m.Settings.create({
    _id: "company",
    demo: { enabled: true, lastResetAt: ctx.now },
    aiServices: {},
    autonomyDefault: "AUTO",
    simulator: { failingPartners: [], running: false, speed: 1 },
  });
  for (const lb of LIVE_BRANCHES) {
    const [b] = await db.m.Branch.create([
      {
        code: lb.code,
        city: lb.city,
        state: lb.state,
        status: "ACTIVE",
        address: lb.warehouse.address,
        location: geo(lb.depot.lat, lb.depot.lng),
        pinCodes: lb.pins.map((p) => p.pin),
        zones: S.DEFAULT_ZONES[lb.code] ?? [],
        fixedCostPerDayPaise: S.DEFAULT_PRICING.warehouseFixedPerDay[lb.code],
        launchedAt: istToUtc(addDays(ctx.today, -400), "09:00"),
        gateInstructionTemplates: [
          "Call at the gate, security does not allow entry without a call",
          "Leave with the security desk only if the customer agrees",
        ],
        notificationPrefs: { dailyReportEmail: true },
        isDemo: true,
      },
    ]);
    const city = lb.code.slice(0, 3);
    const zones = ["A", "B", "C", "D"].flatMap((r) =>
      [1, 2, 3, 4].map((c) => ({
        code: S.zoneCode(city, `${r}${c}`),
        name: `Rack ${r}${c}`,
        capacityUnits: Math.floor(lb.warehouse.capacityUnits / 16),
      })),
    );
    const [w] = await db.m.Warehouse.create([
      {
        code: lb.warehouse.code,
        branchId: b._id,
        name: lb.warehouse.name,
        address: lb.warehouse.address,
        location: geo(lb.depot.lat, lb.depot.lng),
        capacityUnits: lb.warehouse.capacityUnits,
        zones,
      },
    ]);
    await db.m.Branch.updateOne({ _id: b._id }, { $set: { warehouseIds: [w._id] } });
    await db.m.PinCode.insertMany(
      lb.pins.map((p) => ({
        pin: p.pin,
        branchId: b._id,
        locality: p.locality,
        centroid: geo(p.lat, p.lng),
        active: true,
      })),
    );
    ctx.branches.set(lb.code, { ...b.toObject(), warehouseId: w._id, depot: lb.depot });
  }
  await db.m.Branch.insertMany(
    PLANNED_CITIES.map((c) => ({
      code: c.code,
      city: c.city,
      state: c.state,
      status: "PLANNED",
      location: geo(c.lat, c.lng),
      pinCodes: [],
    })),
  );
  ctx.log("Organisation: 2 live branches, 16 planned cities");
}
async function seedPartners(ctx) {
  const { db } = ctx;
  const base = config().API_INTERNAL_URL ?? config().API_URL;
  const keys = {};
  for (const p of PARTNER_SEEDS) {
    const secret = `whsec_${randomToken(24)}`;
    const [x] = await db.m.Partner.create([
      {
        code: p.code,
        name: p.name,
        isSimulated: true,
        status: "ACTIVE",
        contact: { name: `${p.code} integrations`, email: `integrations.${p.code.toLowerCase()}@saarvyn.test` },
        webhook: {
          url: `${base}/sim/partners/${p.code}/webhook`,
          secretEnc: encrypt(secret),
          secretHash: sha256(secret),
          secretLast4: secret.slice(-4),
          active: true,
        },
        sla: { graceDays: p.graceDays, maxAttempts: 3, returnWindowDays: 10, penaltyPaise: 2000 },
        branchIds: [...ctx.branches.values()].map((b) => b._id),
        trackingPrefix: p.trackingPrefix,
        isDemo: true,
      },
    ]);
    const key = `sar_live_${p.code}_${randomToken(24)
      .replace(/[^A-Za-z0-9]/g, "")
      .padEnd(24, "x")
      .slice(0, 32)}`;
    await db.m.PartnerApiKey.create({
      partnerId: x._id,
      prefix: apiKeyPrefix(key),
      hash: sha256(key),
      name: "Partner Simulator",
    });
    keys[p.code] = encrypt(key);
    ctx.partners.set(p.code, x.toObject());
  }
  await db.m.Settings.updateOne({ _id: "company" }, { $set: { "simulator.apiKeys": keys } });
  ctx.log("Partners: AMZ, FKP, MYN (simulated) with API keys and webhooks");
}
async function user(ctx, u, password) {
  const [doc] = await ctx.db.m.User.create([
    {
      ...u,
      email: `${u.username}@saarvyn.test`,
      passwordHash: await hashPassword(password),
      status: "ACTIVE",
      isDemo: true,
      mustChangePassword: false,
    },
  ]);
  ctx.users.set(u.username, doc.toObject());
  return doc;
}
async function seedPeople(ctx, agents) {
  const { db } = ctx;
  const hyd = ctx.branches.get("HYD-001");
  const blr = ctx.branches.get("BLR-001");
  await user(ctx, { username: "owner.admin", name: "Aarav Mehta", role: "SUPER_ADMIN" }, DEMO_PASSWORDS["owner.admin"]);
  await user(ctx, { username: "ops.admin", name: "Meera Iyer", role: "OPS_ADMIN" }, DEMO_PASSWORDS["ops.admin"]);
  const staff = [
    ["hyd.manager", "Ananya Rao", "BRANCH_MANAGER", hyd, "SAR-HYD-M001", "+919849011001"],
    ["blr.manager", "Rohan Shetty", "BRANCH_MANAGER", blr, "SAR-BLR-M001", "+918050011002"],
    ["hyd.warehouse01", "Priya Nair", "WAREHOUSE_OPERATOR", hyd, "SAR-HYD-W001", "+919849011003"],
    ["blr.warehouse01", "Kavya Iyer", "WAREHOUSE_OPERATOR", blr, "SAR-BLR-W001", "+918050011004"],
    ["support01", "Farah Khan", "SUPPORT_EXECUTIVE", null, "SAR-HQ-S001", "+919849011005"],
  ];
  for (const [username, name, role, b, code, phone] of staff) {
    const u = await user(ctx, { username, name, role, branchId: b?._id, phone }, DEMO_PASSWORDS[username]);
    const [e] = await db.m.Employee.create([
      {
        code,
        userId: u._id,
        name,
        role,
        branchId: b?._id,
        phone,
        email: `${username}@saarvyn.test`,
        joinedOn: istToUtc(addDays(ctx.today, -500), "09:00"),
        salaryMonthlyPaise:
          role === "WAREHOUSE_OPERATOR" ? 1_600_000 : role === "BRANCH_MANAGER" ? 4_500_000 : 2_800_000,
        status: "ACTIVE",
        photoInitials: name
          .split(" ")
          .map((x) => x[0])
          .join(""),
        isDemo: true,
      },
    ]);
    await db.m.User.updateOne({ _id: u._id }, { $set: { employeeId: e._id } });
    if (role === "BRANCH_MANAGER") await db.m.Branch.updateOne({ _id: b._id }, { $set: { managerUserId: u._id } });
  }
  for (const a of agents) {
    const b = ctx.branches.get(a.branchCode);
    const u = await user(
      ctx,
      {
        username: a.username,
        name: a.name,
        role: "DELIVERY_AGENT",
        branchId: b._id,
        phone: a.phone,
        themePref: "LIGHT",
      },
      DEMO_PASSWORDS.agent,
    );
    const [e] = await db.m.Employee.create([
      {
        code: a.code,
        userId: u._id,
        name: a.name,
        role: "DELIVERY_AGENT",
        branchId: b._id,
        phone: a.phone,
        email: `${a.username}@saarvyn.test`,
        joinedOn: new Date(`${a.joinedOn}T09:00:00+05:30`),
        vehicle: a.vehicle,
        homeBase: geo(a.homeBase.lat, a.homeBase.lng),
        locationConsent: {
          granted: true,
          at: istToUtc(addDays(ctx.today, -60), "08:20"),
          version: S.LOCATION_CONSENT_VERSION,
        },
        salaryMonthlyPaise: S.DEFAULT_PRICING.agentBaseSalaryMonthly,
        status: "ACTIVE",
        photoInitials: a.name
          .split(" ")
          .map((x) => x[0])
          .join(""),
        isDemo: true,
      },
    ]);
    await db.m.User.updateOne({ _id: u._id }, { $set: { employeeId: e._id } });
    await db.m.ConsentRecord.create({
      subject: { kind: "EMPLOYEE", id: String(e._id) },
      type: "LOCATION_TRACKING",
      version: S.LOCATION_CONSENT_VERSION,
      granted: true,
      at: istToUtc(addDays(ctx.today, -60), "08:20"),
    });
    ctx.employees.set(a.code, e.toObject());
  }
  for (const p of PARTNER_SEEDS) {
    const partner = ctx.partners.get(p.code);
    const username = `${p.code === "AMZ" ? "amazon" : p.code === "FKP" ? "flipkart" : "myntra"}.partner`;
    const name = { AMZ: "Nikhil Bansal", FKP: "Sneha Kulkarni", MYN: "Arjun Malhotra" }[p.code];
    await user(
      ctx,
      { username, name, role: "PARTNER_USER", partnerId: partner._id, partnerAdmin: true },
      DEMO_PASSWORDS[username],
    );
  }
  ctx.log(`People: ${ctx.users.size} demo accounts, ${agents.length} agents`);
}
async function seedCustomers(ctx, rows) {
  const { db } = ctx;
  const docs = rows.map((c) => ({
    code: c.code,
    name: c.name,
    email: c.email,
    phone: c.phone,
    status: c.isDemoAccount ? "ACTIVE" : "UNCLAIMED",
    addresses: [
      {
        id: c.address.id,
        label: c.address.label,
        line1: c.address.line1,
        line2: c.address.line2,
        locality: c.address.locality,
        city: c.address.city,
        pin: c.address.pin,
        location: geo(c.address.lat, c.address.lng),
        isDefault: true,
      },
    ],
    preferences: {
      windows: c.preferences.windows,
      avoidDays: [],
      alternateRecipients: c.isDemoAccount ? [{ name: "Ramesh", relation: "Security" }] : [],
      combineDeliveries: c.preferences.combineDeliveries,
      emailOptIn: { reports: false },
      gateInstructions: c.isDemoAccount ? "Gate 2, tell the guard it is for this flat" : undefined,
    },
    consents: c.isDemoAccount
      ? [
          {
            type: "PRIVACY_NOTICE",
            version: S.PRIVACY_NOTICE_VERSION,
            grantedAt: istToUtc(addDays(ctx.today, -40), "10:00"),
          },
        ]
      : [],
    gated: c.gated,
    stats: { deliveries: 0, failures: 0 },
    isDemo: true,
  }));
  const inserted = await db.m.Customer.insertMany(docs, { ordered: false });
  for (const c of inserted) ctx.customers.set(c.code, c.toObject());
  for (const c of rows.filter((r) => r.isDemoAccount)) {
    const doc = ctx.customers.get(c.code);
    await user(
      ctx,
      { username: c.email.split("@")[0], name: c.name, role: "CUSTOMER", customerId: doc._id, phone: c.phone },
      DEMO_PASSWORDS[c.email.split("@")[0]],
    );
  }
  ctx.log(`Customers: ${inserted.length}`);
}
/* ------------------------------------------------------------------ shifts & attendance */
async function seedShifts(ctx, attendance, sh) {
  const { db } = ctx;
  const shifts = [];
  const att = [];
  const rows = attendance.map((a) => ({ ...a, date: sh.d(a.date) }));
  for (const a of rows) {
    const e = ctx.employees.get(a.agentCode);
    if (!e || a.date >= ctx.today) continue;
    const evening = e.code.endsWith("2") || e.code.endsWith("4");
    shifts.push({
      branchId: e.branchId,
      agentId: e._id,
      date: a.date,
      template: evening ? "EVENING" : "MORNING",
      ...(evening ? S.SHIFT_TEMPLATE_TIMES.EVENING : S.SHIFT_TEMPLATE_TIMES.MORNING),
      source: "MANAGER",
      status: "ROSTERED",
      isDemo: true,
    });
    att.push({
      agentId: e._id,
      branchId: e.branchId,
      date: a.date,
      status: a.status,
      checkInAt: a.checkInAt ? sh.t(a.checkInAt) : undefined,
      checkOutAt: a.checkInAt ? istToUtc(a.date, evening ? "21:05" : "18:10") : undefined,
      isDemo: true,
    });
  }
  // Today and the next 7 days are rostered. Rest days are staggered, so at most one agent is off on any day
  // (agent 1 rests on Tuesday, 2 on Wednesday, 3 on Sunday, 4 on Thursday, 5 on Monday).
  const REST_DAY = { 1: 2, 2: 3, 3: 0, 4: 4, 5: 1 };
  for (const e of ctx.employees.values()) {
    for (let i = 0; i <= 7; i++) {
      const d = addDays(ctx.today, i);
      if (e.role === "DELIVERY_AGENT" && S.weekday(d) === REST_DAY[Number(e.code.slice(-1))]) continue;
      const evening = e.code.endsWith("2") || e.code.endsWith("4");
      shifts.push({
        branchId: e.branchId,
        agentId: e._id,
        date: d,
        template: evening ? "EVENING" : "MORNING",
        ...(evening ? S.SHIFT_TEMPLATE_TIMES.EVENING : S.SHIFT_TEMPLATE_TIMES.MORNING),
        source: "MANAGER",
        status: "ROSTERED",
        isDemo: true,
      });
    }
  }
  // Replace any roster rows the running backend may already have written for these agents and days.
  await db.m.Shift.deleteMany({ agentId: { $in: [...ctx.employees.values()].map((e) => e._id) } });
  await db.m.Shift.insertMany(shifts, { ordered: false });
  await db.m.Attendance.insertMany(att, { ordered: false });
  ctx.log(`Shifts: ${shifts.length}, attendance rows: ${att.length}`);
}
/** Expected arrivals per partner for today and the next 3 days, close to what each partner usually sends. */
async function seedExpectedArrivals(ctx) {
  const { db } = ctx;
  const share = { AMZ: 0.5, FKP: 0.32, MYN: 0.18 };
  const rows = [];
  for (const b of ctx.branches.values()) {
    if (b.status !== "ACTIVE") continue;
    const base = b.code.startsWith("HYD") ? 110 : 125;
    for (const p of ctx.partners.values())
      for (let i = 0; i <= 3; i++) {
        const date = addDays(ctx.today, i);
        const wk = S.weekday(date) === 0 ? 0.7 : 1;
        rows.push({
          branchId: b._id,
          partnerId: p._id,
          date,
          expectedCount: Math.round(base * (share[p.code] ?? 0.2) * wk * (1 + ((i * 7 + p.code.length) % 5) / 50)),
          isDemo: true,
        });
      }
  }
  if (rows.length) await db.m.ExpectedArrival.insertMany(rows, { ordered: false }).catch(() => undefined);
}
/** Customer feedback for about a third of the last 21 days' deliveries: stars depend on being on time and the agent. */
async function seedFeedback(ctx) {
  const { db } = ctx;
  const since = new Date(Date.now() - 21 * 86400_000);
  const attempts = await db.m.DeliveryAttempt.find({ outcome: "DELIVERED", finishedAt: { $gte: since } })
    .select("parcelIds agentId finishedAt")
    .lean();
  const parcels = await db.m.Parcel.find({ _id: { $in: attempts.map((a) => a.parcelIds?.[0]).filter(Boolean) } })
    .select("code customerId branchId partnerId onTime")
    .lean();
  const byId = new Map(parcels.map((p) => [String(p._id), p]));
  const agentSkill = (id) => (parseInt(String(id).slice(-4), 16) % 9) / 10 - 0.4;
  const clamp = (v) => Math.max(1, Math.min(5, Math.round(v)));
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const rows = [];
  for (const a of attempts) {
    const p = byId.get(String(a.parcelIds?.[0]));
    if (!p) continue;
    if (rnd() > 0.34) {
      // Asked but not answered (about two thirds of customers do not reply).
      rows.push({
        parcelId: p._id,
        parcelCode: p.code,
        customerId: p.customerId,
        agentId: a.agentId,
        branchId: p.branchId,
        partnerId: p.partnerId,
        tokenHash: sha256(`seed-feedback-${p._id}`),
        expiresAt: new Date(a.finishedAt.getTime() + 3 * 86400_000),
        deliveredAt: a.finishedAt,
        onTime: p.onTime,
        isDemo: true,
      });
      continue;
    }
    const base = (p.onTime === false ? 3.2 : 4.5) + agentSkill(a.agentId);
    const n = () => (rnd() - 0.5) * 1.6;
    const ratings = {
      onTime: clamp((p.onTime === false ? 2.4 : 4.8) + n()),
      courtesy: clamp(base + 0.2 + n()),
      condition: clamp(4.6 + n() * 0.6),
      updates: clamp(base + n()),
      overall: clamp(base + n() * 0.8),
    };
    const at = new Date(a.finishedAt.getTime() + (1 + rnd() * 40) * 3600_000);
    rows.push({
      parcelId: p._id,
      parcelCode: p.code,
      customerId: p.customerId,
      agentId: a.agentId,
      branchId: p.branchId,
      partnerId: p.partnerId,
      tokenHash: sha256(`seed-feedback-${p._id}`),
      expiresAt: new Date(a.finishedAt.getTime() + 3 * 86400_000),
      deliveredAt: a.finishedAt,
      onTime: p.onTime,
      ratings,
      comment:
        ratings.overall >= 5 && rnd() < 0.3
          ? "Came right in my window, very polite."
          : ratings.overall <= 2 && rnd() < 0.5
            ? "Arrived after my window and I had to wait."
            : undefined,
      submittedAt: at > new Date() ? new Date() : at,
      isDemo: true,
    });
  }
  if (rows.length) await db.m.Feedback.insertMany(rows, { ordered: false }).catch(() => undefined);
  ctx.log(`Feedback: ${rows.filter((r) => r.submittedAt).length} rated of ${rows.length} asked`);
}
/* ------------------------------------------------------------------ 90 day history */
const RX = /^SAR-([A-Z]{3})-/;
async function seedHistory(ctx, rows, sh) {
  const { db } = ctx;
  const pricing = S.DEFAULT_PRICING;
  const BATCH = 2000;
  let n = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const parcels = [];
    const events = [];
    const custody = [];
    const attempts = [];
    const ledger = [];
    const cod = [];
    const assignments = [];
    const custStats = new Map();
    for (const r of chunk) {
      const b = ctx.branches.get(r.branchCode);
      const partner = ctx.partners.get(r.partnerCode);
      const cust = ctx.customers.get(r.customerCode);
      const _id = new Types.ObjectId();
      const receivedAt = sh.t(r.receivedAt);
      const lastAttempt = r.attempts[r.attempts.length - 1];
      const status = r.status;
      const deliveredAt = r.deliveredAt ? sh.t(r.deliveredAt) : undefined;
      const closedAt = sh.t(r.closedAt) ?? deliveredAt;
      parcels.push({
        _id,
        code: r.code,
        partnerId: partner._id,
        partnerTrackingId: r.trackingId,
        partnerOrderId: r.orderId,
        branchId: b._id,
        warehouseId: b.warehouseId,
        customerId: cust._id,
        addressId: "a1",
        deliveryLocation: geo(r.lat, r.lng),
        pin: r.pin,
        class: r.class,
        units: r.units,
        weightGrams: r.weightGrams,
        dims: r.dims,
        fragile: r.fragile,
        declaredValuePaise: r.declaredValuePaise,
        codAmountPaise: r.codAmountPaise,
        promisedBy: sh.d(r.promisedBy),
        status,
        earliestDate: sh.d(addDays(r.receivedAt.slice(0, 10), 1)),
        deliveryDate: lastAttempt ? sh.d(lastAttempt.date) : sh.d(r.deliveryDate),
        window: lastAttempt?.window ?? r.window,
        windowSource: r.windowSource,
        attemptCount: r.attempts.length,
        rescheduleCount: 0,
        receivedAt,
        deliveredAt,
        closedAt,
        onTime: r.onTime,
        lastFailureReason: r.attempts.find((a) => a.failureReason)?.failureReason,
        labelPrintedAt: receivedAt,
        flags: r.attempts.some((a) => a.manual) ? ["MANUAL_ENTRY"] : r.onTime === false ? ["LATE"] : [],
        isDemo: true,
        createdAt: new Date(receivedAt.getTime() - 6 * 3600_000),
        updatedAt: closedAt,
      });
      const actor = { kind: "SYSTEM", name: "Seed" };
      events.push({
        parcelId: _id,
        type: "parcel.manifested",
        to: "MANIFESTED",
        at: new Date(receivedAt.getTime() - 6 * 3600_000),
        actor,
      });
      events.push({
        parcelId: _id,
        type: "parcel.received",
        from: "MANIFESTED",
        to: "RECEIVED",
        at: receivedAt,
        actor,
      });
      custody.push({
        parcelId: _id,
        kind: "RECEIVED",
        fromHolder: { type: "PARTNER", id: String(partner._id) },
        toHolder: { type: "WAREHOUSE", id: String(b.warehouseId) },
        manual: false,
        at: receivedAt,
      });
      let attemptNo = 0;
      for (const a of r.attempts) {
        attemptNo++;
        const agent = ctx.employees.get(a.agentCode);
        const arrived = sh.t(a.arrivedAt);
        const finished = sh.t(a.finishedAt);
        const date = sh.d(a.date);
        const ofd = istToUtc(date, "08:50");
        events.push({
          parcelId: _id,
          type: "parcel.scheduled",
          from: "AWAITING_SLOT",
          to: "SCHEDULED",
          at: new Date(ofd.getTime() - 14 * 3600_000),
          actor,
          data: { window: a.window, source: a.chosen ? "CUSTOMER" : "AUTO" },
        });
        events.push({
          parcelId: _id,
          type: "parcel.assigned",
          from: "SCHEDULED",
          to: "ASSIGNED",
          at: new Date(ofd.getTime() - 30 * 60_000),
          actor: { kind: "AI", name: "SIE" },
          data: { agentId: String(agent._id) },
        });
        events.push({
          parcelId: _id,
          type: "parcel.out_for_delivery",
          from: "ASSIGNED",
          to: "OUT_FOR_DELIVERY",
          at: ofd,
          actor,
        });
        custody.push({
          parcelId: _id,
          kind: "HANDOVER_OUT",
          fromHolder: { type: "WAREHOUSE", id: String(b.warehouseId) },
          toHolder: { type: "AGENT", id: String(agent._id) },
          manual: false,
          at: ofd,
          pendingConfirmation: false,
        });
        const aid = new Types.ObjectId();
        assignments.push({
          parcelId: _id,
          agentId: agent._id,
          branchId: b._id,
          date,
          window: a.window,
          status: "COMPLETED",
          source: "AI",
          isDemo: true,
        });
        attempts.push({
          _id: aid,
          kind: "DELIVERY",
          parcelIds: [_id],
          agentId: agent._id,
          branchId: b._id,
          stopSeq: 0,
          arrivedAt: arrived,
          arrivedLocation: geo(r.lat + a.distanceMeters / 111_000 / 2, r.lng),
          finishedAt: finished,
          outcome: a.outcome,
          failureReason: a.failureReason,
          receiver: a.outcome === "DELIVERED" ? { type: "CUSTOMER", name: cust.name } : undefined,
          otpVerifiedAt: a.outcome === "DELIVERED" ? finished : undefined,
          distanceMeters: a.distanceMeters,
          serviceMinutes: a.serviceMinutes,
          attemptNo,
          window: a.window,
          flags: a.manual ? ["MANUAL_ENTRY"] : [],
          photoKeys: [],
          scannedParcelIds: [_id],
          isDemo: true,
        });
        const st = custStats.get(String(cust._id)) ?? { d: 0, f: 0 };
        if (a.outcome === "DELIVERED") {
          st.d++;
          events.push({
            parcelId: _id,
            type: "parcel.delivered",
            from: "OUT_FOR_DELIVERY",
            to: "DELIVERED",
            at: finished,
            actor: { kind: "USER", userId: undefined, role: "DELIVERY_AGENT", name: agent.name },
          });
          custody.push({
            parcelId: _id,
            kind: "DELIVERED",
            fromHolder: { type: "AGENT", id: String(agent._id) },
            toHolder: { type: "CUSTOMER", id: String(cust._id) },
            manual: false,
            at: finished,
          });
          const dd = istDate(finished);
          ledger.push({
            date: dd,
            branchId: b._id,
            partnerId: partner._id,
            kind: "REVENUE_DELIVERY",
            amountPaise: deliveryRevenue(pricing, r.class),
            basis: "ACTUAL",
            refType: "parcel",
            refId: String(_id),
            isDemo: true,
          });
          if (r.fragile)
            ledger.push({
              date: dd,
              branchId: b._id,
              partnerId: partner._id,
              kind: "REVENUE_FRAGILE",
              amountPaise: pricing.fragileSurcharge,
              basis: "ACTUAL",
              refType: "parcel",
              refId: String(_id),
              isDemo: true,
            });
          if (r.codAmountPaise > 0) {
            ledger.push({
              date: dd,
              branchId: b._id,
              partnerId: partner._id,
              kind: "REVENUE_COD_FEE",
              amountPaise: pricing.codFee,
              basis: "ACTUAL",
              refType: "parcel",
              refId: String(_id),
              isDemo: true,
            });
            cod.push({
              parcelId: _id,
              attemptId: aid,
              agentId: agent._id,
              branchId: b._id,
              partnerId: partner._id,
              amountPaise: r.codAmountPaise,
              mode: Math.random() < 0.6 ? "CASH" : "UPI_SIMULATED",
              upiRef: undefined,
              collectedAt: finished,
              date: dd,
              isDemo: true,
            });
          }
          ledger.push({
            date: dd,
            branchId: b._id,
            partnerId: partner._id,
            agentId: agent._id,
            kind: "COST_INCENTIVE",
            amountPaise: -pricing.agentIncentiveDelivery,
            basis: "ACTUAL",
            refType: "parcel",
            refId: `delivery:${_id}`,
            isDemo: true,
          });
          if (r.onTime === false)
            ledger.push({
              date: dd,
              branchId: b._id,
              partnerId: partner._id,
              kind: "SLA_PENALTY",
              amountPaise: -pricing.slaPenalty,
              basis: "ACTUAL",
              refType: "parcel",
              refId: String(_id),
              isDemo: true,
            });
        } else {
          st.f++;
          events.push({
            parcelId: _id,
            type: "parcel.attempt_failed",
            from: "OUT_FOR_DELIVERY",
            to: "ATTEMPT_FAILED",
            at: finished,
            actor,
            data: { reason: a.failureReason },
          });
          events.push({
            parcelId: _id,
            type: "parcel.at_hub",
            from: "ATTEMPT_FAILED",
            to: "AT_HUB_AFTER_ATTEMPT",
            at: istToUtc(date, "21:15"),
            actor,
          });
          custody.push({
            parcelId: _id,
            kind: "RETURN_IN",
            fromHolder: { type: "AGENT", id: String(agent._id) },
            toHolder: { type: "WAREHOUSE", id: String(b.warehouseId) },
            manual: false,
            at: istToUtc(date, "21:15"),
          });
        }
        custStats.set(String(cust._id), st);
      }
      if (status === "RTO_HANDED_OVER") {
        events.push({
          parcelId: _id,
          type: "parcel.rto_initiated",
          from: "AT_HUB_AFTER_ATTEMPT",
          to: "RTO_PENDING",
          at: new Date(closedAt.getTime() - 3600_000),
          actor,
        });
        events.push({
          parcelId: _id,
          type: "parcel.rto_handed_over",
          from: "RTO_PENDING",
          to: "RTO_HANDED_OVER",
          at: closedAt,
          actor,
        });
        custody.push({
          parcelId: _id,
          kind: "RTO_OUT",
          fromHolder: { type: "WAREHOUSE", id: String(b.warehouseId) },
          toHolder: { type: "PARTNER", id: String(partner._id) },
          manual: false,
          at: closedAt,
        });
        ledger.push({
          date: istDate(closedAt),
          branchId: b._id,
          partnerId: partner._id,
          kind: "REVENUE_RTO",
          amountPaise: pricing.rtoHandover,
          basis: "ACTUAL",
          refType: "parcel",
          refId: String(_id),
          isDemo: true,
        });
      }
      void RX;
    }
    await db.m.Parcel.collection.insertMany(parcels, { ordered: false });
    await db.m.ParcelEvent.collection.insertMany(events, { ordered: false });
    await db.m.CustodyEvent.collection.insertMany(custody, { ordered: false });
    await db.m.DeliveryAttempt.collection.insertMany(
      attempts.map((a) => ({ ...a, createdAt: a.arrivedAt, updatedAt: a.finishedAt })),
      { ordered: false },
    );
    await db.m.Assignment.collection.insertMany(
      assignments.map((a) => ({ ...a, createdAt: new Date(), updatedAt: new Date() })),
      { ordered: false },
    );
    await db.m.LedgerEntry.collection.insertMany(
      ledger.map((l) => ({ ...l, createdAt: new Date(), updatedAt: new Date() })),
      { ordered: false },
    );
    if (cod.length)
      await db.m.CodCollection.collection.insertMany(
        cod.map((c) => ({ ...c, createdAt: c.collectedAt, updatedAt: c.collectedAt })),
        { ordered: false },
      );
    for (const [id, st] of custStats)
      await db.m.Customer.updateOne({ _id: id }, { $inc: { "stats.deliveries": st.d, "stats.failures": st.f } });
    n += parcels.length;
  }
  // Historical cash was deposited each evening and matched.
  const deposits = await db.m.CodCollection.aggregate([
    { $match: { mode: "CASH", date: { $lt: ctx.today } } },
    { $group: { _id: { a: "$agentId", d: "$date", b: "$branchId" }, t: { $sum: "$amountPaise" } } },
  ]);
  const wo = ctx.users.get("hyd.warehouse01");
  if (deposits.length)
    await db.m.CodDeposit.insertMany(
      deposits.map((d) => ({
        agentId: d._id.a,
        branchId: d._id.b,
        date: d._id.d,
        expectedCashPaise: d.t,
        countedCashPaise: d.t,
        receivedBy: wo._id,
        status: "MATCHED",
        isDemo: true,
      })),
      { ordered: false },
    );
  ctx.log(`History: ${n} closed parcels with events, custody, attempts, COD and ledger`);
}
async function seedReturnsHistory(ctx, rows, sh) {
  const { db } = ctx;
  const out = [];
  const ledger = [];
  for (const r of rows) {
    const parcel = await db.m.Parcel.findOne({ code: r.originalParcelCode })
      .select("_id customerId branchId partnerId deliveredAt")
      .lean();
    if (!parcel) continue;
    const pickupDate = sh.d(r.pickupDate);
    if (pickupDate >= ctx.today) continue;
    const pickedAt = istToUtc(pickupDate, WINDOWS[r.window].start);
    const _id = new Types.ObjectId();
    out.push({
      _id,
      code: r.code,
      partnerId: parcel.partnerId,
      originalParcelId: parcel._id,
      customerId: parcel.customerId,
      branchId: parcel.branchId,
      pickupLocation: geo(r.lat, r.lng),
      pin: r.pin,
      reason: r.reason,
      status: r.status === "HANDED_TO_PARTNER" ? "HANDED_TO_PARTNER" : "HANDED_TO_PARTNER",
      pickupDate,
      window: r.window,
      attemptCount: 1,
      condition: r.condition,
      photoKeys: [],
      partnerReturnId: `${r.partnerCode}-${r.code}`,
      pickedUpAt: new Date(pickedAt.getTime() + 40 * 60_000),
      receivedAt: istToUtc(pickupDate, "21:20"),
      handedOverAt: istToUtc(addDays(pickupDate, 1), "15:00"),
      isDemo: true,
      createdAt: sh.t(r.requestedAt),
      updatedAt: istToUtc(addDays(pickupDate, 1), "15:00"),
    });
    ledger.push({
      date: pickupDate,
      branchId: parcel.branchId,
      partnerId: parcel.partnerId,
      kind: "REVENUE_RETURN",
      amountPaise: S.DEFAULT_PRICING.returnPickup,
      basis: "ACTUAL",
      refType: "return",
      refId: String(_id),
      isDemo: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }
  if (out.length) await db.m.ReturnRequest.collection.insertMany(out, { ordered: false });
  if (ledger.length) await db.m.LedgerEntry.collection.insertMany(ledger, { ordered: false });
  ctx.log(`Returns history: ${out.length}`);
}
async function seedIncidentHistory(ctx, rows, sh) {
  const { db } = ctx;
  const counters = new Map();
  const out = [];
  for (const r of rows) {
    const b = ctx.branches.get(r.branchCode);
    const city = r.branchCode.slice(0, 3);
    const date = sh.d(r.date);
    const year = Number(date.slice(0, 4));
    const key = `${city}:${year}`;
    counters.set(key, (counters.get(key) ?? 0) + 1);
    const parcel = r.parcelCode ? await db.m.Parcel.findOne({ code: r.parcelCode }).select("_id").lean() : null;
    const agent = r.agentCode ? ctx.employees.get(r.agentCode) : null;
    const at = istToUtc(date, "11:00");
    out.push({
      code: S.incidentCode(city, year, counters.get(key)),
      type: r.type,
      severity: r.severity,
      branchId: b._id,
      parcelId: parcel?._id,
      agentId: agent?._id,
      holdApplied: false,
      status: "RESOLVED",
      dueAt: new Date(at.getTime() + 24 * 3600_000),
      notes: [{ byName: "System", at, text: `${S.INCIDENT_TYPE_LABEL[r.type]} recorded.` }],
      resolution: { code: r.resolution, text: "Resolved during the day.", at: new Date(at.getTime() + 4 * 3600_000) },
      evidence: r.shortPaise ? { shortPaise: r.shortPaise } : undefined,
      isDemo: true,
      createdAt: at,
      updatedAt: at,
    });
  }
  if (out.length) await db.m.Incident.collection.insertMany(out, { ordered: false });
  await db.m.Counter.collection
    .insertMany([...counters.entries()].map(([k, v]) => ({ _id: `incident:${k}`, seq: v })))
    .catch(() => undefined);
  ctx.log(`Incident history: ${out.length}`);
}
async function seedAccruals(ctx) {
  const { db } = ctx;
  const p = S.DEFAULT_PRICING;
  const rows = [];
  const staff = await db.m.Employee.find({
    isDemo: true,
    role: { $in: ["DELIVERY_AGENT", "WAREHOUSE_OPERATOR"] },
  }).lean();
  for (let i = 90; i >= 1; i--) {
    const date = addDays(ctx.today, -i);
    const basis = date.slice(0, 7) < ctx.today.slice(0, 7) ? "ACTUAL" : "ESTIMATE";
    for (const b of ctx.branches.values())
      rows.push({
        date,
        branchId: b._id,
        kind: "COST_WAREHOUSE",
        amountPaise: -b.fixedCostPerDayPaise,
        basis,
        refType: "accrual",
        refId: `wh:${b._id}:${date}`,
        isDemo: true,
      });
    for (const e of staff) {
      const agent = e.role === "DELIVERY_AGENT";
      rows.push({
        date,
        branchId: e.branchId,
        agentId: agent ? e._id : undefined,
        kind: agent ? "COST_SALARY_AGENT" : "COST_SALARY_WO",
        amountPaise: -S.dailyAccrual(
          e.salaryMonthlyPaise || (agent ? p.agentBaseSalaryMonthly : p.operatorSalaryMonthly),
        ),
        basis,
        refType: "accrual",
        refId: `sal:${e._id}:${date}`,
        isDemo: true,
      });
    }
  }
  await db.m.LedgerEntry.collection.insertMany(
    rows.map((r) => ({ ...r, createdAt: new Date(), updatedAt: new Date() })),
    { ordered: false },
  );
  ctx.log(`Accruals: ${rows.length} ledger rows`);
}
/** daily_metrics for 90 days computed from the stored records (same definitions as MetricsService). */
async function seedMetrics(ctx) {
  const { db } = ctx;
  const from = addDays(ctx.today, -90);
  const rows = [];
  const del = await db.m.Parcel.aggregate([
    { $match: { status: "DELIVERED", deliveredAt: { $gte: istToUtc(from, "00:00") } } },
    {
      $group: {
        _id: {
          d: { $dateToString: { date: "$deliveredAt", format: "%Y-%m-%d", timezone: "Asia/Kolkata" } },
          b: "$branchId",
          p: "$partnerId",
        },
        n: { $sum: 1 },
        on: { $sum: { $cond: ["$onTime", 1, 0] } },
      },
    },
  ]);
  const att = await db.m.DeliveryAttempt.aggregate([
    { $match: { finishedAt: { $gte: istToUtc(from, "00:00") } } },
    {
      $group: {
        _id: {
          d: { $dateToString: { date: "$finishedAt", format: "%Y-%m-%d", timezone: "Asia/Kolkata" } },
          b: "$branchId",
        },
        total: { $sum: 1 },
        failed: { $sum: { $cond: [{ $eq: ["$outcome", "FAILED"] }, 1, 0] } },
        firstOk: {
          $sum: { $cond: [{ $and: [{ $eq: ["$attemptNo", 1] }, { $eq: ["$outcome", "DELIVERED"] }] }, 1, 0] },
        },
        firstAll: { $sum: { $cond: [{ $eq: ["$attemptNo", 1] }, 1, 0] } },
      },
    },
  ]);
  const money = await db.m.LedgerEntry.aggregate([
    { $match: { date: { $gte: from } } },
    {
      $group: {
        _id: { d: "$date", b: "$branchId" },
        rev: { $sum: { $cond: [{ $gt: ["$amountPaise", 0] }, "$amountPaise", 0] } },
        cost: { $sum: { $cond: [{ $lt: ["$amountPaise", 0] }, "$amountPaise", 0] } },
      },
    },
  ]);
  const demand = await db.m.Parcel.aggregate([
    { $match: { deliveryDate: { $gte: from, $lt: ctx.today } } },
    { $group: { _id: { d: "$deliveryDate", b: "$branchId", pin: "$pin" }, n: { $sum: 1 } } },
  ]);
  const key = (d, b, p) => `${d}|${b ?? ""}|${p ?? ""}`;
  const agg = new Map();
  for (const x of del) {
    for (const k of [key(x._id.d, x._id.b, null), key(x._id.d, null, x._id.p), key(x._id.d, null, null)]) {
      const cur = agg.get(k) ?? { n: 0, on: 0 };
      cur.n += x.n;
      cur.on += x.on;
      agg.set(k, cur);
    }
  }
  for (const [k, v] of agg) {
    const [d, b, p] = k.split("|");
    const ids = {
      branchId: b ? new Types.ObjectId(b) : null,
      partnerId: p ? new Types.ObjectId(p) : null,
      agentId: null,
    };
    rows.push({ date: d, ...ids, metric: "delivered", value: v.n, basis: "ACTUAL" });
    rows.push({ date: d, ...ids, metric: "onTimeRate", value: v.n ? v.on / v.n : 0, basis: "ACTUAL" });
  }
  const attAgg = new Map();
  for (const x of att) {
    for (const k of [key(x._id.d, x._id.b, null), key(x._id.d, null, null)]) {
      const cur = attAgg.get(k) ?? { total: 0, failed: 0, firstOk: 0, firstAll: 0 };
      cur.total += x.total;
      cur.failed += x.failed;
      cur.firstOk += x.firstOk;
      cur.firstAll += x.firstAll;
      attAgg.set(k, cur);
    }
  }
  for (const [k, v] of attAgg) {
    const [d, b] = k.split("|");
    const ids = { branchId: b ? new Types.ObjectId(b) : null, partnerId: null, agentId: null };
    rows.push({
      date: d,
      ...ids,
      metric: "failedAttemptRate",
      value: v.total ? v.failed / v.total : 0,
      basis: "ACTUAL",
    });
    rows.push({
      date: d,
      ...ids,
      metric: "firstAttemptSuccess",
      value: v.firstAll ? v.firstOk / v.firstAll : 0,
      basis: "ACTUAL",
    });
    rows.push({ date: d, ...ids, metric: "attempts", value: v.total, basis: "ACTUAL" });
  }
  const mAgg = new Map();
  for (const x of money) {
    for (const k of [key(x._id.d, x._id.b, null), key(x._id.d, null, null)]) {
      const cur = mAgg.get(k) ?? { rev: 0, cost: 0 };
      cur.rev += x.rev;
      cur.cost += x.cost;
      mAgg.set(k, cur);
    }
  }
  for (const [k, v] of mAgg) {
    const [d, b] = k.split("|");
    const ids = { branchId: b ? new Types.ObjectId(b) : null, partnerId: null, agentId: null };
    const basis = d.slice(0, 7) < ctx.today.slice(0, 7) ? "ACTUAL" : "ESTIMATE";
    rows.push({ date: d, ...ids, metric: "revenuePaise", value: v.rev, basis: "ACTUAL" });
    rows.push({ date: d, ...ids, metric: "costPaise", value: -v.cost, basis });
    rows.push({ date: d, ...ids, metric: "marginPaise", value: v.rev + v.cost, basis });
  }
  for (const x of demand)
    rows.push({
      date: x._id.d,
      branchId: x._id.b,
      partnerId: null,
      agentId: null,
      metric: `demand.pin.${x._id.pin}`,
      value: x.n,
      basis: "ACTUAL",
    });
  if (rows.length)
    await db.m.DailyMetric.collection.insertMany(
      rows.map((r) => ({ ...r, createdAt: new Date(), updatedAt: new Date() })),
      { ordered: false },
    );
  ctx.log(`daily_metrics: ${rows.length}`);
}
/* ------------------------------------------------------------------ today and tomorrow */
async function seedLiveParcels(ctx, rows, sh) {
  const { db } = ctx;
  const manifests = new Map();
  const mseq = new Map();
  const docs = [];
  const events = [];
  const custody = [];
  for (const r of rows) {
    const b = ctx.branches.get(r.branchCode);
    const partner = ctx.partners.get(r.partnerCode);
    const cust = ctx.customers.get(r.customerCode);
    const mdate = sh.d(r.manifestDate);
    const mk = `${r.partnerCode}:${r.branchCode}:${mdate}`;
    if (!manifests.has(mk)) {
      const n = (mseq.get(`${r.partnerCode}:${mdate}`) ?? 0) + 1;
      mseq.set(`${r.partnerCode}:${mdate}`, n);
      const [m] = await db.m.Manifest.create([
        {
          code: S.manifestCode(r.partnerCode, mdate, n),
          partnerId: partner._id,
          branchId: b._id,
          source: "API",
          status: "RECEIVING",
          idempotencyKey: `seed-${mk}`,
          submittedAt: istToUtc(mdate, "07:00"),
          isDemo: true,
        },
      ]);
      manifests.set(mk, m._id);
    }
    const _id = new Types.ObjectId();
    let receivedAt = r.receivedAt ? sh.t(r.receivedAt) : undefined;
    let status = r.status === "SCHEDULED" ? "SCHEDULED" : r.status;
    let expectedArrival = r.expectedArrival ? sh.t(r.expectedArrival) : undefined;
    // Parcels the generator receives later today have not arrived yet at seed time: keep them manifested.
    if (
      receivedAt &&
      receivedAt.getTime() > ctx.now.getTime() &&
      ["RECEIVED", "AWAITING_SLOT"].includes(String(status))
    ) {
      expectedArrival = receivedAt;
      receivedAt = undefined;
      status = "MANIFESTED";
    }
    docs.push({
      _id,
      code: r.code,
      partnerId: partner._id,
      partnerTrackingId: r.trackingId,
      partnerOrderId: r.orderId,
      manifestId: manifests.get(mk),
      branchId: b._id,
      warehouseId: b.warehouseId,
      customerId: cust._id,
      addressId: "a1",
      deliveryLocation: geo(r.lat, r.lng),
      pin: r.pin,
      class: r.class,
      units: r.units,
      weightGrams: r.weightGrams,
      dims: r.dims,
      fragile: r.fragile,
      declaredValuePaise: r.declaredValuePaise,
      codAmountPaise: r.codAmountPaise,
      promisedBy: sh.d(r.promisedBy),
      status,
      earliestDate: r.earliestDate ? sh.d(r.earliestDate) : receivedAt ? S.earliestDeliveryDate(receivedAt) : undefined,
      deliveryDate: status === "SCHEDULED" ? ctx.today : undefined,
      window: status === "SCHEDULED" ? r.window : undefined,
      windowSource: status === "SCHEDULED" ? r.windowSource : undefined,
      expectedArrival,
      arrivalProb: r.arrivalProb ?? (expectedArrival && status === "MANIFESTED" ? 0.95 : undefined),
      attemptCount: 0,
      rescheduleCount: 0,
      receivedAt,
      zone: receivedAt
        ? S.zoneCode(r.branchCode.slice(0, 3), `${"ABCD"[Number(r.pin) % 4]}${(Number(r.pin) % 4) + 1}`)
        : undefined,
      labelPrintedAt: receivedAt,
      combineOptIn: !!cust.preferences?.combineDeliveries,
      flags: [],
      isDemo: true,
      createdAt: istToUtc(mdate, "07:00"),
      updatedAt: new Date(),
    });
    const actor = { kind: "SYSTEM", name: "Seed" };
    events.push({ parcelId: _id, type: "parcel.manifested", to: "MANIFESTED", at: istToUtc(mdate, "07:00"), actor });
    if (receivedAt) {
      events.push({
        parcelId: _id,
        type: "parcel.received",
        from: "MANIFESTED",
        to: "RECEIVED",
        at: receivedAt,
        actor,
      });
      custody.push({
        parcelId: _id,
        kind: "RECEIVED",
        fromHolder: { type: "PARTNER", id: String(partner._id) },
        toHolder: { type: "WAREHOUSE", id: String(b.warehouseId) },
        manual: false,
        at: receivedAt,
      });
    }
    if (status === "SCHEDULED")
      events.push({
        parcelId: _id,
        type: "parcel.scheduled",
        from: "AWAITING_SLOT",
        to: "SCHEDULED",
        at: istToUtc(addDays(ctx.today, -1), "19:30"),
        actor,
        data: { window: r.window },
      });
  }
  await db.m.Parcel.collection.insertMany(docs, { ordered: false });
  await db.m.ParcelEvent.collection.insertMany(events, { ordered: false });
  if (custody.length) await db.m.CustodyEvent.collection.insertMany(custody, { ordered: false });
  for (const [mk, id] of manifests) {
    const counts = await db.m.Parcel.aggregate([
      { $match: { manifestId: id } },
      { $group: { _id: "$status", n: { $sum: 1 } } },
    ]);
    const total = counts.reduce((t, c) => t + c.n, 0);
    const manifested = counts.find((c) => c._id === "MANIFESTED")?.n ?? 0;
    await db.m.Manifest.updateOne(
      { _id: id },
      {
        $set: { expectedCount: total, receivedCount: total - manifested, status: manifested ? "RECEIVING" : "CLOSED" },
      },
    );
    void mk;
  }
  ctx.log(`Live parcels: ${docs.length} (today scheduled, tomorrow received or manifested)`);
}
/** Today's reservations and slot plan so the scheduled parcels hold real capacity (BR-05). */
export async function seedTodayPlan(db, branchId, date, decisionId) {
  const parcels = await db.m.Parcel.find({ branchId, deliveryDate: date, window: { $ne: null } }).lean();
  const [plan] = await db.m.SlotPlan.create([
    {
      branchId,
      date,
      status: "CLOSED",
      source: "AI",
      decisionId,
      publishedAt: istToUtc(addDays(date, -1), "18:15"),
      summary: {
        forecastParcels: parcels.length,
        receivedParcels: parcels.length,
        agentsRostered: 5,
        expectedAbsent: 0.2,
        capacityUnits: 0,
      },
      isDemo: true,
    },
  ]);
  const branch = await db.m.Branch.findById(branchId).select("code zones pinCodes").lean();
  const zones = zonesOfBranch(branch);
  const zoneOf = (pin) => zoneOfPin(zones, pin);
  const cells = new Map();
  for (const p of parcels) {
    const k = `${p.window}:${zoneOf(p.pin)}`;
    cells.set(k, (cells.get(k) ?? 0) + (p.units ?? 1));
  }
  const slots = await db.m.DeliverySlot.insertMany(
    [...cells.entries()].map(([k, units]) => ({
      branchId,
      planId: plan._id,
      date,
      window: k.split(":")[0],
      zone: k.split(":")[1],
      capacityUnits: Math.ceil(units * 1.25) + 2,
      reservedUnits: units,
      status: "OPEN",
      isDemo: true,
    })),
  );
  const sm = new Map(slots.map((s) => [`${s.window}:${s.zone}`, s._id]));
  const res = await db.m.SlotReservation.insertMany(
    parcels.map((p) => ({
      slotId: sm.get(`${p.window}:${zoneOf(p.pin)}`),
      parcelId: p._id,
      parcelIds: [p._id],
      customerId: p.customerId,
      units: p.units,
      status: "ACTIVE",
      source: p.windowSource === "AUTO" ? "AUTO" : "CUSTOMER",
      date,
      window: p.window,
      isDemo: true,
    })),
  );
  for (const r of res) await db.m.Parcel.updateOne({ _id: r.parcelId }, { $set: { reservationId: r._id } });
  await db.m.SlotPlan.updateOne(
    { _id: plan._id },
    { $set: { "summary.capacityUnits": slots.reduce((t, s) => t + (s.capacityUnits ?? 0), 0) } },
  );
  return plan;
}
async function seedDemoCustomerParcels(ctx) {
  const { db } = ctx;
  const demo = [...ctx.customers.values()].filter((c) => c.status === "ACTIVE");
  const plans = [];
  let seq = 900000;
  const mk = async (c, partnerCode, extra) => {
    const branchCode = c.addresses[0].pin.startsWith("5600")
      ? "BLR-001"
      : c.addresses[0].pin.startsWith("56")
        ? "BLR-001"
        : "HYD-001";
    const b = ctx.branches.get(branchCode);
    const partner = ctx.partners.get(partnerCode);
    seq++;
    const year = Number(ctx.today.slice(0, 4));
    const code = S.parcelCode(branchCode.slice(0, 3), year, seq);
    const [p] = await db.m.Parcel.create([
      {
        code,
        partnerId: partner._id,
        partnerTrackingId: `${partner.trackingPrefix}${seq}`,
        partnerOrderId:
          partnerCode === "AMZ"
            ? `404-${7000000 + seq}-${1000000 + seq}`
            : partnerCode === "FKP"
              ? `OD4${String(seq).padStart(15, "0")}`
              : `MYN-${30000000 + seq}`,
        branchId: b._id,
        warehouseId: b.warehouseId,
        customerId: c._id,
        addressId: "a1",
        deliveryLocation: c.addresses[0].location,
        pin: c.addresses[0].pin,
        class: "S",
        units: 1,
        weightGrams: 900,
        dims: [28, 20, 8],
        declaredValuePaise: 149900,
        codAmountPaise: 0,
        promisedBy: addDays(ctx.today, 2),
        combineOptIn: true,
        flags: [],
        isDemo: true,
        ...extra,
      },
    ]);
    await db.m.ParcelEvent.create([
      {
        parcelId: p._id,
        type: "parcel.manifested",
        to: "MANIFESTED",
        at: istToUtc(addDays(ctx.today, -2), "09:00"),
        actor: { kind: "SYSTEM", name: "Seed" },
      },
      ...(extra.receivedAt
        ? [
            {
              parcelId: p._id,
              type: "parcel.received",
              from: "MANIFESTED",
              to: "RECEIVED",
              at: extra.receivedAt,
              actor: { kind: "SYSTEM", name: "Seed" },
            },
          ]
        : []),
    ]);
    return p;
  };
  const yesterday = istToUtc(addDays(ctx.today, -1), "16:00");
  for (const c of demo) {
    await mk(c, "AMZ", {
      status: "AWAITING_SLOT",
      receivedAt: istToUtc(ctx.today, "08:00"),
      earliestDate: addDays(ctx.today, 1),
    });
    await mk(c, "FKP", {
      status: "SCHEDULED",
      receivedAt: yesterday,
      earliestDate: addDays(ctx.today, 1),
      deliveryDate: addDays(ctx.today, 1),
      window: c.preferences.windows?.[0] ?? "W4",
      windowSource: "CUSTOMER",
    });
    await mk(c, "MYN", {
      status: "SCHEDULED",
      receivedAt: yesterday,
      earliestDate: ctx.today,
      deliveryDate: ctx.today,
      window: S.istMinutes(ctx.now) < 18 * 60 ? "W4" : "W4",
      windowSource: "CUSTOMER",
      codAmountPaise: c.code === "CUS-000001" ? 0 : 89900,
    });
    const delivered = await mk(c, "AMZ", {
      status: "DELIVERED",
      receivedAt: istToUtc(addDays(ctx.today, -4), "15:00"),
      deliveryDate: addDays(ctx.today, -3),
      window: "W3",
      windowSource: "CUSTOMER",
      deliveredAt: istToUtc(addDays(ctx.today, -3), "16:20"),
      closedAt: istToUtc(addDays(ctx.today, -3), "16:20"),
      onTime: true,
      attemptCount: 1,
    });
    await db.m.ParcelEvent.create([
      {
        parcelId: delivered._id,
        type: "parcel.delivered",
        from: "OUT_FOR_DELIVERY",
        to: "DELIVERED",
        at: delivered.deliveredAt,
        actor: { kind: "SYSTEM", name: "Seed" },
      },
    ]);
    plans.push({ c, delivered });
  }
  // Tomorrow's scheduled demo parcels need an OPEN plan for tomorrow when the seed runs after 18:15, else a provisional one.
  ctx.log("Demo customers: awaiting window, scheduled tomorrow, out for delivery today, delivered");
  ctx.demoDelivered = plans;
}
async function seedOpenItems(ctx) {
  const { db } = ctx;
  for (const b of ctx.branches.values()) {
    await db.m.LeaveRequest.create({
      agentId: [...ctx.employees.values()].find((e) => String(e.branchId) === String(b._id))._id,
      branchId: b._id,
      from: addDays(ctx.today, 3),
      to: addDays(ctx.today, 4),
      type: "CASUAL",
      reason: "Family function",
      status: "PENDING",
      isDemo: true,
    });
  }
  // One dead webhook for FKP so the replay button has something to replay.
  const fkp = ctx.partners.get("FKP");
  const sample = await db.m.Parcel.findOne({ partnerId: fkp._id, status: "DELIVERED" }).lean();
  if (sample)
    await db.m.WebhookDelivery.create({
      partnerId: fkp._id,
      event: "shipment.delivered",
      payload: {
        id: `evt_seed_dead_${sample.code}`,
        type: "shipment.delivered",
        occurredAt: sample.deliveredAt,
        data: { trackingId: sample.partnerTrackingId, saarvynId: sample.code, onTime: sample.onTime },
      },
      eventId: `evt_seed_dead_${sample.code}`,
      attempt: 7,
      status: "DEAD",
      nextAttemptAt: new Date(),
      responseCode: 500,
      responseMs: 240,
      lastError: "HTTP 500",
      isDemo: true,
    });
  ctx.log("Open items: leave requests, dead webhook");
}
async function seedCounters(ctx) {
  const { db } = ctx;
  const year = Number(ctx.today.slice(0, 4));
  for (const city of ["HYD", "BLR"]) {
    const last = await db.m.Parcel.find({ code: { $regex: `^SAR-${city}-${year}-\\d{6}$` } })
      .sort({ code: -1 })
      .limit(1)
      .lean();
    const n = last[0] ? Number(last[0].code.slice(-6)) : 0;
    await db.m.Counter.updateOne({ _id: S.counterKey.parcel(city, year) }, { $max: { seq: n } }, { upsert: true });
    const lr = await db.m.ReturnRequest.find({ code: { $regex: `^RET-${city}-${year}-` } })
      .sort({ code: -1 })
      .limit(1)
      .lean();
    await db.m.Counter.updateOne(
      { _id: S.counterKey.return(city, year) },
      { $max: { seq: lr[0] ? Number(lr[0].code.slice(-6)) : 0 } },
      { upsert: true },
    );
  }
  // Manifests (per partner and day), incidents (per city and year) and AI decisions (per day and city) seeded with codes.
  const maxBy = async (col, re, key) => {
    const best = new Map();
    for (const d of await col.find({}).select("code").lean()) {
      const m = d.code?.match(re);
      if (m) best.set(key(m), Math.max(best.get(key(m)) ?? 0, Number(m[m.length - 1])));
    }
    for (const [k, seq] of best) await db.m.Counter.updateOne({ _id: k }, { $max: { seq } }, { upsert: true });
  };
  const iso = (c) => `${c.slice(0, 4)}-${c.slice(4, 6)}-${c.slice(6, 8)}`;
  await maxBy(db.m.Manifest, /^MAN-([A-Z0-9]+)-(\d{8})-(\d{4})$/, (m) => S.counterKey.manifest(m[1], iso(m[2])));
  await maxBy(db.m.Incident, /^INC-([A-Z]{3})-(\d{4})-(\d{6})$/, (m) => S.counterKey.incident(m[1], Number(m[2])));
  await maxBy(db.m.AiDecision, /^AID-(\d{8})-([A-Z]{3})-(\d{4})$/, (m) => S.counterKey.decision(iso(m[1]), m[2]));
  await maxBy(db.m.SupportTicket, /^TKT-(\d{4})-(\d{6})$/, (m) => S.counterKey.ticket(Number(m[1])));
  await maxBy(db.m.Employee, /^SAR-([A-Z]{3})-([A-Z])(\d{3})$/, (m) => S.counterKey.employee(m[1], m[2]));
  await maxBy(db.m.DataRequest, /^DR-(\d{4})-(\d{4})$/, (m) => S.counterKey.dataRequest(Number(m[1])));
  const lc = await db.m.Customer.find({}).sort({ code: -1 }).limit(1).lean();
  await db.m.Counter.updateOne(
    { _id: "customer" },
    { $max: { seq: lc[0] ? Number(lc[0].code.slice(4)) : 0 } },
    { upsert: true },
  );
  for (const city of ["HYD", "BLR"]) {
    await db.m.Counter.updateOne({ _id: S.counterKey.employee(city, "A") }, { $max: { seq: 5 } }, { upsert: true });
    await db.m.Counter.updateOne({ _id: S.counterKey.employee(city, "W") }, { $max: { seq: 1 } }, { upsert: true });
    await db.m.Counter.updateOne({ _id: S.counterKey.employee(city, "M") }, { $max: { seq: 1 } }, { upsert: true });
  }
}
export const DEMO_KEYS = DEMO_ACCOUNTS;
export { codeHash };
/** History generated for the anchor day can run past the seed time; nothing may be dated in the future. */
async function clampFuture(ctx) {
  const { db, now } = ctx;
  const back = new Date(now.getTime() - 5 * 60_000);
  await db.m.ParcelEvent.collection.updateMany({ at: { $gt: now } }, { $set: { at: back } });
  await db.m.CustodyEvent.collection.updateMany({ at: { $gt: now } }, { $set: { at: back } });
  for (const f of ["closedAt", "deliveredAt", "updatedAt"])
    await db.m.Parcel.collection.updateMany({ [f]: { $gt: now } }, { $set: { [f]: back } });
}
