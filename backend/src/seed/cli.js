process.env.RUN_WORKER = "false";
process.env.RUN_SCHEDULERS = "false";
process.env.SAR_NO_RELAY = "1";
import { PLANNED_CITIES } from "@saarvyn/shared";
import { config } from "../config.js";
import { createContainer } from "../app.js";
import { DB } from "../common/core.js";
import { hashPassword } from "../common/crypto.js";
import { closeRedis, redis } from "../common/redis.js";
import { geo } from "../db/schemas.js";
import { OutboxRelay } from "../modules/events/relay.service.js";
import { seedLive } from "./live.js";
import { seedDemo } from "./seed.js";
async function base(db) {
  const c = config();
  await db.syncIndexes();
  await db.m.Settings.updateOne(
    { _id: "company" },
    { $setOnInsert: { demo: { enabled: c.DEMO_MODE }, aiServices: {}, autonomyDefault: "AUTO" } },
    { upsert: true },
  );
  for (const p of PLANNED_CITIES)
    await db.m.Branch.updateOne(
      { code: p.code },
      {
        $setOnInsert: {
          code: p.code,
          city: p.city,
          state: p.state,
          status: "PLANNED",
          location: geo(p.lat, p.lng),
          pinCodes: [],
        },
      },
      { upsert: true },
    );
  if (!c.SUPER_ADMIN_EMAIL || !c.SUPER_ADMIN_PASSWORD)
    throw new Error("Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD in .env for seed:base.");
  if (await db.m.User.exists({ role: "SUPER_ADMIN" })) {
    console.info("A Super Admin already exists; nothing to create.");
    return;
  }
  await db.m.User.create({
    username: c.SUPER_ADMIN_EMAIL.split("@")[0].toLowerCase(),
    name: "Owner",
    email: c.SUPER_ADMIN_EMAIL.toLowerCase(),
    role: "SUPER_ADMIN",
    status: "ACTIVE",
    passwordHash: await hashPassword(c.SUPER_ADMIN_PASSWORD),
    mustChangePassword: true,
  });
  console.info("Base seed complete: settings, 16 planned cities and the Super Admin.");
}
/** demo-auto (Docker start): reseed only when the database is empty or was seeded on an earlier day (IST). */
async function seededToday(db) {
  const s = await db.m.Settings.findById("company").select("demo").lean();
  const last = s?.demo?.lastResetAt;
  if (!last || !(await db.m.User.exists({ username: "owner.admin" }))) return false;
  const ist = (d) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  return ist(new Date(last)) === ist(new Date());
}
async function main() {
  const mode = process.argv[2] ?? "demo";
  const app = await createContainer();
  const db = app.get(DB);
  const started = Date.now();
  try {
    if (mode === "base") await base(db);
    else if (mode === "demo-auto" && (await seededToday(db))) {
      console.info("Demo data is already seeded for today. Nothing to do.");
    } else {
      if (!config().DEMO_MODE) throw new Error("seed:demo needs DEMO_MODE=true.");
      // Tells a running backend that the demo is being rebuilt, so it waits before filling rosters.
      await redis().set("sar:demo:seeding", String(Date.now()), "EX", 1800);
      const r = await seedDemo(db, { log: (s) => console.info(s) });
      await seedLive(app, { log: (s) => console.info(s) });
      await redis().del("sar:demo:seeding");
      const n = await app.get(OutboxRelay).flush(5000);
      console.info(`Published ${n} outbox events.`);
      console.info(JSON.stringify(r.counts));
      console.info(
        `Demo ready in ${Math.round((Date.now() - started) / 1000)} s. Sign in at ${config().WEB_ORIGIN}/login with a demo username and password (docs/guide/02-ACCOUNTS.md).`,
      );
    }
  } finally {
    await app.close();
    await closeRedis();
  }
}
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
