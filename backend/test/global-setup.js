import { testEnv } from "./env.js";
/** Seeds the demo dataset once into the test database (about 90 s). Tests then work on their own records. */
export default async function globalSetup() {
  testEnv();
  const { createContainer } = await import("../src/app.js");
  const { DB } = await import("../src/common/core.js");
  const { seedDemo } = await import("../src/seed/seed.js");
  const { seedLive } = await import("../src/seed/live.js");
  const { closeRedis, redis } = await import("../src/common/redis.js");
  await redis().flushdb();
  const app = await createContainer({ init: false });
  const db = app.get(DB);
  if (!process.env.TEST_SKIP_SEED || !(await db.m.User.exists({ username: "owner.admin" }))) {
    await seedDemo(db);
    await seedLive(app, { trainModels: false });
    // Publish the seed's outbox backlog so tests only see their own events.
    const { OutboxRelay } = await import("../src/modules/events/relay.service.js");
    await app.get(OutboxRelay).flush(100_000);
  }
  await app.close();
  await closeRedis();
}
