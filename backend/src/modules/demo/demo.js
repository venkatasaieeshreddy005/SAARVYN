import { Container } from "../../common/container.js";
import * as S from "@saarvyn/shared";
import { PARTNER_SEEDS, addDays, istDate, istMinutes } from "@saarvyn/shared";
import { config } from "../../config.js";
import { AuditService, DB, SettingsService } from "../../common/core.js";
import { decrypt } from "../../common/crypto.js";

import { AppError } from "../../common/errors.js";
import { logger } from "../../common/logger.js";
import { SIMULATOR } from "../../common/principal.js";
import { redis, withLock } from "../../common/redis.js";
import { seedLive } from "../../seed/live.js";
import { seedDemo } from "../../seed/seed.js";
import { DeliveryService } from "../delivery/delivery.js";
import { IngestService } from "../manifests/ingest.service.js";
import { OtpService } from "../parcels/otp.service.js";

import { SchedulingService } from "../scheduling/scheduling.service.js";
import { WarehouseService } from "../warehouse/warehouse.js";
import { JobsService } from "../jobs/jobs.js";
import { RealtimeService } from "../realtime/realtime.js";
import { NotificationsService } from "../notifications/notifications.service.js";
const FIRST = [
  "Sai",
  "Lakshmi",
  "Karthik",
  "Divya",
  "Amit",
  "Neha",
  "Imran",
  "Ayesha",
  "Harish",
  "Chaitra",
  "Sourav",
  "Hetal",
];
const LAST = ["Reddy", "Rao", "Gowda", "Shetty", "Iyer", "Nair", "Sharma", "Khan", "Patel", "Das"];
/** Builds Partner API shipments (11 §8) with optional invalid rows. */
export function buildShipments(input, pins, city) {
  const out = [];
  const total = input.classMix.S + input.classMix.M + input.classMix.L || 1;
  const stamp = Date.now().toString(36).toUpperCase();
  for (let i = 0; i < input.count; i++) {
    const r = Math.random() * total;
    const cls = r < input.classMix.S ? "S" : r < input.classMix.S + input.classMix.M ? "M" : "L";
    const dims = { S: [30, 22, 10], M: [50, 35, 20], L: [90, 50, 40] }[cls];
    const weight = {
      S: 300 + Math.floor(Math.random() * 1600),
      M: 2100 + Math.floor(Math.random() * 5800),
      L: 8100 + Math.floor(Math.random() * 10000),
    }[cls];
    const first = FIRST[Math.floor(Math.random() * FIRST.length)];
    const last = LAST[Math.floor(Math.random() * LAST.length)];
    const pin = pins[Math.floor(Math.random() * pins.length)];
    const n = Math.floor(Math.random() * 900) + 100;
    const value = (300 + Math.floor(Math.random() * 9000)) * 100;
    out.push({
      trackingId: `${input.partnerCode}-SIM-${stamp}-${i + 1}`,
      orderId:
        input.partnerCode === "AMZ"
          ? `404-${1000000 + Math.floor(Math.random() * 8999999)}-${1000000 + Math.floor(Math.random() * 8999999)}`
          : input.partnerCode === "FKP"
            ? `OD4${String(Math.floor(Math.random() * 1e15)).padStart(15, "0")}`
            : `MYN-${10000000 + Math.floor(Math.random() * 89999999)}`,
      customer: {
        name: `${first} ${last}`,
        email: `${first.toLowerCase()}.${last.toLowerCase()}.${n}@saarvyn.test`,
        phone: `+91${6 + Math.floor(Math.random() * 4)}${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`,
      },
      address: {
        line1: `Flat ${100 + Math.floor(Math.random() * 1100)}, Sunrise Enclave`,
        line2: "Road No 4",
        locality: pin.locality,
        city,
        pin: pin.pin,
      },
      parcel: {
        weightGrams: weight,
        lengthCm: dims[0],
        widthCm: dims[1],
        heightCm: dims[2],
        fragile: Math.random() < 0.09,
        declaredValuePaise: value,
        codAmountPaise: Math.random() * 100 < input.codPct ? value : 0,
      },
      promisedBy: addDays(istDate(), input.promisedOffsetDays),
    });
  }
  if (input.includeInvalid) {
    out.push({
      ...out[0],
      trackingId: `${input.partnerCode}-SIM-${stamp}-BADPIN`,
      address: { ...out[0].address, pin: "110001" },
    });
    out.push({
      ...out[0],
      trackingId: `${input.partnerCode}-SIM-${stamp}-HEAVY`,
      parcel: { ...out[0].parcel, weightGrams: 32000 },
    });
  }
  return out;
}
export class SimulatorService {
  static {
    this.inject = [
      DB,
      SettingsService,
      DeliveryService,
      WarehouseService,
      SchedulingService,
      IngestService,
      RealtimeService,
      NotificationsService,
      Container,
    ];
  }
  constructor(db, settings, delivery, warehouse, scheduling, ingest, rt, notify, container) {
    this.db = db;
    this.settings = settings;
    this.delivery = delivery;
    this.warehouse = warehouse;
    this.scheduling = scheduling;
    this.ingest = ingest;
    this.rt = rt;
    this.notify = notify;
    this.container = container;
    this.timer = null;
    this.dayTimer = null;
    this.ticking = false;
  }
  onModuleInit() {
    if (!config().DEMO_MODE || config().NODE_ENV === "test" || !config().RUN_WORKER) return;
    this.timer = setInterval(() => void this.tick(), 2000);
    // The demo always shows "today": shortly after midnight (IST) the data is rebuilt for the new day.
    this.dayTimer = setInterval(() => void this.refreshForNewDay(), 5 * 60_000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.dayTimer) clearInterval(this.dayTimer);
  }
  /** Rebuilds the demo for today when it was last built on an earlier day (runs from 00:10 IST). */
  async refreshForNewDay() {
    if (istMinutes() < 10) return;
    const last = (await this.db.m.Settings.findById("company").select("demo").lean())?.demo?.lastResetAt;
    const ist = (d) => new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(0, 10);
    if (last && ist(last) === istDate()) return;
    await withLock("demo:dailyRefresh", 900, async () => {
      logger.info("Rebuilding the demo data for the new day");
      await redis().set("sar:demo:seeding", String(Date.now()), "EX", 1800);
      try {
        await seedDemo(this.db, {});
        await seedLive(this.container, {});
      } finally {
        await redis().del("sar:demo:seeding");
      }
    }).catch((e) => logger.error({ err: e }, "daily demo refresh failed"));
  }
  async state() {
    const s = (await this.db.m.Settings.findById("company").select("simulator").lean())?.simulator;
    const last = Number(
      (await redis()
        .get("sar:demo:lastActivity")
        .catch(() => null)) ?? 0,
    );
    return { ...(s ?? {}), apiKeys: undefined, lastActivityAt: last ? new Date(last).toISOString() : null };
  }
  /** Simulated clock: real time at 1x, compressed at 5x and 20x from the moment the speed was set. */
  simNow(s) {
    if (!s.startedAt || !s.speed || s.speed === 1) return new Date();
    const elapsed = Date.now() - Date.parse(s.startedAt);
    return new Date(Date.parse(s.simStart ?? s.startedAt) + elapsed * s.speed);
  }
  async start(by) {
    await this.db.m.Settings.updateOne(
      { _id: "company" },
      {
        $set: {
          "simulator.running": true,
          "simulator.startedAt": new Date().toISOString(),
          "simulator.simStart": new Date().toISOString(),
          "simulator.speed": (await this.state()).speed ?? 1,
        },
      },
    );
    await redis()
      .set("sar:demo:lastActivity", String(Date.now()), "EX", 7200)
      .catch(() => undefined);
    this.settings.invalidate();
    if (by) logger.info({ by: by.name }, "simulator started");
    return this.state();
  }
  async stop() {
    await this.db.m.Settings.updateOne({ _id: "company" }, { $set: { "simulator.running": false } });
    return this.state();
  }
  async setSpeed(speed) {
    const s = await this.state();
    const nowSim = this.simNow(s);
    await this.db.m.Settings.updateOne(
      { _id: "company" },
      {
        $set: {
          "simulator.speed": speed,
          "simulator.startedAt": new Date().toISOString(),
          "simulator.simStart": nowSim.toISOString(),
        },
      },
    );
    return this.state();
  }
  /** demo.simulatorTick (every 2 s while running) and demo.idleStop (30 min without demo activity). */
  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const s = await this.state();
      if (!s.running) return;
      const last = s.lastActivityAt ? Date.parse(s.lastActivityAt) : 0;
      if (Date.now() - last > 30 * 60_000) {
        await this.stop();
        logger.info("simulator stopped after 30 minutes without demo activity");
        return;
      }
      await withLock("demo:tick", 10, async () => {
        const now = this.simNow(s);
        await this.moveAndDeliver(now);
        await this.manifestWaves(now);
        await this.receiveArrivals();
        await this.customersChoose();
        await this.occasional(now);
        await this.db.m.Settings.updateOne(
          { _id: "company" },
          {
            $set: { "simulator.lastTickAt": new Date().toISOString(), "simulator.simTime": now.toISOString() },
            $inc: { "simulator.events": 1 },
          },
        );
        this.rt.emit("company", "simulator.tick", {
          type: "simulator",
          id: "sim",
          patch: { simTime: now.toISOString(), speed: s.speed ?? 1 },
        });
      });
    } catch (e) {
      logger.warn({ err: e.message }, "simulator tick failed");
    } finally {
      this.ticking = false;
    }
  }
  /** Agents move along their routes, arrive, and deliver or fail through the real delivery service. */
  async moveAndDeliver(now) {
    const date = istDate();
    const demoCust = new Set(
      (await this.db.m.Customer.find({ isDemo: true, status: "ACTIVE" }).select("_id").lean()).map((c) =>
        String(c._id),
      ),
    );
    const routes = await this.db.m.Route.find({ date, status: "ACTIVE" }).lean();
    for (const r of routes) {
      const agent = await this.db.m.Employee.findById(r.agentId).lean();
      if (!agent) continue;
      const p = {
        kind: "USER",
        role: "DELIVERY_AGENT",
        userId: String(agent.userId),
        employeeId: String(agent._id),
        branchId: String(agent.branchId),
        name: agent.name,
        simulated: true,
      };
      const next = r.stops.find((x) => x.status === "PENDING" || x.status === "ARRIVED");
      if (!next?.location) continue;
      const target = { lat: next.location.coordinates[1], lng: next.location.coordinates[0] };
      const lastLoc = await this.db.m.AgentLocation.findOne({ agentId: agent._id }).sort({ at: -1 }).lean();
      const cur = lastLoc?.location
        ? { lat: lastLoc.location.coordinates[1], lng: lastLoc.location.coordinates[0] }
        : target;
      const dist = S.haversineMeters(cur, target);
      // Only agents who have started their shift (with the warehouse start code) are driven by the simulator.
      const att = await this.db.m.Attendance.findOne({ agentId: agent._id, date }).lean();
      if (!att?.checkInAt || att.checkOutAt) continue;
      if (dist > 80) {
        // Move toward the stop at about 22 km/h of simulated time per 2 s tick.
        const speed = await this.speed();
        const step = Math.min(1, ((22_000 / 3600) * 2 * speed) / dist);
        const pt = { lat: cur.lat + (target.lat - cur.lat) * step, lng: cur.lng + (target.lng - cur.lng) * step };
        if (!lastLoc || Date.now() - lastLoc.at.getTime() >= 15_000)
          await this.delivery
            .location(p, { points: [{ at: new Date().toISOString(), lat: pt.lat, lng: pt.lng, speedKmh: 22 }] })
            .catch(() => undefined);
        else
          this.rt.emit(`branch:${agent.branchId}`, "map.agent", {
            type: "agent",
            id: String(agent._id),
            patch: { lat: pt.lat, lng: pt.lng, name: agent.name },
          });
        continue;
      }
      if (next.etaStart && next.etaStart.getTime() > now.getTime()) continue;
      const parcels = await this.db.m.Parcel.find({
        _id: { $in: next.parcelIds ?? [] },
        status: "OUT_FOR_DELIVERY",
      }).lean();
      // Demo customers' parcels are never acted on, so a visitor can try the flow.
      if (!parcels.length || parcels.some((x) => demoCust.has(String(x.customerId)))) continue;
      try {
        const { attemptId } = await this.delivery.arrive(p, String(r._id), next.seq, target);
        for (const x of parcels) await this.delivery.scanAt(p, attemptId, { code: x.code, manual: false });
        const risk = parcels[0].riskScore ?? 0.065;
        if (Math.random() < risk) {
          await this.db.m.DeliveryAttempt.updateOne(
            { _id: attemptId },
            { $set: { waitStartedAt: new Date(Date.now() - 11 * 60_000), callTappedAt: new Date() } },
          );
          await this.delivery.fail(p, attemptId, {
            reason: "CUSTOMER_UNAVAILABLE",
            note: "Simulated: no answer at the door",
          });
          continue;
        }
        const cod = parcels.reduce((t, x) => t + (x.codAmountPaise ?? 0), 0);
        if (cod)
          await this.delivery.cod(p, attemptId, {
            mode: Math.random() < 0.6 ? "CASH" : "UPI_SIMULATED",
            amountPaise: cod,
            upiRef: `SIM${Date.now().toString(36).toUpperCase()}`,
          });
        // Correct OTP via the internal test hook, wrong in 1% of cases to show locks.
        // The code is issued at arrival, so read it fresh.
        const fresh = await this.db.m.Parcel.findById(parcels[0]._id).select("otp").lean();
        const code = Math.random() < 0.01 ? "000000" : (OtpService.reveal(fresh?.otp) ?? "000000");
        const done = await this.delivery.verifyOtp(p, attemptId, {
          otp: code,
          receiver: { type: "CUSTOMER", name: "Customer" },
          location: target,
        });
        // About a third of simulated customers answer the feedback questions.
        if (done?.outcome === "DELIVERED" && Math.random() < 0.34) {
          const ok = done.onTime !== false;
          const r = () => Math.max(1, Math.min(5, Math.round((ok ? 4.5 : 3.1) + (Math.random() - 0.5) * 1.6)));
          await this.db.m.Feedback.updateOne(
            { parcelId: parcels[0]._id, submittedAt: null },
            {
              $set: {
                ratings: { onTime: ok ? 5 : 2, courtesy: r(), condition: Math.max(4, r()), updates: r(), overall: r() },
                submittedAt: new Date(),
              },
            },
          );
        }
      } catch (e) {
        logger.debug?.({ err: e.message }, "simulated stop skipped");
      }
    }
  }
  async speed() {
    return (await this.state()).speed ?? 1;
  }
  /** Manifest waves at 07:00, 11:00 and 15:00 simulated time (30 to 60 parcels each) through the Partner API. */
  async manifestWaves(now) {
    const mins = istMinutes(now);
    for (const wave of [7 * 60, 11 * 60, 15 * 60]) {
      if (mins < wave || mins > wave + 30) continue;
      const key = `sar:sim:wave:${istDate(now)}:${wave}`;
      if (!(await redis().set(key, "1", "EX", 86400, "NX"))) continue;
      for (const lb of S.LIVE_BRANCHES) {
        const partner = PARTNER_SEEDS[Math.floor(Math.random() * PARTNER_SEEDS.length)];
        await this.push({
          partnerCode: partner.code,
          branchCode: lb.code,
          count: 30 + Math.floor(Math.random() * 31),
          classMix: { S: 62, M: 30, L: 8 },
          codPct: 20,
          promisedOffsetDays: 2,
          includeInvalid: false,
        }).catch((e) => logger.warn({ err: e.message }, "wave failed"));
      }
    }
  }
  /** Warehouse receive scans for arriving manifests at a realistic pace (a few parcels per tick). */
  async receiveArrivals() {
    const open = await this.db.m.Manifest.find({
      status: { $in: ["OPEN", "RECEIVING"] },
      submittedAt: { $lte: new Date(Date.now() - 60_000) },
    })
      .limit(3)
      .lean();
    for (const m of open) {
      const wo = await this.db.m.User.findOne({
        role: "WAREHOUSE_OPERATOR",
        branchId: m.branchId,
        status: "ACTIVE",
      }).lean();
      if (!wo) continue;
      const p = {
        kind: "USER",
        role: "WAREHOUSE_OPERATOR",
        userId: String(wo._id),
        branchId: String(m.branchId),
        name: wo.name,
        simulated: true,
      };
      const parcels = await this.db.m.Parcel.find({ manifestId: m._id, status: "MANIFESTED" }).limit(3).lean();
      for (const x of parcels)
        await this.warehouse
          .receive(
            p,
            String(m._id),
            {
              code: x.code,
              manual: false,
              condition: Math.random() < 0.004 ? "DAMAGED" : "GOOD",
              note: "Simulated intake",
            },
            "BRANCH",
          )
          .catch(() => undefined);
    }
  }
  /** Simulated customers (not the 4 demo customers) choose windows following preference distributions. */
  async customersChoose() {
    const demoCust = (await this.db.m.Customer.find({ isDemo: true, status: "ACTIVE" }).select("_id").lean()).map(
      (c) => c._id,
    );
    const awaiting = await this.db.m.Parcel.find({ status: "AWAITING_SLOT", customerId: { $nin: demoCust } })
      .limit(3)
      .lean();
    for (const x of awaiting) {
      if (Math.random() > 0.5) continue;
      const opts = await this.scheduling.slotOptions(x).catch(() => null);
      const day = opts?.days.find((d) => d.windows.some((w) => w.state !== "FULL"));
      if (!day) continue;
      const open = day.windows.filter((w) => w.state !== "FULL");
      const pick = open.find((w) => w.recommended) ?? open[Math.floor(Math.random() * open.length)];
      await this.scheduling
        .reserve(SIMULATOR, x, { date: day.date, window: pick.window }, "CUSTOMER", { email: false })
        .catch(() => undefined);
    }
  }
  /** Occasional events: an absence report about once a day, a vehicle problem 0.3 per day. */
  async occasional(now) {
    const ticksPerDay = 43200 / Math.max(1, await this.speed());
    if (Math.random() < 1 / ticksPerDay) {
      const a = await this.db.m.Employee.findOne({ role: "DELIVERY_AGENT", status: "ACTIVE" })
        .skip(Math.floor(Math.random() * 10))
        .lean();
      if (a)
        await this.db.m.AvailabilityReport.create({
          agentId: a._id,
          branchId: a.branchId,
          kind: Math.random() < 0.77 ? "TEMP_UNAVAILABLE" : "VEHICLE_PROBLEM",
          from: now,
          note: "Simulated report",
          isDemo: true,
        }).then(() =>
          this.notify.notifyBranch(a.branchId, {
            kind: "ALERT",
            title: `${a.name} reported a problem (simulated)`,
            link: "/branch/agents",
          }),
        );
    }
  }
  async push(input) {
    const partner = await this.db.m.Partner.findOne({ code: input.partnerCode }).lean();
    const branch = await this.db.m.Branch.findOne({ code: input.branchCode }).lean();
    if (!partner || !branch) throw new AppError("NOT_FOUND", "Partner or branch not found.");
    const pins = await this.db.m.PinCode.find({ branchId: branch._id, active: true }).lean();
    const shipments = buildShipments(
      input,
      pins.map((p) => ({ pin: p.pin, locality: p.locality ?? "" })),
      branch.city,
    );
    const request = { branchCode: input.branchCode, handover: "DROP_AT_SAARVYN", shipments };
    const enc = (await this.db.m.Settings.findById("company").select("simulator").lean())?.simulator?.apiKeys?.[
      input.partnerCode
    ];
    const key = enc ? decrypt(enc) : null;
    const idem = `SIM-${input.partnerCode}-${Date.now().toString(36)}`;
    let status = 0;
    let response;
    const base = config().API_INTERNAL_URL ?? `http://127.0.0.1:${config().PORT}`;
    if (key) {
      try {
        const res = await fetch(`${base}/partner-api/v1/manifests`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Api-Key": key, "Idempotency-Key": idem },
          body: JSON.stringify(request),
          signal: AbortSignal.timeout(60_000),
        });
        status = res.status;
        response = await res.json();
      } catch {
        status = 0;
      }
    }
    if (!status) {
      // Same code path as the Partner API controller when the HTTP loopback is not reachable (scripts, tests).
      response = await this.ingest.ingest(partner._id, request, {
        source: "SIMULATOR",
        idempotencyKey: idem,
        actor: { kind: "PARTNER_KEY", partnerId: String(partner._id), name: partner.name, simulated: true },
        isDemo: true,
      });
      status = 200;
    }
    await this.db.m.Manifest.updateMany({ idempotencyKey: idem }, { $set: { isDemo: true } });
    await this.db.m.Parcel.updateMany(
      { partnerTrackingId: { $regex: `^${input.partnerCode}-SIM-` }, isDemo: false },
      { $set: { isDemo: true } },
    );
    return {
      request: {
        url: "/partner-api/v1/manifests",
        headers: { "X-Api-Key": key ? `${key.slice(0, 18)}…` : "service", "Idempotency-Key": idem },
        body: { ...request, shipments: shipments.slice(0, 3), totalShipments: shipments.length },
      },
      status,
      response,
    };
  }
}
export class DemoController {
  static {
    this.prefix = "demo";
  }
  static {
    this.inject = [DB, SimulatorService, AuditService, JobsService, Container];
  }
  static {
    this.classMeta = { tags: ["demo"] };
  }
  static {
    this.routes = [
      {
        method: "post",
        path: "reset",
        handler: "reset",
        status: 200,
        meta: { perm: ["demo.reset"], demoOnly: true, reauth: "demo.reset" },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "simulator/start",
        handler: "start",
        status: 200,
        meta: { perm: ["simulator.control"], demoOnly: true },
        args: [{ kind: "me" }],
      },
      {
        method: "post",
        path: "simulator/stop",
        handler: "stop",
        status: 200,
        meta: { perm: ["simulator.control"], demoOnly: true },
        args: [],
      },
      {
        method: "put",
        path: "simulator/speed",
        handler: "speed",
        meta: { perm: ["simulator.control"], demoOnly: true },
        args: [{ kind: "zbody", schema: S.simulatorSpeedBody }],
      },
      {
        method: "get",
        path: "simulator/status",
        handler: "status",
        meta: { perm: ["simulator.control"], demoOnly: true },
        args: [],
      },
      {
        method: "post",
        path: "partner-simulator/push",
        handler: "push",
        status: 200,
        meta: { perm: ["simulator.control"], demoOnly: true },
        args: [{ kind: "zbody", schema: S.partnerSimulatorPushBody }],
      },
      {
        method: "get",
        path: "partner-inbox",
        handler: "inbox",
        meta: { perm: ["simulator.control"], demoOnly: true },
        args: [],
      },
      {
        method: "post",
        path: "jobs/:name/run",
        handler: "runJob",
        status: 200,
        meta: { perm: ["simulator.control"], demoOnly: true },
        args: [{ kind: "me" }, { kind: "param", name: "name" }],
      },
      {
        method: "get",
        path: "otp/:code",
        handler: "otp",
        meta: { perm: ["demo.reset"], demoOnly: true },
        args: [{ kind: "param", name: "code" }],
      },
      {
        method: "get",
        path: "shift-code/:agent",
        handler: "shiftCode",
        meta: { perm: ["demo.reset"], demoOnly: true },
        args: [{ kind: "param", name: "agent" }],
      },
    ];
  }
  constructor(db, sim, audit, jobs, container) {
    this.db = db;
    this.sim = sim;
    this.audit = audit;
    this.jobs = jobs;
    this.container = container;
  }
  /** Reset demo: same as pnpm seed:demo with a fresh anchor date = today. */
  async reset(p) {
    const r = await seedDemo(this.db, {});
    await seedLive(this.container, {});
    await this.audit.log(p, { action: "demo.reset", object: { kind: "demo", id: "reset" }, after: r.counts });
    return { reset: true, ...r };
  }
  start(p) {
    return this.sim.start(p);
  }
  stop() {
    return this.sim.stop();
  }
  speed(b) {
    return this.sim.setSpeed(b.speed);
  }
  async status() {
    const s = await this.sim.state();
    return { ...s, simTime: this.sim.simNow(s).toISOString() };
  }
  push(b) {
    return this.sim.push(b);
  }
  async inbox() {
    return { items: await this.db.m.SimPartnerInbox.find({}).sort({ receivedAt: -1 }).limit(100).lean() };
  }
  /** Time travel helper for demos and Playwright: run any scheduled job now. */
  async runJob(p, name) {
    if (!this.jobs.handlers.has(name)) throw new AppError("NOT_FOUND", "Unknown job.");
    const out = await this.jobs.run(name, { force: true });
    await this.audit.log(p, { action: "demo.job.run", object: { kind: "job", id: name } });
    return { job: name, result: out };
  }
  /** Test hook: the OTP for a parcel (demo mode only, admins only). Lets journeys verify deliveries without reading email. */
  /** Test hook: the agent's current shift start code (agent code or username). */
  async shiftCode(agent) {
    const u = await this.db.m.User.findOne({ username: agent }).select("_id").lean();
    const e = await this.db.m.Employee.findOne(u ? { userId: u._id } : { code: agent.toUpperCase() }).lean();
    if (!e) throw new AppError("NOT_FOUND", "Agent not found.");
    return { agent: e.code, code: await this.jobs.shiftStart.demoCode(e._id) };
  }
  async otp(code) {
    const p = await this.db.m.Parcel.findOne({ code: code.toUpperCase() }).lean();
    if (!p) throw new AppError("NOT_FOUND", "Parcel not found.");
    return { code: p.code, otp: OtpService.reveal(p.otp) };
  }
}
