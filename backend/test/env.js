/** Test environment: separate database and Redis db, AI engine unreachable so every fallback path is exercised. */
export function testEnv() {
  Object.assign(process.env, {
    NODE_ENV: "test",
    DEMO_MODE: "true",
    MONGO_URI:
      process.env.TEST_MONGO_URI ?? "mongodb://localhost:27017/saarvyn_test?replicaSet=rs0&directConnection=true",
    REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6379/1",
    SIE_URL: "http://127.0.0.1:9",
    SMTP_PORT: "1",
    RUN_WORKER: "false",
    RUN_SCHEDULERS: "false",
    SAR_NO_RELAY: "1",
    STORAGE_DIR: "storage/test",
  });
}
