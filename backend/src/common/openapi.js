/** Builds the Swagger (OpenAPI 3) document from the registered routes and their Zod request schemas. */
import { zodToJsonSchema } from "zod-to-json-schema";

const toOpenApiPath = (p) => p.replace(/:([A-Za-z0-9_]+)/g, "{$1}");

export function openApiDocument(registered) {
  const paths = {};
  for (const r of registered) {
    const path = toOpenApiPath(r.path);
    const op = {
      tags: r.meta.tags ?? [r.path.split("/")[3] ?? "api"],
      operationId: `${r.Controller.name}.${r.route.handler}`,
      summary: r.meta.perm
        ? `Needs permission: ${r.meta.perm.join(" or ")}`
        : r.meta.public
          ? "Public"
          : r.meta.partnerApi
            ? "Partner API key"
            : r.meta.guest
              ? "Guest link"
              : "Signed in",
      parameters: [...r.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => ({
        name: m[1],
        in: "path",
        required: true,
        schema: { type: "string" },
      })),
      responses: {
        200: { description: "OK" },
        400: { description: "Validation failed" },
        401: { description: "Sign in needed" },
        403: { description: "Not allowed" },
      },
    };
    if (r.meta.partnerApi) op.security = [{ partner: [] }];
    else if (!r.meta.public && !r.meta.guest) op.security = [{ bearer: [] }];
    if (["post", "put", "patch", "delete"].includes(r.method)) {
      op.parameters.push({
        name: "Idempotency-Key",
        in: "header",
        required: !!r.meta.idempotent?.required,
        schema: { type: "string" },
      });
      const body = r.route.args.find((a) => a.kind === "zbody");
      if (body) {
        try {
          op.requestBody = {
            required: true,
            content: {
              "application/json": {
                schema: zodToJsonSchema(body.schema, { target: "openApi3", $refStrategy: "none" }),
              },
            },
          };
        } catch {
          /* schema without a JSON form */
        }
      } else if (r.meta.upload) {
        op.requestBody = {
          content: {
            "multipart/form-data": {
              schema: { type: "object", properties: { [r.meta.upload.field]: { type: "string", format: "binary" } } },
            },
          },
        };
      }
    }
    paths[path] = { ...(paths[path] ?? {}), [r.method]: op };
  }
  return {
    openapi: "3.0.3",
    info: {
      title: "SAARVYN API",
      version: "2.0.0",
      description:
        "Last mile delivery platform. Partner section: /partner-api/v1 with X-Api-Key. All demo data is simulated.",
    },
    components: {
      securitySchemes: {
        bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        partner: { type: "apiKey", name: "X-Api-Key", in: "header" },
      },
    },
    paths,
  };
}
