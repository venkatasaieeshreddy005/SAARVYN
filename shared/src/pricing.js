import { rescheduleDeadline } from "./time.js";

export const DEFAULT_PRICING = {
  deliveredS: 3800,
  deliveredM: 5500,
  deliveredL: 9000,
  fragileSurcharge: 800,
  codFee: 1500,
  returnPickup: 4500,
  rtoHandover: 3000,
  slaPenalty: 2000,
  agentBaseSalaryMonthly: 1_850_000,
  agentIncentiveDelivery: 1200,
  agentIncentivePickup: 1500,
  warehouseFixedPerDay: { "HYD-001": 420_000, "BLR-001": 480_000 },
  operatorSalaryMonthly: 1_600_000,
  workingDaysPerMonth: 26,
};
export function deliveryRevenue(p, cls) {
  return cls === "S" ? p.deliveredS : cls === "M" ? p.deliveredM : p.deliveredL;
}
/** Daily accrual of a monthly salary (÷ 26 working days), rounded to paise. */
export const dailyAccrual = (monthlyPaise, workingDays = 26) => Math.round(monthlyPaise / workingDays);
/** Default warehouse cost for a branch without an explicit entry. */
export const warehouseCostPerDay = (p, branchCode) => p.warehouseFixedPerDay[branchCode] ?? 450_000;
export const DEFAULT_CUTOFFS = {
  planAt: "18:00",
  holdMinutes: 15,
  selectionCloseAt: "22:00",
  receivingCutoff: "17:30",
  checkInBy: "08:30",
  finalDispatchAt: "08:45",
};
export const DEFAULT_SLOT_SETTINGS = {
  windowsEnabled: ["W1", "W2", "W3", "W4"],
  bufferPct: 10,
  maxStopsBike: 32,
  maxStopsVan: 45,
  autonomyMode: "AUTO",
};
export const DEFAULT_SLOT_LIMITS = { bufferPctMin: 5, bufferPctMax: 30, capacityMultiplierMax: 1.5 };
export const DEFAULT_PARTNER_SLA = { graceDays: 2, maxAttempts: 3, returnWindowDays: 10, penaltyPaise: 2000 };
/** Delivery and pickup codes: sent when the agent arrives, 5 wrong tries lock the code (the agent is not told how many remain). */
export const OTP_RULES = { length: 6, maxTries: 5 };
export const MAX_RESCHEDULES = 2;
/**
 * BR-04 for customers: why a scheduled delivery can no longer be changed, or null when it can.
 * Shared so the website hides the window picker for exactly the cases the server refuses.
 */
export function customerChangeClosed(parcel, now = new Date()) {
  if (parcel?.status !== "SCHEDULED") return null;
  if ((parcel.rescheduleCount ?? 0) >= MAX_RESCHEDULES)
    return "This delivery was already rescheduled twice. Contact support to change it.";
  if (parcel.deliveryDate && now > rescheduleDeadline(parcel.deliveryDate))
    return "Changes close at 8 PM the day before delivery.";
  return null;
}
export const FEW_LEFT_RATIO = 0.2;
export const GPS_MAX_DISTANCE_M = 300;
export const COD_MISMATCH_TOLERANCE_PAISE = 100;
