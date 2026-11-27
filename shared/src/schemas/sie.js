import { z } from "zod";
import { PARCEL_CLASSES, PARCEL_STATUSES, VEHICLE_TYPES, WINDOW_IDS } from "../enums.js";
/** Contracts between the Node API and SIE (08 §1, §8). Exported as JSON Schema for Python. */
const zWin = z.enum(WINDOW_IDS);
const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const zHm = z.string().regex(/^\d{2}:\d{2}$/);
export const sieGeo = z.object({ lat: z.number(), lng: z.number() });
export const snapshotParcel = z.object({
  id: z.string(),
  pin: z.string(),
  lat: z.number(),
  lng: z.number(),
  class: z.enum(PARCEL_CLASSES),
  units: z.number().int(),
  promisedBy: zDate,
  status: z.enum(PARCEL_STATUSES),
  window: zWin.optional(),
  prefWindows: z.array(zWin).default([]),
  arrivalProb: z.number().min(0).max(1).optional(),
  attempts: z.number().int().default(0),
  codAmount: z.number().int().default(0),
  fragile: z.boolean().default(false),
  customerId: z.string().optional(),
  firstTimeCustomer: z.boolean().default(false),
  combineGroupId: z.string().optional(),
  kind: z.enum(["DELIVERY", "PICKUP"]).default("DELIVERY"),
  linkedParcelId: z.string().optional(),
});
export const snapshotAgent = z.object({
  id: z.string(),
  name: z.string().optional(),
  shift: z.tuple([zHm, zHm]),
  vehicle: z.enum(VEHICLE_TYPES),
  capacityUnits: z.number().int(),
  maxStops: z.number().int(),
  allowsLarge: z.boolean().default(true),
  noShowProb: z.number().min(0).max(1).default(0.04),
  homeBase: sieGeo.optional(),
  position: sieGeo.optional(),
  utilisation7d: z.number().default(0.8),
  checkedIn: z.boolean().optional(),
});
export const snapshotReservation = z.object({ window: zWin, pin: z.string(), units: z.number().int() });
export const slotSettings = z.object({
  windows: z.array(zWin),
  bufferPct: z.number(),
  capacityMultiplierMax: z.number(),
});
export const slotPlanRequest = z.object({
  branchCode: z.string(),
  planDate: zDate,
  settings: slotSettings,
  parcels: z.array(snapshotParcel),
  agents: z.array(snapshotAgent),
  reservations: z.array(snapshotReservation).default([]),
  depot: sieGeo,
  history: z.array(z.object({ date: zDate, pin: z.string(), parcels: z.number() })).default([]),
  pins: z.array(z.object({ pin: z.string(), lat: z.number(), lng: z.number() })).default([]),
  warehouseCapacity: z.number().int().default(1200),
});
export const slotPlanDecision = z.object({
  capacity: z.array(z.object({ window: zWin, pin: z.string(), units: z.number().int() })),
  fallbackCapacity: z.array(z.object({ window: zWin, pin: z.string(), units: z.number().int() })).default([]),
  forecastParcels: z.number(),
  agentMinutesAvailable: z.number(),
  agentMinutesNeeded: z.number(),
  utilisation: z.number(),
  expectedAbsent: z.number().default(0),
  warnings: z.array(
    z.object({
      code: z.string(),
      window: zWin.optional(),
      pin: z.string().optional(),
      load: z.number().optional(),
      message: z.string().optional(),
    }),
  ),
  combineGroups: z.array(z.object({ groupId: z.string(), parcelIds: z.array(z.string()) })).default([]),
  warehouseLoad: z.object({ peakUnits: z.number(), capacityUnits: z.number(), peakPct: z.number() }).optional(),
});
export const dispatchPlanRequest = z.object({
  branchCode: z.string(),
  date: zDate,
  mode: z.enum(["PROVISIONAL", "FINAL", "RECOMPUTE", "REBALANCE"]),
  parcels: z.array(snapshotParcel),
  agents: z.array(snapshotAgent),
  depot: sieGeo,
  fixed: z.array(z.object({ parcelId: z.string(), agentId: z.string() })).default([]),
  timeLimitSec: z.number().default(30),
});
export const routeStopOut = z.object({
  seq: z.number().int(),
  kind: z.enum(["DELIVERY", "PICKUP", "DEPOT"]),
  parcelIds: z.array(z.string()),
  lat: z.number(),
  lng: z.number(),
  window: zWin.optional(),
  etaStart: z.string(),
  etaEnd: z.string(),
  serviceMinutes: z.number(),
});
export const dispatchPlanDecision = z.object({
  assignments: z.array(z.object({ parcelId: z.string(), agentId: z.string(), window: zWin.optional() })),
  routes: z.array(
    z.object({
      agentId: z.string(),
      run: z.number().int(),
      stops: z.array(routeStopOut),
      distanceKm: z.number(),
      durationMin: z.number(),
      geometry: z.array(z.tuple([z.number(), z.number()])).default([]),
    }),
  ),
  unassigned: z.array(z.object({ parcelId: z.string(), reason: z.string() })),
  agentSummaries: z
    .array(
      z.object({ agentId: z.string(), text: z.string(), stops: z.number(), units: z.number(), finish: z.string() }),
    )
    .default([]),
});
export const sieEnvelope = z.object({
  decision: z.record(z.string(), z.unknown()),
  modelVersions: z.record(z.string(), z.string()),
  fallbackUsed: z.boolean(),
  explanation: z.string(),
  latencyMs: z.number(),
});
export const SIE_SCHEMAS = {
  slotPlanRequest,
  slotPlanDecision,
  dispatchPlanRequest,
  dispatchPlanDecision,
  sieEnvelope,
  snapshotParcel,
  snapshotAgent,
};
