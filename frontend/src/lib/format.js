import { WINDOWS, formatDay, formatINR, formatIST, groupIndian } from "@saarvyn/shared";
export const money = (p) => (p === null || p === undefined ? "—" : formatINR(p));
export const when = (d) => (d ? formatIST(d) : "—");
export const day = (d) => (d ? formatDay(d) : "—");
export const pct = (v, digits = 1) =>
  v === null || v === undefined || Number.isNaN(v) ? "—" : `${(v * 100).toFixed(digits)}%`;
export const num = (v) => (v === null || v === undefined ? "—" : groupIndian(Math.round(v)));
export const windowLabel = (w) => (w && WINDOWS[w] ? WINDOWS[w].label : "—");
export const words = (s) =>
  s
    ? s
        .toLowerCase()
        .replace(/_/g, " ")
        .replace(/^\w/, (c) => c.toUpperCase())
    : "—";
export const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
export const addDays = (d, n) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
