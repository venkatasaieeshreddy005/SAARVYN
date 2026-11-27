/** Optional separate worker process: background jobs and the outbox relay without the HTTP server. */
process.env.RUN_WORKER = process.env.RUN_WORKER ?? "true";
process.env.RUN_SCHEDULERS = process.env.RUN_SCHEDULERS ?? "true";
const { createContainer } = await import("./app.js");
const { logger } = await import("./common/logger.js");
const container = await createContainer().catch((e) => {
  logger.error({ err: e }, "worker failed to start");
  process.exit(1);
});
logger.info("SAARVYN worker running");
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => void container.close().then(() => process.exit(0)));
