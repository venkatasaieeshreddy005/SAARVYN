import { PARCEL_STATUSES, TERMINAL_PARCEL_STATUSES } from "./enums.js";
const NON_TERMINAL = PARCEL_STATUSES.filter((s) => !TERMINAL_PARCEL_STATUSES.includes(s));
/** 04-WORKFLOWS §1. Single source of truth for parcel status changes. */
export const PARCEL_TRANSITIONS = [
  {
    from: ["MANIFESTED"],
    to: "COLLECTED",
    trigger: "collection_scan",
    who: ["WAREHOUSE_OPERATOR", "DELIVERY_AGENT"],
    guard: "parcel in manifest",
  },
  {
    from: ["MANIFESTED", "COLLECTED"],
    to: "RECEIVED",
    trigger: "receive_scan",
    who: ["WAREHOUSE_OPERATOR", "BRANCH_MANAGER", "SYSTEM"],
    guard: "branch owns PIN; weight ≤ 20 kg",
  },
  { from: ["MANIFESTED"], to: "CANCELLED", trigger: "partner_cancel", who: ["PARTNER_USER", "API", "SYSTEM"], guard: "" },
  { from: ["RECEIVED"], to: "AWAITING_SLOT", trigger: "slot_offer", who: ["SYSTEM"], guard: "earliest date computed" },
  {
    from: ["AWAITING_SLOT"],
    to: "SCHEDULED",
    trigger: "reservation",
    who: ["CUSTOMER", "SUPPORT_EXECUTIVE", "SYSTEM", "BRANCH_MANAGER", "SUPER_ADMIN", "OPS_ADMIN"],
    guard: "atomic reservation succeeded",
  },
  {
    from: ["SCHEDULED"],
    to: "AWAITING_SLOT",
    trigger: "reschedule_release",
    who: ["CUSTOMER", "SUPPORT_EXECUTIVE", "BRANCH_MANAGER", "SUPER_ADMIN", "OPS_ADMIN", "SYSTEM"],
    guard: "reschedules < 2, before 20:00 previous day",
  },
  {
    from: ["SCHEDULED"],
    to: "ASSIGNED",
    trigger: "dispatch",
    who: ["SYSTEM", "BRANCH_MANAGER", "SUPER_ADMIN", "OPS_ADMIN"],
    guard: "agent rules BR-09/10",
  },
  {
    from: ["ASSIGNED"],
    to: "ASSIGNED",
    trigger: "reassign",
    who: ["SYSTEM", "BRANCH_MANAGER", "SUPER_ADMIN", "OPS_ADMIN"],
    guard: "before OFD, reason required for humans",
  },
  {
    from: ["ASSIGNED"],
    to: "SCHEDULED",
    trigger: "unassign",
    who: ["BRANCH_MANAGER", "SUPER_ADMIN", "OPS_ADMIN", "SYSTEM"],
    guard: "before OFD",
  },
  {
    from: ["ASSIGNED"],
    to: "OUT_FOR_DELIVERY",
    trigger: "handover",
    who: ["WAREHOUSE_OPERATOR", "DELIVERY_AGENT", "SYSTEM"],
    guard: "date is today",
  },
  {
    from: ["OUT_FOR_DELIVERY"],
    to: "DELIVERED",
    trigger: "otp_verified",
    who: ["DELIVERY_AGENT", "SYSTEM"],
    guard: "BR-12",
  },
  {
    from: ["OUT_FOR_DELIVERY"],
    to: "ATTEMPT_FAILED",
    trigger: "attempt_failed",
    who: ["DELIVERY_AGENT", "SYSTEM"],
    guard: "reason given",
  },
  {
    from: ["ATTEMPT_FAILED"],
    to: "AT_HUB_AFTER_ATTEMPT",
    trigger: "returns_in_scan",
    who: ["WAREHOUSE_OPERATOR", "SYSTEM"],
    guard: "",
  },
  {
    from: ["AT_HUB_AFTER_ATTEMPT"],
    to: "AWAITING_SLOT",
    trigger: "after_hub_retry",
    who: ["SYSTEM"],
    guard: "attempts < maxAttempts and date ≤ deadline + grace",
  },
  {
    from: ["AT_HUB_AFTER_ATTEMPT"],
    to: "RTO_PENDING",
    trigger: "after_hub_rto",
    who: ["SYSTEM"],
    guard: "otherwise, or reason REFUSED",
  },
  {
    from: ["RECEIVED", "AWAITING_SLOT", "SCHEDULED", "ASSIGNED", "AT_HUB_AFTER_ATTEMPT"],
    to: "ON_HOLD",
    trigger: "hold",
    who: ["WAREHOUSE_OPERATOR", "BRANCH_MANAGER", "SUPER_ADMIN", "OPS_ADMIN", "SYSTEM"],
    guard: "",
  },
  {
    from: ["ON_HOLD"],
    to: "PREVIOUS",
    trigger: "release",
    who: ["BRANCH_MANAGER", "WAREHOUSE_OPERATOR", "SUPER_ADMIN", "OPS_ADMIN", "SYSTEM"],
    guard: "incident resolved with release",
  },
  {
    from: ["ON_HOLD", "RECEIVED", "AWAITING_SLOT", "SCHEDULED", "AT_HUB_AFTER_ATTEMPT"],
    to: "RTO_PENDING",
    trigger: "rto",
    who: ["SYSTEM", "BRANCH_MANAGER", "SUPER_ADMIN", "OPS_ADMIN", "PARTNER_USER", "API"],
    guard: "",
  },
  {
    from: ["RTO_PENDING"],
    to: "RTO_HANDED_OVER",
    trigger: "partner_handover",
    who: ["WAREHOUSE_OPERATOR", "SYSTEM"],
    guard: "",
  },
  {
    from: NON_TERMINAL,
    to: "LOST",
    trigger: "declare_lost",
    who: ["SUPER_ADMIN", "BRANCH_MANAGER", "SYSTEM"],
    guard: "incident MISSING open > 48 h",
  },
];
/** Statuses a parcel may return to when released from ON_HOLD. */
export const HOLDABLE_STATUSES = ["RECEIVED", "AWAITING_SLOT", "SCHEDULED", "ASSIGNED", "AT_HUB_AFTER_ATTEMPT"];
export function resolveTarget(rule, to, previous) {
  if (rule.to === "PREVIOUS") return !!previous && to === previous && HOLDABLE_STATUSES.includes(previous);
  return rule.to === to;
}
export function findTransition(from, to, previous) {
  return PARCEL_TRANSITIONS.find((r) => r.from.includes(from) && resolveTarget(r, to, previous));
}
export function canTransition(from, to, previous) {
  return !!findTransition(from, to, previous);
}
export function canActorTransition(from, to, actor, previous) {
  return PARCEL_TRANSITIONS.some(
    (r) => r.from.includes(from) && resolveTarget(r, to, previous) && r.who.includes(actor),
  );
}
export function allowedTargets(from, previous) {
  const out = new Set();
  for (const r of PARCEL_TRANSITIONS) {
    if (!r.from.includes(from)) continue;
    if (r.to === "PREVIOUS") {
      if (previous && HOLDABLE_STATUSES.includes(previous)) out.add(previous);
    } else out.add(r.to);
  }
  return [...out];
}
export class InvalidTransitionError extends Error {
  constructor(from, to, allowed) {
    super(`Cannot move from ${from} to ${to}`);
    this.from = from;
    this.to = to;
    this.allowed = allowed;
    this.code = "INVALID_TRANSITION";
  }
}
export function assertTransition(from, to, previous) {
  const r = findTransition(from, to, previous);
  if (!r) throw new InvalidTransitionError(from, to, allowedTargets(from, previous));
  return r;
}
/** Return request state machine (04-WORKFLOWS §8). */
export const RETURN_TRANSITIONS = {
  REQUESTED: ["AWAITING_SLOT", "CANCELLED"],
  AWAITING_SLOT: ["SCHEDULED", "CANCELLED"],
  SCHEDULED: ["ASSIGNED", "AWAITING_SLOT", "CANCELLED"],
  ASSIGNED: ["PICKED_UP", "PICKUP_FAILED", "SCHEDULED", "CANCELLED"],
  PICKUP_FAILED: ["AWAITING_SLOT", "CANCELLED"],
  PICKED_UP: ["RECEIVED_AT_HUB"],
  RECEIVED_AT_HUB: ["HANDED_TO_PARTNER"],
  HANDED_TO_PARTNER: [],
  CANCELLED: [],
};
export const TERMINAL_RETURN_STATUSES = ["HANDED_TO_PARTNER", "CANCELLED"];
export function canReturnTransition(from, to) {
  return RETURN_TRANSITIONS[from].includes(to);
}
export function assertReturnTransition(from, to) {
  if (!canReturnTransition(from, to)) throw new InvalidTransitionError(from, to, [...RETURN_TRANSITIONS[from]]);
}
/** Status the parcel lands in after a hub return, per BR-14 and §7. */
export function afterHubStatus(input) {
  if (input.lastReason === "REFUSED") return "RTO_PENDING";
  if (input.attempts >= input.maxAttempts) return "RTO_PENDING";
  const deadline = new Date(`${input.promisedBy}T00:00:00Z`);
  deadline.setUTCDate(deadline.getUTCDate() + input.graceDays);
  const today = new Date(`${input.todayIst}T00:00:00Z`);
  return today < deadline ? "AWAITING_SLOT" : "RTO_PENDING";
}
