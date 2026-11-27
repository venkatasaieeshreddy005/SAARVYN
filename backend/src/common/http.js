/**
 * Turns controller classes into Express routes.
 *
 * A controller is a plain class with:
 *   static prefix = "parcels";
 *   static classMeta = { tags: ["parcels"] };            // optional, applies to every route
 *   static routes = [
 *     { method: "get", path: ":id", handler: "get", meta: { perm: ["parcel.view"] }, args: [{ kind: "me" }, { kind: "param", name: "id" }] },
 *   ];
 *
 * `meta` says who may call the route (perm, public, signedIn, partnerApi, guest), rate limits, reauth, demoOnly,
 * idempotency and uploads. `args` says what the handler method receives, in order.
 */
import express from "express";
import multer from "multer";
import { AppError } from "./errors.js";
import { toErrorBody } from "./filter.js";
import { Guards } from "./guards.js";
import { logger } from "./logger.js";

/** Routes outside the /api/v1 prefix. */
const UNPREFIXED = [/^partner-api\//, /^sim\/partners\//];

export function fullPath(Controller, route) {
  const parts = [Controller.prefix, route.path]
    .filter((p) => p !== undefined && p !== null && p !== "")
    .map((p) => String(p).replace(/^\/+|\/+$/g, ""));
  const joined = parts.filter(Boolean).join("/");
  return UNPREFIXED.some((r) => r.test(joined)) ? `/${joined}` : `/api/v1/${joined}`.replace(/\/$/, "");
}

function argValue(spec, req, res) {
  switch (spec.kind) {
    case "me":
      if (!req.principal) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
      return req.principal;
    case "grant":
      return req.grant ?? "ALL";
    case "zbody":
      return spec.schema.parse(req.body ?? {});
    case "zquery":
      return spec.schema.parse(req.query ?? {});
    case "body":
      return spec.name ? req.body?.[spec.name] : req.body;
    case "param":
      return spec.name ? req.params[spec.name] : req.params;
    case "query":
      return spec.name ? req.query[spec.name] : req.query;
    case "headers":
      return spec.name ? req.headers[String(spec.name).toLowerCase()] : req.headers;
    case "req":
      return req;
    case "res":
      return res;
    case "file":
      return req.file;
    default:
      return undefined;
  }
}

/** Sends a handler's return value the way the API always has: objects as JSON, strings as text, nothing as empty. */
function send(res, status, body) {
  if (res.headersSent) return;
  res.status(status);
  if (body === undefined || body === null) return res.end();
  if (Buffer.isBuffer(body)) return res.send(body);
  if (typeof body === "string") return res.send(body);
  return res.json(body);
}

export function buildRouter(container, controllers) {
  const router = express.Router();
  const guards = container.get(Guards);
  const registered = [];
  for (const Controller of controllers) {
    const instance = container.get(Controller);
    for (const route of Controller.routes) {
      const meta = { ...(Controller.classMeta ?? {}), ...(route.meta ?? {}) };
      const path = fullPath(Controller, route);
      const usesRes = route.args.find((a) => a.kind === "res");
      const handlers = [];
      // Authentication first, so uploads are only read for allowed callers.
      handlers.push((req, _res, next) => guards.check(meta, req).then(() => next(), next));
      if (meta.upload) {
        const fileSize = meta.upload.options?.limits?.fileSize ?? 5 * 1024 * 1024;
        handlers.push(multer({ storage: multer.memoryStorage(), limits: { fileSize } }).single(meta.upload.field));
      }
      handlers.push(async (req, res, next) => {
        try {
          const run = async () => {
            const args = route.args.map((a) => argValue(a, req, res));
            const body = await instance[route.handler](...args);
            const status =
              res.statusCode !== 200 && usesRes
                ? res.statusCode
                : (route.status ?? (route.method === "post" ? 201 : 200));
            return { status, body };
          };
          if (usesRes && !usesRes.passthrough) {
            // The handler writes the response itself (files, streams).
            await run();
            return;
          }
          const out = await guards.idempotent(meta, req, run);
          if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
          send(res, out.status, out.body);
        } catch (e) {
          next(e);
        }
      });
      router[route.method](path, ...handlers);
      registered.push({ method: route.method, path, meta, Controller, route });
    }
  }
  return { router, registered };
}

/** Last middleware: every error becomes { error: { code, message, details, traceId } } with the right status. */
export function errorHandler(err, req, res, _next) {
  let e = err;
  if (err?.type === "entity.too.large" || err?.code === "LIMIT_FILE_SIZE")
    e = new AppError("VALIDATION_FAILED", "The file or request is too large.");
  else if (err?.type === "entity.parse.failed")
    e = new AppError("VALIDATION_FAILED", "The request body is not valid JSON.");
  const { status, body } = toErrorBody(e, req.traceId);
  if (status >= 500) logger.error({ err, traceId: req.traceId, path: req.path }, "unhandled error");
  if (res.headersSent) return;
  res.status(status).json(body);
}
