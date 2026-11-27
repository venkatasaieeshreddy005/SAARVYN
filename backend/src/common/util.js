import { Types } from "mongoose";
import { AppError } from "./errors.js";
export const isOid = (s) => typeof s === "string" && /^[a-f0-9]{24}$/i.test(s);
export const oid = (s) => (typeof s === "string" ? new Types.ObjectId(s) : s);
export const sid = (x) => (x === null || x === undefined ? undefined : String(x));
/** Finds a document by ObjectId or by its human code field. */
export async function byIdOrCode(model, idOrCode, codeField = "code", extra = {}) {
  const f = isOid(idOrCode) ? { _id: idOrCode } : { [codeField]: idOrCode.trim().toUpperCase() };
  return await model.findOne({ ...f, ...extra }).lean();
}
export async function mustFind(model, idOrCode, what, codeField = "code", extra = {}) {
  const d = await byIdOrCode(model, idOrCode, codeField, extra);
  if (!d) throw new AppError("NOT_FOUND", `${what} not found.`);
  return d;
}
/** `?page=1&pageSize=25&sort=-createdAt` → {items, page, pageSize, total} (06 §1). */
export async function paginate(model, filter, q, allowedSort = ["createdAt"], select) {
  const page = Math.max(1, q.page ?? 1);
  const pageSize = [25, 50, 100].includes(q.pageSize ?? 25) ? (q.pageSize ?? 25) : 25;
  let sort = { createdAt: -1 };
  if (q.sort) {
    const desc = q.sort.startsWith("-");
    const field = q.sort.replace(/^-/, "");
    if (allowedSort.includes(field)) sort = { [field]: desc ? -1 : 1 };
  }
  const query = model
    .find(filter)
    .sort(sort)
    .skip((page - 1) * pageSize)
    .limit(pageSize);
  if (select) query.select(select);
  const [items, total] = await Promise.all([query.lean(), model.countDocuments(filter)]);
  return { items, page, pageSize, total };
}
export function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** CSV export (RFC 4180 quoting). */
export function toCsv(rows, columns) {
  const cols = columns ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v) => {
    if (v === null || v === undefined) return "";
    const s = v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
}
/** Rejects `$` keys anywhere in user input (12 §3 Mongo query sanitisation). */
export function assertNoOperators(v, path = "body") {
  if (Array.isArray(v)) v.forEach((x, i) => assertNoOperators(x, `${path}[${i}]`));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (k.startsWith("$") || k.includes("."))
        throw new AppError("VALIDATION_FAILED", `Field name not allowed: ${path}.${k}`);
      assertNoOperators(x, `${path}.${k}`);
    }
  }
}
/** Filter by ObjectId or human code. */
export function idOr(x, field = "code") {
  return isOid(x) ? { _id: x } : { [field]: x.trim().toUpperCase() };
}
