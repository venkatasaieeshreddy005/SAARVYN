import { createAdapter } from "@socket.io/redis-adapter";
import { Server } from "socket.io";
import { config } from "../../config.js";
import { verifyAccess } from "../../common/crypto.js";
import { DB } from "../../common/core.js";
import { newRedis } from "../../common/redis.js";
/** 07 §4: Socket.IO namespace /rt, rooms from scope, Redis adapter for multiple API instances. */
export class RealtimeGateway {
  static {
    this.inject = [DB];
  }
  constructor(db) {
    this.db = db;
    this.clients = [];
  }
  /**
   * Starts Socket.IO on the API's HTTP server: namespace /rt, signed in users only. With Redis the adapter shares
   * events between several API processes, so a delivery saved by one process reaches screens connected to another.
   */
  attach(httpServer) {
    const c = config();
    const io = new Server(httpServer, {
      cors: {
        // Allow the website and same origin calls (no Origin header, or a forwarding proxy).
        origin: (origin, cb) => cb(null, !origin || origin === c.WEB_ORIGIN ? (origin ?? true) : false),
        credentials: true,
      },
    });
    if (c.NODE_ENV !== "test") {
      try {
        const pub = newRedis();
        const sub = pub.duplicate();
        this.clients.push(pub, sub);
        io.adapter(createAdapter(pub, sub));
      } catch {
        /* single instance without the Redis adapter */
      }
    }
    this.io = io;
    this.server = io.of("/rt");
    this.server.on("connection", (socket) => void this.handleConnection(socket));
    return io;
  }
  async handleConnection(socket) {
    const token = socket.handshake.auth?.token ?? socket.handshake.query?.token;
    try {
      if (!token) throw new Error("no token");
      const c = await verifyAccess(token);
      const user = await this.db.m.User.findById(c.sub).select("tokenVersion status").lean();
      if (!user || user.tokenVersion !== c.tv || user.status !== "ACTIVE") throw new Error("revoked");
      const rooms = [`user:${c.sub}`];
      const branch = c.actingBranchId ?? c.branchId;
      if ((c.role === "SUPER_ADMIN" || c.role === "OPS_ADMIN") && !c.actingBranchId) rooms.push("company");
      if (branch && ["BRANCH_MANAGER", "WAREHOUSE_OPERATOR", "SUPER_ADMIN", "OPS_ADMIN"].includes(c.role))
        rooms.push(`branch:${branch}`);
      if (c.role === "DELIVERY_AGENT" && c.employeeId) rooms.push(`agent:${c.employeeId}`);
      if (c.role === "CUSTOMER" && c.customerId) rooms.push(`customer:${c.customerId}`);
      if (c.role === "PARTNER_USER" && c.partnerId) rooms.push(`partner:${c.partnerId}`);
      if (c.role === "SUPPORT_EXECUTIVE") rooms.push("support");
      await socket.join(rooms);
      socket.emit("ready", { rooms });
    } catch {
      socket.emit("error", { code: "UNAUTHENTICATED" });
      socket.disconnect(true);
    }
  }
  async onModuleDestroy() {
    await new Promise((ok) => (this.io ? this.io.close(() => ok()) : ok()));
    await Promise.all(this.clients.map((c) => c.quit().catch(() => undefined)));
  }
}
export class RealtimeService {
  static {
    this.inject = [RealtimeGateway];
  }
  constructor(gw) {
    this.gw = gw;
  }
  /** Payloads are small diffs {type, id, patch}; clients update their query cache. */
  emit(room, event, payload) {
    try {
      this.gw.server?.to(room).emit(event, payload);
    } catch {
      /* no socket server in scripts and tests */
    }
  }
  connectedCount() {
    try {
      return this.gw.server?.sockets?.size ?? 0;
    } catch {
      return 0;
    }
  }
}
