// Copy lint (10 §8): no hyphens inside UI words, no exclamation marks, no filler words in user facing copy.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FILLER = ["revolutionize", "supercharge", "cutting edge", "effortless", "transform your workflow", "take it to the next level", "harness the power", "world class", "seamless"];
const errors = [];

function checkString(file, s) {
  const text = s.trim();
  if (!text || !/[a-z]/i.test(text) || !/\s/.test(text)) return; // single tokens are keys, classes or ids
  if (/^[\w.\-/:#@?&=%{}[\]()]+$/.test(text)) return;
  if (/(^|\s)[a-z]+-[a-z]+(\s|[.,]|$)/.test(text)) errors.push(`${file}: hyphenated word in copy: "${text}"`);
  if (text.includes("!")) errors.push(`${file}: exclamation mark in copy: "${text}"`);
  for (const f of FILLER) if (text.toLowerCase().includes(f)) errors.push(`${file}: filler "${f}" in copy: "${text}"`);
}

function walkJson(file, v) {
  if (typeof v === "string") checkString(file, v);
  else if (v && typeof v === "object") for (const x of Object.values(v)) walkJson(file, x);
}

const messages = join(root, "frontend/src/messages/en.json");
if (existsSync(messages)) walkJson("messages/en.json", JSON.parse(readFileSync(messages, "utf8")));

// JSX text nodes in the frontend (text between > and <).
function walk(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (["node_modules", ".next", "public", "e2e", "test"].includes(name)) continue;
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith(".jsx")) {
      const src = readFileSync(p, "utf8");
      for (const m of src.matchAll(/>\s*([A-Z][^<>{}]*?)\s*</g)) checkString(p.replace(root + "/", ""), m[1]);
    }
  }
}
walk(join(root, "frontend/src"));

if (errors.length) {
  console.error(errors.join("\n"));
  console.error(`copy lint: ${errors.length} problem(s)`);
  process.exit(1);
}
console.info("copy lint: ok");
