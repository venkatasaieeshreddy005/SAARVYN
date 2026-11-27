import { WINDOWS } from "./enums.js";
export const IST_TZ = "Asia/Kolkata";
const IST_OFFSET_MIN = 330;
/** IST calendar date (YYYY-MM-DD) of an instant. */
export function istDate(d = new Date()) {
  const t = new Date(d.getTime() + IST_OFFSET_MIN * 60_000);
  return t.toISOString().slice(0, 10);
}
/** IST HH:mm of an instant. */
export function istTime(d = new Date()) {
  const t = new Date(d.getTime() + IST_OFFSET_MIN * 60_000);
  return t.toISOString().slice(11, 16);
}
/** Minutes since IST midnight. */
export function istMinutes(d = new Date()) {
  const [h, m] = istTime(d).split(":").map(Number);
  return h * 60 + m;
}
/** UTC instant for an IST date and HH:mm. */
export function istToUtc(date, hhmm = "00:00") {
  const [h, m] = hhmm.split(":").map(Number);
  const base = Date.parse(`${date}T00:00:00Z`);
  return new Date(base + (h * 60 + m - IST_OFFSET_MIN) * 60_000);
}
export function addDays(date, n) {
  const t = new Date(`${date}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
export function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}
/** 0 = Sunday … 6 = Saturday for an IST date string. */
export const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
export function windowStart(date, w) {
  return istToUtc(date, WINDOWS[w].start);
}
export function windowEnd(date, w) {
  return istToUtc(date, WINDOWS[w].end);
}
export function isInsideWindow(at, date, w) {
  return at >= windowStart(date, w) && at <= windowEnd(date, w);
}
/** BR-22: closed to new reservations 12 h before start (except the 22:00 auto assign job). */
export function windowClosedForBooking(now, date, w) {
  return now.getTime() > windowStart(date, w).getTime() - 12 * 3_600_000;
}
/** BR-04: reschedule allowed until 20:00 IST the day before the chosen date. */
export function rescheduleDeadline(date) {
  return istToUtc(addDays(date, -1), "20:00");
}
/** BR-02: received after 22:00 counts as next day; earliest delivery = received + 1. */
export function earliestDeliveryDate(receivedAt) {
  const d = istDate(receivedAt);
  const after22 = istMinutes(receivedAt) >= 22 * 60;
  return addDays(d, after22 ? 2 : 1);
}
/** End of IST day (23:59:59.999) for OTP expiry (BR-13). */
export function endOfIstDay(date) {
  return new Date(istToUtc(addDays(date, 1), "00:00").getTime() - 1);
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "14 Nov" from an IST date string. */
export function formatDay(date) {
  const [, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}
/** "14 Nov, 3:00 PM" in IST. */
export function formatIST(at) {
  const d = new Date(at);
  const date = istDate(d);
  const [h, m] = istTime(d).split(":").map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${formatDay(date)}, ${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
/** "3:00 PM" in IST. */
export function formatClock(at) {
  return formatIST(at).split(", ")[1];
}
/** Indian digit grouping: 124560 → "1,24,560". */
export function groupIndian(n) {
  const neg = n < 0;
  const s = String(Math.abs(Math.trunc(n)));
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3 : last3;
  return (neg ? "−" : "") + grouped;
}
/** "₹1,24,560" from paise (rupees, no decimals unless needed). */
export function formatINR(paise, opts = {}) {
  const rupees = paise / 100;
  const neg = rupees < 0;
  const whole = Math.trunc(Math.abs(rupees));
  const frac = Math.round((Math.abs(rupees) - whole) * 100);
  const base = `${neg ? "−" : ""}₹${groupIndian(whole)}`;
  return opts.decimals || frac ? `${base}.${String(frac).padStart(2, "0")}` : base;
}
/** "+91 98XXX XX321" */
export function maskPhone(phone) {
  const digits = phone.replace(/\D/g, "").slice(-10);
  if (digits.length < 10) return "XXXXX";
  return `+91 ${digits.slice(0, 2)}XXX XX${digits.slice(7)}`;
}
/** "pr***@saarvyn.test" */
export function maskEmail(email) {
  const [u, d] = email.split("@");
  if (!d) return "***";
  return `${u.slice(0, 2)}***@${d}`;
}
export function windowLabel(w) {
  return WINDOWS[w].label;
}
/** Which window an IST time falls in, or null. */
export function windowAt(at) {
  const mins = istMinutes(at);
  for (const w of Object.values(WINDOWS)) {
    const [sh, sm] = w.start.split(":").map(Number);
    const [eh, em] = w.end.split(":").map(Number);
    if (mins >= sh * 60 + sm && mins < eh * 60 + em) return w.id;
  }
  return null;
}
/** Haversine distance in metres. */
export function haversineMeters(a, b) {
  const R = 6_371_000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** D-48 fallback: straight line × 1.35 at 22 km/h (bike) or 18 km/h (van). Minutes. */
export function fallbackTravelMinutes(a, b, vehicle = "BIKE") {
  const km = (haversineMeters(a, b) / 1000) * 1.35;
  return (km / (vehicle === "VAN" ? 18 : 22)) * 60;
}
/** Round a coordinate to roughly n metres (used for partner proof 100 m and customer pin 200 m). */
export function roundCoord(v, metres) {
  const step = metres / 111_000;
  return Math.round(v / step) * step;
}
