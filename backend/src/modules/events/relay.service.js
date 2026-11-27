import { config } from "../../config.js";
import { DB } from "../../common/core.js";
import { logger } from "../../common/logger.js";
import { redis } from "../../common/redis.js";
import { EventBus } from "./bus.js";
/** outbox.relay (07 §1): every 1 s, batches of 200 → in process bus and Redis Stream `sar:events`. */
export class OutboxRelay {
  static {
    this.inject = [DB, EventBus];
  }
  constructor(db, bus) {
    this.db = db;
    this.bus = bus;
    this.timer = null;
    this.running = false;
  }
  onModuleInit() {
    if (config().NODE_ENV === "test" || process.env.SAR_NO_RELAY === "1") return;
    this.timer = setInterval(() => void this.flush(), 1000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  /** Publishes pending events; returns how many were processed. Tests call this directly. */
  async flush(max = 200) {
    if (this.running) return 0;
    this.running = true;
    let total = 0;
    try {
      for (;;) {
        const stale = new Date(Date.now() - 30_000);
        const batch = await this.db.m.OutboxEvent.find({
          publishedAt: null,
          attempts: { $lt: 10 },
          $or: [{ claimedAt: null }, { claimedAt: { $lt: stale } }],
        })
          .sort({ occurredAt: 1 })
          .limit(max)
          .lean();
        if (!batch.length) break;
        const ids = batch.map((b) => b._id);
        const now = new Date();
        await this.db.m.OutboxEvent.updateMany({ _id: { $in: ids }, publishedAt: null }, { $set: { claimedAt: now } });
        for (const ev of batch) {
          const e = ev.payload;
          const failures = await this.bus.publish(e);
          try {
            await redis().xadd("sar:events", "MAXLEN", "~", "10000", "*", "type", e.type, "event", JSON.stringify(e));
          } catch {
            /* Redis stream is best effort */
          }
          if (failures.length) {
            logger.warn({ event: e.type, failures }, "event consumer failed");
            await this.db.m.OutboxEvent.updateOne(
              { _id: ev._id },
              {
                $set: { publishedAt: new Date(), lastError: failures.join("; ").slice(0, 500) },
                $inc: { attempts: 1 },
              },
            );
          } else {
            await this.db.m.OutboxEvent.updateOne(
              { _id: ev._id },
              { $set: { publishedAt: new Date() }, $inc: { attempts: 1 } },
            );
          }
          total++;
        }
        if (batch.length < max) break;
      }
    } finally {
      this.running = false;
    }
    return total;
  }
}
