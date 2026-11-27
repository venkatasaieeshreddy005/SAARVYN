import { CLASS_UNITS } from "./enums.js";
export const MAX_WEIGHT_GRAMS = 20_000;
/**
 * Class rule (06 §4): weight ≤ 2 kg and longest side ≤ 35 cm → S; ≤ 8 kg and ≤ 60 cm → M;
 * ≤ 20 kg and ≤ 100 cm → L; else rejected (null).
 */
export function classify(weightGrams, dimsCm = []) {
  const longest = dimsCm.length ? Math.max(...dimsCm) : 0;
  if (weightGrams <= 2000 && longest <= 35) return "S";
  if (weightGrams <= 8000 && longest <= 60) return "M";
  if (weightGrams <= 20000 && longest <= 100) return "L";
  return null;
}
export const unitsFor = (c) => CLASS_UNITS[c];
/** BR-09: L parcels need a VAN or a BIKE with allowsLarge (max 2 L per bike run). */
export function vehicleAccepts(vehicle, parcelClass, largeAlreadyOnRun) {
  if (parcelClass !== "L") return true;
  if (vehicle.type === "VAN") return true;
  return vehicle.allowsLarge && largeAlreadyOnRun < 2;
}
export const MAX_STOPS_DEFAULT = { BIKE: 32, VAN: 45 };
