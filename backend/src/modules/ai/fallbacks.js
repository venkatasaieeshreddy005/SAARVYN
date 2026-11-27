/**
 * Rule based forecasts used when the AI engine cannot be reached (08-AI-SPEC §4):
 * same weekday average of the last 4 weeks, times the recent trend (last 7 days ÷ the 7 before), never below the
 * parcels already known for that day.
 */
import { addDays } from "@saarvyn/shared";

export function fallbackDemand(history, pins, date, known = new Map()) {
  const byPinDate = new Map();
  for (const h of history)
    byPinDate.set(`${h.pin}|${h.date}`, (byPinDate.get(`${h.pin}|${h.date}`) ?? 0) + (h.parcels ?? 0));
  const sum = (pin, from, to) => {
    let s = 0;
    for (let i = from; i <= to; i++) s += byPinDate.get(`${pin}|${addDays(date, -i)}`) ?? 0;
    return s;
  };
  const byPin = {};
  const total = { p10: 0, p50: 0, p90: 0 };
  for (const pin of pins) {
    const weeks = [7, 14, 21, 28]
      .map((d) => byPinDate.get(`${pin}|${addDays(date, -d)}`))
      .filter((v) => v !== undefined);
    const base = weeks.length ? weeks.reduce((a, b) => a + b, 0) / weeks.length : 0;
    const last7 = sum(pin, 1, 7);
    const prev7 = sum(pin, 8, 14);
    const trend = prev7 > 0 ? Math.min(1.5, Math.max(0.67, last7 / prev7)) : 1;
    const p50 = Math.max(known.get(pin) ?? 0, Math.round(base * trend * 10) / 10);
    const row = { p10: Math.round(p50 * 0.8 * 10) / 10, p50, p90: Math.round(p50 * 1.25 * 10) / 10 };
    byPin[pin] = row;
    total.p10 += row.p10;
    total.p50 += row.p50;
    total.p90 += row.p90;
  }
  return { byPin, total };
}
