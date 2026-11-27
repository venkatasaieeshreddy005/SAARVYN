/**
 * Builds the SAARVYN API: an Express app with every route, Socket.IO for live updates, Swagger docs, and all services
 * (database, Redis, background jobs, outbox relay, simulator) wired through one small dependency container.
 */
import cookieParser from "cookie-parser";
import express from "express";
import helmet from "helmet";
import { createServer } from "node:http";
import swaggerUi from "swagger-ui-express";
import { assertSafeStartup, config } from "./config.js";
import { Container } from "./common/container.js";
import { DB } from "./common/core.js";
import { buildRouter, errorHandler } from "./common/http.js";
import { logger } from "./common/logger.js";
import { openApiDocument } from "./common/openapi.js";
import { assertNoOperators } from "./common/util.js";
import { Db } from "./db/db.js";
import * as admin from "./modules/admin/admin.js";
import * as peopleAdmin from "./modules/admin/people-admin.js";
import * as ai from "./modules/ai/ai.js";
import * as chat from "./modules/ai/chat.js";
import * as analytics from "./modules/analytics/analytics.js";
import * as customers from "./modules/customers/customers.js";
import * as delivery from "./modules/delivery/delivery.js";
import { ShiftStartController } from "./modules/delivery/shift-start.js";
import { FeedbackController } from "./modules/feedback/feedback.js";
import { IntakeController } from "./modules/warehouse/intake.js";
import * as demo from "./modules/demo/demo.js";
import * as dispatch from "./modules/dispatch/dispatch.js";
import * as liveOps from "./modules/dispatch/live-ops.js";
import * as auth from "./modules/identity/auth.controller.js";
import * as incidents from "./modules/incidents/incidents.js";
import * as jobs from "./modules/jobs/jobs.js";
import * as organisation from "./modules/organisation/organisation.js";
import * as parcels from "./modules/parcels/parcels.js";
import * as partners from "./modules/partners/partners.js";
import * as people from "./modules/people/people.js";
import * as realtime from "./modules/realtime/realtime.js";
import * as returns from "./modules/returns/returns.js";
import * as scheduling from "./modules/scheduling/scheduling.js";
import * as warehouse from "./modules/warehouse/warehouse.js";
import * as webhooks from "./modules/webhooks/webhooks.js";
import * as relay from "./modules/events/relay.service.js";

/** Route order matters (the first matching route wins), so controllers are listed in a fixed order. */
export const CONTROLLERS = [
  auth.AuthController,
  organisation.OrganisationController,
  people.PeopleController,
  partners.PartnersController,
  IntakeController, // before parcels: /parcels/approvals must not match /parcels/:id
  parcels.ParcelsController,
  returns.ReturnsController,
  returns.PartnerApiController,
  returns.ManifestsController,
  scheduling.SchedulingController,
  dispatch.DispatchController,
  liveOps.LiveOpsController,
  warehouse.WarehouseController,
  delivery.DeliveryController,
  ShiftStartController,
  FeedbackController,
  incidents.IncidentsController,
  customers.MeController,
  customers.GuestController,
  customers.PublicController,
  webhooks.WebhooksController,
  analytics.AnalyticsController,
  ai.AiController,
  chat.ChatController,
  admin.AdminController,
  peopleAdmin.CompanyPeopleController,
  demo.DemoController,
];

/** Services with background work; built at start so their loops and schedules run. */
const BACKGROUND = [
  relay.OutboxRelay,
  jobs.JobsService,
  demo.SimulatorService,
  incidents.IncidentsService,
  realtime.RealtimeGateway,
];

/** Builds every service. `init` runs the start hooks (background loops); scripts that only need the database skip it. */
export async function createContainer({ init = true } = {}) {
  assertSafeStartup();
  const container = new Container();
  container.set(Container, container);
  container.provide(DB, async () => Db.connect(config().MONGO_URI));
  await container.resolveFactories();
  for (const C of [...BACKGROUND, ...CONTROLLERS]) container.get(C);
  if (init) await container.init();
  return container;
}

export async function createApp({ listen = false, syncIndexes = true } = {}) {
  const c = config();
  const container = await createContainer({ init: false });
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          frameAncestors: ["'none'"],
          imgSrc: ["'self'", "data:", "https:"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https:"],
        },
      },
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  app.use(cookieParser());
  // The partner API has no browser CORS; everything else allows only the website's origin.
  app.use((req, res, next) => {
    if (req.path.startsWith("/partner-api")) return next();
    const origin = req.headers.origin;
    if (origin && origin === c.WEB_ORIGIN) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Vary", "Origin");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type, Idempotency-Key, X-CSRF-Token, X-Trace-Id",
      );
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.setHeader("Access-Control-Expose-Headers", "Content-Disposition, Idempotent-Replayed");
    }
    if (req.method === "OPTIONS") return res.status(204).end();
    next();
  });
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: false, limit: "2mb" }));
  // MongoDB operator injection guard: request bodies may not contain keys like "$where".
  app.use((req, _res, next) => {
    try {
      if (req.body && typeof req.body === "object") assertNoOperators(req.body);
      next();
    } catch (e) {
      next(e);
    }
  });

  const { router, registered } = buildRouter(container, CONTROLLERS);
  app.use(router);
  const doc = openApiDocument(registered);
  app.get("/api/docs-json", (_req, res) => res.json(doc));
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(doc, { customSiteTitle: "SAARVYN API" }));
  app.use((req, _res, next) => next(Object.assign(new Error("Not found"), { notFound: true })));
  app.use((err, req, res, next) =>
    err?.notFound
      ? res.status(404).json({ error: { code: "NOT_FOUND", message: "Not found." } })
      : errorHandler(err, req, res, next),
  );

  const server = createServer(app);
  container.get(realtime.RealtimeGateway).attach(server);
  if (syncIndexes) await container.get(DB).syncIndexes();
  await container.init();

  const handle = {
    app,
    server,
    container,
    registered,
    get: (token) => container.get(token),
    getHttpServer: () => server,
    async close() {
      await container.close();
      await new Promise((ok) => (server.listening ? server.close(() => ok()) : ok()));
    },
  };
  if (listen) {
    await new Promise((ok) => server.listen(c.PORT, ok));
    logger.info({ port: c.PORT }, "SAARVYN API listening");
  }
  return handle;
}

/** Security rule: every route says who may call it (perm, public, signedIn, partnerApi or guest). */
export function routesWithoutAuthDecl(registered) {
  return registered
    .filter((r) => !["perm", "public", "signedIn", "partnerApi", "guest"].some((k) => r.meta[k]))
    .map((r) => `${r.Controller.name}.${r.route.handler}`);
}
