import mongoose from "mongoose";
import { MODEL_DEFS } from "./schemas.js";
/** Holds the Mongo connection and every model. Injected everywhere as `Db`. */
export class Db {
  constructor(conn) {
    this.conn = conn;
    const out = {};
    for (const [name, def] of Object.entries(MODEL_DEFS)) {
      out[name] = conn.models[name] ?? conn.model(name, def.schema, def.collection);
    }
    this.m = out;
  }
  static async connect(uri) {
    mongoose.set("strictQuery", true);
    const conn = mongoose.createConnection(uri, { serverSelectionTimeoutMS: 15000, maxPoolSize: 50 });
    await conn.asPromise();
    return new Db(conn);
  }
  /**
   * Upgrades data from version 1, where slot capacity was per PIN code: those plans, slots and reservations are
   * removed (the demo is rebuilt for the day on start). Runs before the indexes are created.
   */
  async migrateLegacy() {
    const legacy = await this.m.DeliverySlot.exists({ zone: { $exists: false } });
    if (!legacy) return false;
    const plans = await this.m.DeliverySlot.distinct("planId", { zone: { $exists: false } });
    await this.m.SlotReservation.deleteMany({});
    await this.m.DeliverySlot.deleteMany({ planId: { $in: plans } });
    await this.m.SlotPlan.deleteMany({ _id: { $in: plans } });
    await this.m.Settings.updateOne({ _id: "company" }, { $unset: { "demo.lastResetAt": "" } });
    return true;
  }
  async syncIndexes() {
    await this.migrateLegacy().catch(() => undefined);
    for (const name of Object.keys(MODEL_DEFS)) {
      await this.m[name].createCollection().catch(() => undefined);
      await this.m[name].syncIndexes();
    }
  }
  /**
   * Runs fn inside a MongoDB transaction (05 §9). Retries transient transaction errors.
   * If a session is passed in, the caller's transaction is reused.
   */
  async tx(fn, outer) {
    if (outer) return fn(outer);
    const session = await this.conn.startSession();
    try {
      let result;
      await session.withTransaction(
        async () => {
          result = await fn(session);
        },
        { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
      );
      return result;
    } finally {
      await session.endSession();
    }
  }
  async close() {
    await this.conn.close();
  }
  /** Called by the container on shutdown. */
  async onModuleDestroy() {
    await this.close();
  }
}
