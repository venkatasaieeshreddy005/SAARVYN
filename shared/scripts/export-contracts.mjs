// Exports every Zod contract as JSON Schema for the Python SIE contract tests.
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { zodToJsonSchema } from "zod-to-json-schema";
import shared from "../dist/index.js";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "contracts");
mkdirSync(out, { recursive: true });
const all = { ...shared.API_SCHEMAS, ...shared.SIE_SCHEMAS };
for (const [name, schema] of Object.entries(all)) {
  const json = zodToJsonSchema(schema, { name, $refStrategy: "none" });
  writeFileSync(join(out, `${name}.json`), JSON.stringify(json, null, 2) + "\n");
}
writeFileSync(
  join(out, "enums.json"),
  JSON.stringify(
    {
      roles: shared.ROLES,
      parcelStatuses: shared.PARCEL_STATUSES,
      windows: shared.WINDOWS,
      classes: shared.CLASS_UNITS,
      incidentTypes: shared.INCIDENT_TYPES,
      failureReasons: shared.FAILURE_REASONS,
      capabilities: shared.AI_CAPABILITIES,
    },
    null,
    2,
  ) + "\n",
);
console.log(`exported ${Object.keys(all).length} schemas to ${out}`);
