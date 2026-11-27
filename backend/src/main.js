/** Starts the SAARVYN API (with background jobs and realtime) on PORT, 4000 by default. */
import { createApp } from "./app.js";
import { logger } from "./common/logger.js";

const api = await createApp({ listen: true }).catch((e) => {
  logger.error({ err: e }, "API failed to start");
  process.exit(1);
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => void api.close().then(() => process.exit(0)));
