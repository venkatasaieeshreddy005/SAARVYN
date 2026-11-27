/**
 * Every enum used anywhere in SAARVYN. Apps import from here and never retype a string.
 */
const tuple = (...v) => v;
export const ROLES = tuple(
  "SUPER_ADMIN",
  "OPS_ADMIN",
  "BRANCH_MANAGER",
  "WAREHOUSE_OPERATOR",
  "DELIVERY_AGENT",
  "SUPPORT_EXECUTIVE",
  "PARTNER_USER",
  "CUSTOMER",
);
export const ROLE_ABBR = {
  SUPER_ADMIN: "SA",
  OPS_ADMIN: "OPS",
  BRANCH_MANAGER: "BM",
  WAREHOUSE_OPERATOR: "WO",
  DELIVERY_AGENT: "DA",
  SUPPORT_EXECUTIVE: "SE",
  PARTNER_USER: "PU",
  CUSTOMER: "CU",
};
export const ROLE_LABEL = {
  SUPER_ADMIN: "Super Admin",
  OPS_ADMIN: "Ops Admin",
  BRANCH_MANAGER: "Branch manager",
  WAREHOUSE_OPERATOR: "Warehouse operator",
  DELIVERY_AGENT: "Delivery agent",
  SUPPORT_EXECUTIVE: "Support executive",
  PARTNER_USER: "Partner user",
  CUSTOMER: "Customer",
};
export const ROLE_HOME = {
  SUPER_ADMIN: "/admin",
  OPS_ADMIN: "/admin",
  BRANCH_MANAGER: "/branch",
  WAREHOUSE_OPERATOR: "/warehouse",
  DELIVERY_AGENT: "/agent",
  SUPPORT_EXECUTIVE: "/support",
  PARTNER_USER: "/partner",
  CUSTOMER: "/app",
};
export const USER_STATUSES = tuple("INVITED", "ACTIVE", "LOCKED", "DEACTIVATED");
export const THEME_PREFS = tuple("SYSTEM", "LIGHT", "DARK");
export const PARCEL_STATUSES = tuple(
  "MANIFESTED",
  "COLLECTED",
  "RECEIVED",
  "AWAITING_SLOT",
  "SCHEDULED",
  "ASSIGNED",
  "OUT_FOR_DELIVERY",
  "ATTEMPT_FAILED",
  "AT_HUB_AFTER_ATTEMPT",
  "ON_HOLD",
  "RTO_PENDING",
  "DELIVERED",
  "RTO_HANDED_OVER",
  "CANCELLED",
  "LOST",
);
export const TERMINAL_PARCEL_STATUSES = ["DELIVERED", "RTO_HANDED_OVER", "CANCELLED", "LOST"];
export const isTerminalParcelStatus = (s) => TERMINAL_PARCEL_STATUSES.includes(s);
export const PARCEL_STATUS_LABEL = {
  MANIFESTED: "Manifested",
  COLLECTED: "Collected",
  RECEIVED: "Received",
  AWAITING_SLOT: "Awaiting window",
  SCHEDULED: "Scheduled",
  ASSIGNED: "Assigned",
  OUT_FOR_DELIVERY: "Out for delivery",
  ATTEMPT_FAILED: "Attempt failed",
  AT_HUB_AFTER_ATTEMPT: "Back at hub",
  ON_HOLD: "On hold",
  RTO_PENDING: "Return to origin pending",
  DELIVERED: "Delivered",
  RTO_HANDED_OVER: "Returned to partner",
  CANCELLED: "Cancelled",
  LOST: "Lost",
};
export const PARCEL_STATUS_TONE = {
  MANIFESTED: "muted",
  COLLECTED: "muted",
  RECEIVED: "info",
  AWAITING_SLOT: "info",
  SCHEDULED: "accent",
  ASSIGNED: "accent",
  OUT_FOR_DELIVERY: "warning",
  DELIVERED: "success",
  ATTEMPT_FAILED: "danger",
  AT_HUB_AFTER_ATTEMPT: "danger",
  ON_HOLD: "danger",
  RTO_PENDING: "muted",
  RTO_HANDED_OVER: "muted",
  CANCELLED: "muted",
  LOST: "muted",
};
export const WINDOW_IDS = tuple("W1", "W2", "W3", "W4");
export const WINDOWS = {
  W1: { id: "W1", start: "09:00", end: "12:00", label: "9 AM to 12 PM", color: "#0EA5E9", colorDark: "#38BDF8" },
  W2: { id: "W2", start: "12:00", end: "15:00", label: "12 PM to 3 PM", color: "#14B8A6", colorDark: "#2DD4BF" },
  W3: { id: "W3", start: "15:00", end: "18:00", label: "3 PM to 6 PM", color: "#F59E0B", colorDark: "#FBBF24" },
  W4: { id: "W4", start: "18:00", end: "21:00", label: "6 PM to 9 PM", color: "#8B5CF6", colorDark: "#A78BFA" },
};
export const PARCEL_CLASSES = tuple("S", "M", "L");
export const CLASS_UNITS = { S: 1, M: 2, L: 4 };
export const PARCEL_FLAGS = tuple("MANUAL_ENTRY", "GPS_FAR", "NO_GPS", "LATE");
export const BRANCH_STATUSES = tuple("PLANNED", "DRAFT", "ACTIVE", "PAUSED", "DEACTIVATED");
export const AUTONOMY_MODES = tuple("AUTO", "ASSISTED");
export const VEHICLE_TYPES = tuple("BIKE", "VAN");
export const EMPLOYEE_STATUSES = tuple("ACTIVE", "INACTIVE");
export const SHIFT_TEMPLATES = tuple("MORNING", "EVENING", "CUSTOM");
export const SHIFT_TEMPLATE_TIMES = {
  MORNING: { start: "08:30", end: "18:00" },
  EVENING: { start: "11:30", end: "21:00" },
};
export const SHIFT_SOURCES = tuple("MANAGER", "AI_SUGGESTION");
export const SHIFT_STATUSES = tuple("ROSTERED", "CANCELLED");
export const ATTENDANCE_STATUSES = tuple("PRESENT", "ABSENT", "LEAVE", "LATE");
export const LEAVE_TYPES = tuple("CASUAL", "SICK", "EMERGENCY");
export const LEAVE_STATUSES = tuple("PENDING", "APPROVED", "REJECTED");
export const AVAILABILITY_KINDS = tuple("ABSENCE", "VEHICLE_PROBLEM", "TEMP_UNAVAILABLE");
export const PARTNER_STATUSES = tuple("ACTIVE", "SUSPENDED");
export const CUSTOMER_STATUSES = tuple("UNCLAIMED", "ACTIVE", "DELETION_REQUESTED", "DELETED");
export const MANIFEST_SOURCES = tuple("API", "CSV", "SIMULATOR", "WAREHOUSE");
export const MANIFEST_STATUSES = tuple("OPEN", "RECEIVING", "CLOSED");
export const MANIFEST_REJECTION_CODES = tuple(
  "PIN_NOT_SERVED",
  "BRANCH_PAUSED",
  "OVERWEIGHT",
  "DUPLICATE_TRACKING_ID",
  "INVALID_FIELD",
);
export const HANDOVER_MODES = tuple("DROP_AT_SAARVYN", "COLLECT_FROM_PARTNER");
export const ACTOR_KINDS = tuple("USER", "SYSTEM", "AI", "PARTNER");
export const CUSTODY_KINDS = tuple(
  "COLLECTED",
  "RECEIVED",
  "ZONE_MOVE",
  "HANDOVER_OUT",
  "RETURN_IN",
  "DELIVERED",
  "RTO_OUT",
  "RETURN_PICKED",
  "RETURN_TO_PARTNER",
);
export const HOLDER_TYPES = tuple("PARTNER", "WAREHOUSE", "AGENT", "CUSTOMER");
export const RECEIVE_CONDITIONS = tuple("GOOD", "DAMAGED");
export const SLOT_PLAN_STATUSES = tuple("PROPOSED", "HELD", "OPEN", "CLOSED", "DISCARDED");
export const SLOT_PLAN_SOURCES = tuple("AI", "FALLBACK", "MANUAL");
export const SLOT_STATUSES = tuple("OPEN", "BLOCKED", "CLOSED");
export const RESERVATION_STATUSES = tuple("ACTIVE", "RELEASED", "CONSUMED");
export const RESERVATION_SOURCES = tuple("CUSTOMER", "SUPPORT", "AUTO", "MANAGER");
export const SLOT_OPTION_STATES = tuple("AVAILABLE", "FEW_LEFT", "FULL");
export const ASSIGNMENT_STATUSES = tuple("ACTIVE", "REPLACED", "CANCELLED", "COMPLETED");
export const ASSIGNMENT_SOURCES = tuple("AI", "MANAGER");
export const REASSIGN_REASONS = tuple(
  "AGENT_REQUEST",
  "CUSTOMER_REQUEST",
  "LOCAL_KNOWLEDGE",
  "WORKLOAD",
  "VEHICLE",
  "OTHER",
);
export const REASSIGN_REASON_LABEL = {
  AGENT_REQUEST: "Agent request",
  CUSTOMER_REQUEST: "Customer request",
  LOCAL_KNOWLEDGE: "Local knowledge",
  WORKLOAD: "Workload",
  VEHICLE: "Vehicle",
  OTHER: "Other",
};
export const ROUTE_STATUSES = tuple("PROVISIONAL", "ACTIVE", "COMPLETED");
export const STOP_KINDS = tuple("DELIVERY", "PICKUP", "DEPOT");
export const STOP_STATUSES = tuple("PENDING", "ARRIVED", "DONE", "FAILED", "SKIPPED");
export const ATTEMPT_KINDS = tuple("DELIVERY", "PICKUP");
export const ATTEMPT_OUTCOMES = tuple("DELIVERED", "FAILED", "PICKED_UP", "PICKUP_FAILED");
export const FAILURE_REASONS = tuple(
  "CUSTOMER_UNAVAILABLE",
  "CUSTOMER_RESCHEDULE",
  "REFUSED",
  "WRONG_ADDRESS",
  "CANNOT_ACCESS",
  "OTP_NOT_AVAILABLE",
  "PARCEL_DAMAGED",
  "VEHICLE_BREAKDOWN",
  "SAFETY_ISSUE",
  "OTHER",
);
export const FAILURE_REASON_LABEL = {
  CUSTOMER_UNAVAILABLE: "Customer unavailable",
  CUSTOMER_RESCHEDULE: "Customer asked to reschedule",
  REFUSED: "Refused",
  WRONG_ADDRESS: "Wrong address",
  CANNOT_ACCESS: "Cannot access location",
  OTP_NOT_AVAILABLE: "OTP not available",
  PARCEL_DAMAGED: "Parcel damaged",
  VEHICLE_BREAKDOWN: "Vehicle breakdown",
  SAFETY_ISSUE: "Safety issue",
  OTHER: "Other",
};
export const FAILURE_REASONS_NEED_PHOTO = ["PARCEL_DAMAGED", "CANNOT_ACCESS"];
export const WAIT_TIMER_MINUTES = 10;
export const RECEIVER_TYPES = tuple("CUSTOMER", "ALTERNATE");
export const RETURN_STATUSES = tuple(
  "REQUESTED",
  "AWAITING_SLOT",
  "SCHEDULED",
  "ASSIGNED",
  "PICKUP_FAILED",
  "PICKED_UP",
  "RECEIVED_AT_HUB",
  "HANDED_TO_PARTNER",
  "CANCELLED",
);
export const RETURN_STATUS_LABEL = {
  REQUESTED: "Requested",
  AWAITING_SLOT: "Awaiting window",
  SCHEDULED: "Scheduled",
  ASSIGNED: "Assigned",
  PICKUP_FAILED: "Pickup failed",
  PICKED_UP: "Picked up",
  RECEIVED_AT_HUB: "At hub",
  HANDED_TO_PARTNER: "Handed to partner",
  CANCELLED: "Cancelled",
};
export const RETURN_CONDITIONS = tuple("GOOD", "DAMAGED", "ITEM_MISMATCH");
export const COD_MODES = tuple("CASH", "UPI_SIMULATED");
export const DEPOSIT_STATUSES = tuple("MATCHED", "MISMATCH", "RESOLVED");
export const INCIDENT_TYPES = tuple(
  "DAMAGED_AT_INTAKE",
  "OVERWEIGHT",
  "MISSING_AT_WAREHOUSE",
  "MISSING_AT_HANDOVER",
  "WRONG_ADDRESS",
  "CUSTOMER_REJECTED",
  "OTP_LOCKED",
  "AGENT_UNABLE",
  "VEHICLE_BREAKDOWN",
  "COD_MISMATCH",
  "MANUAL_ENTRY_PATTERN",
  "ANOMALY",
  "SLA_BREACH",
  "PARTNER_INTEGRATION",
);
export const INCIDENT_TYPE_LABEL = {
  DAMAGED_AT_INTAKE: "Damaged at intake",
  OVERWEIGHT: "Overweight",
  MISSING_AT_WAREHOUSE: "Missing at warehouse",
  MISSING_AT_HANDOVER: "Missing at handover",
  WRONG_ADDRESS: "Wrong address",
  CUSTOMER_REJECTED: "Customer rejected",
  OTP_LOCKED: "OTP locked",
  AGENT_UNABLE: "Agent unable",
  VEHICLE_BREAKDOWN: "Vehicle breakdown",
  COD_MISMATCH: "COD mismatch",
  MANUAL_ENTRY_PATTERN: "Manual entry pattern",
  ANOMALY: "Anomaly",
  SLA_BREACH: "SLA breach",
  PARTNER_INTEGRATION: "Partner integration",
};
/** Incident types a warehouse operator may resolve. */
export const WAREHOUSE_INCIDENT_TYPES = [
  "DAMAGED_AT_INTAKE",
  "OVERWEIGHT",
  "MISSING_AT_WAREHOUSE",
  "MISSING_AT_HANDOVER",
  "COD_MISMATCH",
];
/** Incident types a support executive may resolve. */
export const CUSTOMER_INCIDENT_TYPES = ["WRONG_ADDRESS", "CUSTOMER_REJECTED", "OTP_LOCKED"];
export const SEVERITIES = tuple("LOW", "MEDIUM", "HIGH", "CRITICAL");
export const INCIDENT_STATUSES = tuple("OPEN", "IN_PROGRESS", "RESOLVED");
export const INCIDENT_RESOLUTIONS = {
  DAMAGED_AT_INTAKE: ["RETURN_TO_PARTNER", "REPACKED_AND_RELEASED", "PARTNER_ACCEPTED"],
  OVERWEIGHT: ["CLASS_CORRECTED", "RETURN_TO_PARTNER"],
  MISSING_AT_WAREHOUSE: ["FOUND", "NEVER_RECEIVED", "DECLARED_LOST"],
  MISSING_AT_HANDOVER: ["FOUND", "HANDED_OVER_LATER", "DECLARED_LOST"],
  WRONG_ADDRESS: ["ADDRESS_CORRECTED", "RETURN_TO_PARTNER"],
  CUSTOMER_REJECTED: ["RETURN_TO_PARTNER", "RESCHEDULED"],
  OTP_LOCKED: ["OTP_REISSUED", "RESCHEDULED"],
  AGENT_UNABLE: ["REASSIGNED", "RESCHEDULED"],
  VEHICLE_BREAKDOWN: ["REASSIGNED", "VEHICLE_FIXED"],
  COD_MISMATCH: ["CASH_RECOVERED", "WRITTEN_OFF", "COUNT_ERROR"],
  MANUAL_ENTRY_PATTERN: ["EXPLAINED", "COACHING", "ESCALATED"],
  ANOMALY: ["FALSE_POSITIVE", "CONFIRMED_ACTION_TAKEN"],
  SLA_BREACH: ["PENALTY_APPLIED", "WAIVED"],
  PARTNER_INTEGRATION: ["PARTNER_FIXED", "REPLAYED", "WAIVED"],
};
export const TICKET_CATEGORIES = tuple(
  "DELAY",
  "DAMAGED",
  "WRONG_DELIVERY",
  "MISSING",
  "OTP",
  "RETURN",
  "ADDRESS",
  "OTHER",
);
export const TICKET_PRIORITIES = tuple("LOW", "NORMAL", "HIGH", "URGENT");
export const TICKET_STATUSES = tuple("OPEN", "PENDING_CUSTOMER", "ESCALATED", "RESOLVED", "CLOSED");
export const TICKET_CREATED_BY = tuple("CUSTOMER", "PARTNER", "SUPPORT");
export const TICKET_RESPONSE_HOURS = 4;
export const LEDGER_KINDS = tuple(
  "REVENUE_DELIVERY",
  "REVENUE_FRAGILE",
  "REVENUE_COD_FEE",
  "REVENUE_RETURN",
  "REVENUE_RTO",
  "SLA_PENALTY",
  "COST_SALARY_AGENT",
  "COST_SALARY_WO",
  "COST_INCENTIVE",
  "COST_WAREHOUSE",
  "ADJUSTMENT",
);
export const BASES = tuple("ACTUAL", "ESTIMATE");
export const INVOICE_STATUSES = tuple("DRAFT", "SENT", "PAID");
export const EMAIL_TEMPLATES = tuple(
  "slot_invite",
  "slot_confirmed",
  "slot_auto_assigned",
  "slot_changed_by_ops",
  "out_for_delivery_otp",
  "out_for_delivery",
  "delivery_code",
  "pickup_code",
  "shift_start_code",
  "feedback_request",
  "missed_sorry_reschedule",
  "delivered",
  "attempt_failed",
  "delivery_late_apology",
  "return_pickup_invite",
  "return_pickup_confirmed",
  "return_picked_up",
  "customer_magic_link",
  "password_reset",
  "employee_invite",
  "partner_user_invite",
  "reauth_code",
  "data_request_received",
  "data_export_ready",
  "daily_branch_report",
  "lead_received",
);
export const EMAIL_STATUSES = tuple("QUEUED", "SENT", "CANCELLED", "FAILED");
export const EMAIL_CATEGORIES = tuple("TRANSACTIONAL", "REPORT", "MARKETING_NONE");
export const WEBHOOK_EVENTS = tuple(
  "shipment.received",
  "shipment.scheduled",
  "shipment.out_for_delivery",
  "shipment.delivered",
  "shipment.attempt_failed",
  "shipment.rto_initiated",
  "shipment.rto_handed_over",
  "shipment.cancelled",
  "return.scheduled",
  "return.picked_up",
  "return.pickup_failed",
  "return.handed_over",
);
export const WEBHOOK_STATUSES = tuple("PENDING", "DELIVERED", "FAILED", "DEAD");
/** Retry schedule in seconds after each failed attempt: 1 min, 5 min, 30 min, 2 h, 6 h, 24 h then DEAD. */
export const WEBHOOK_RETRY_SECONDS = [60, 300, 1800, 7200, 21600, 86400];
export const DOMAIN_EVENTS = tuple(
  "manifest.submitted",
  "parcel.received",
  "parcel.awaiting_slot",
  "parcel.scheduled",
  "parcel.assigned",
  "parcel.reassigned",
  "parcel.unassigned",
  "parcel.out_for_delivery",
  "parcel.delivered",
  "parcel.attempt_failed",
  "parcel.at_hub",
  "parcel.rto_initiated",
  "parcel.rto_handed_over",
  "parcel.cancelled",
  "parcel.on_hold",
  "parcel.released",
  "parcel.lost",
  "slot_plan.proposed",
  "slot_plan.held",
  "slot_plan.published",
  "slot_plan.undone",
  "return.requested",
  "return.awaiting_slot",
  "return.scheduled",
  "return.assigned",
  "return.picked_up",
  "return.pickup_failed",
  "return.received",
  "return.handed_over",
  "return.cancelled",
  "incident.opened",
  "incident.resolved",
  "agent.checked_in",
  "agent.checked_out",
  "agent.absent",
  "ai.decision.applied",
  "ai.decision.undone",
  "webhook.dead",
  "branch.status_changed",
  "manager.changed",
  "ticket.updated",
);
/** Domain event → partner webhook event. */
export const DOMAIN_TO_WEBHOOK = {
  "parcel.received": "shipment.received",
  "parcel.scheduled": "shipment.scheduled",
  "parcel.out_for_delivery": "shipment.out_for_delivery",
  "parcel.delivered": "shipment.delivered",
  "parcel.attempt_failed": "shipment.attempt_failed",
  "parcel.rto_initiated": "shipment.rto_initiated",
  "parcel.rto_handed_over": "shipment.rto_handed_over",
  "parcel.cancelled": "shipment.cancelled",
  "return.scheduled": "return.scheduled",
  "return.picked_up": "return.picked_up",
  "return.pickup_failed": "return.pickup_failed",
  "return.handed_over": "return.handed_over",
};
export const SCAN_CONTEXTS = tuple(
  "RECEIVE",
  "ZONE",
  "HANDOVER",
  "DELIVERY",
  "RETURN_IN",
  "PARTNER_HANDOVER",
  "LOOKUP",
);
export const SCAN_KINDS = tuple("PARCEL", "RETURN", "ZONE", "NONE");
/** Contexts in which a typed (manual) code writes an audit flag. */
export const MANUAL_FLAG_CONTEXTS = ["DELIVERY", "HANDOVER", "RECEIVE"];
export const AI_TRIGGERS = tuple("SCHEDULE", "EVENT", "USER", "CHAT");
export const AI_MODEL_STATUSES = tuple("CHAMPION", "CHALLENGER", "RETIRED", "FAILED");
export const JOB_STATUSES = tuple("QUEUED", "RUNNING", "OK", "FAILED", "SKIPPED");
export const DATA_REQUEST_TYPES = tuple("ACCESS", "CORRECTION", "ERASURE", "GRIEVANCE", "WITHDRAW_CONSENT");
export const DATA_REQUEST_STATUSES = tuple("RECEIVED", "IN_PROGRESS", "COMPLETED", "REJECTED");
export const CONSENT_TYPES = tuple("PRIVACY_NOTICE", "LOCATION_TRACKING", "MARKETING_NONE", "CONTACT_FORM");
export const CONSENT_SUBJECT_KINDS = tuple("CUSTOMER", "EMPLOYEE", "LEAD");
export const LEAD_STATUSES = tuple("NEW", "CONTACTED", "CLOSED");
export const MONTHLY_PARCEL_BANDS = tuple("UNDER_5K", "5K_TO_25K", "25K_TO_100K", "OVER_100K");
export const MONTHLY_PARCEL_BAND_LABEL = {
  UNDER_5K: "Under 5,000",
  "5K_TO_25K": "5,000 to 25,000",
  "25K_TO_100K": "25,000 to 1,00,000",
  OVER_100K: "Over 1,00,000",
};
export const NOTIFICATION_KINDS = tuple("ALERT", "AI", "MENTION", "INFO");
export const PERMISSION_TOGGLES = tuple(
  "BM_CAN_CREATE_SUPPORT",
  "SE_CAN_RESCHEDULE",
  "OPS_CAN_VIEW_FINANCE",
  "BM_CAN_MARK_LOST",
);
export const DEFAULT_PERMISSION_TOGGLES = {
  BM_CAN_CREATE_SUPPORT: false,
  SE_CAN_RESCHEDULE: true,
  OPS_CAN_VIEW_FINANCE: false,
  BM_CAN_MARK_LOST: false,
};
export const AI_CAPABILITY_IDS = tuple(
  "AI-01",
  "AI-02",
  "AI-03",
  "AI-04",
  "AI-05",
  "AI-06",
  "AI-07",
  "AI-08",
  "AI-09",
  "AI-10",
  "AI-11",
  "AI-12",
  "AI-13",
  "AI-14",
  "AI-15",
  "AI-16",
  "AI-17",
  "AI-18",
  "AI-19",
  "AI-20",
  "AI-21",
  "AI-22",
  "AI-23",
  "AI-24",
  "AI-25",
);
export const AI_CAPABILITIES = {
  "AI-01": { name: "Parcel demand forecasting", type: ["ML"], trainable: true },
  "AI-02": { name: "Service time prediction", type: ["ML"], trainable: true },
  "AI-03": { name: "Travel time prediction", type: ["ML"], trainable: true },
  "AI-04": { name: "Delivery failure risk", type: ["ML"], trainable: true },
  "AI-05": { name: "Workforce requirement and no show", type: ["ML"], trainable: true },
  "AI-06": { name: "Return volume prediction", type: ["ML"], trainable: true },
  "AI-07": { name: "Dynamic slot capacity", type: ["OPT"], trainable: false },
  "AI-08": { name: "Agent assignment", type: ["OPT"], trainable: false },
  "AI-09": { name: "Multi stop route optimisation", type: ["OPT"], trainable: false },
  "AI-10": { name: "Parcel consolidation", type: ["RULE", "OPT"], trainable: false },
  "AI-11": { name: "Warehouse capacity planning", type: ["ML", "RULE"], trainable: false },
  "AI-12": { name: "Return pickup optimisation", type: ["OPT"], trainable: false },
  "AI-13": { name: "Shift optimisation", type: ["OPT"], trainable: false },
  "AI-14": { name: "Ops Copilot", type: ["LLM"], trainable: false },
  "AI-15": { name: "Business Advisor", type: ["LLM"], trainable: false },
  "AI-16": { name: "Branch performance intelligence", type: ["RULE", "ML"], trainable: false },
  "AI-17": { name: "Cost optimisation", type: ["RULE"], trainable: false },
  "AI-18": { name: "Anomaly detection", type: ["ML", "RULE"], trainable: true },
  "AI-19": { name: "SLA risk monitoring", type: ["ML", "RULE"], trainable: false },
  "AI-20": { name: "City digital twin", type: ["SIM"], trainable: false },
  "AI-21": { name: "Support assistance", type: ["LLM", "RULE"], trainable: false },
  "AI-22": { name: "Delivery exception recommendations", type: ["RULE"], trainable: false },
  "AI-23": { name: "Return workflow recommendations", type: ["RULE"], trainable: false },
  "AI-24": { name: "Partner integration monitoring", type: ["RULE"], trainable: false },
  "AI-25": { name: "Automated operational reporting", type: ["RULE", "LLM"], trainable: false },
};
export const TRAINABLE_CAPABILITIES = AI_CAPABILITY_IDS.filter((c) => AI_CAPABILITIES[c].trainable);
export const DEMO_ACCOUNT_KEYS = tuple(
  "superAdmin",
  "opsAdmin",
  "hydManager",
  "blrManager",
  "hydWarehouse",
  "hydAgent",
  "support",
  "amazonPartner",
  "customer",
);
export const DEMO_ACCOUNTS = {
  superAdmin: { username: "owner.admin", label: "Super Admin" },
  opsAdmin: { username: "ops.admin", label: "Ops Admin" },
  hydManager: { username: "hyd.manager", label: "Hyderabad manager" },
  blrManager: { username: "blr.manager", label: "Bengaluru manager" },
  hydWarehouse: { username: "hyd.warehouse01", label: "Warehouse operator" },
  hydAgent: { username: "hyd.agent01", label: "Delivery agent" },
  support: { username: "support01", label: "Support" },
  amazonPartner: { username: "amazon.partner", label: "Amazon partner" },
  customer: { username: "priya.sharma", label: "Customer" },
};
export const ERROR_CODES = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  REAUTH_REQUIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INVALID_TRANSITION: 409,
  SLOT_FULL: 409,
  BRANCH_PAUSED: 409,
  BRANCH_HAS_LIVE_PARCELS: 409,
  PIN_HAS_LIVE_PARCELS: 409,
  CHECKLIST_FAILED: 409,
  GUARDRAIL_VIOLATION: 409,
  OTP_INVALID: 422,
  OTP_LOCKED: 423,
  ACCOUNT_LOCKED: 423,
  RATE_LIMITED: 429,
  DEPENDENCY_UNAVAILABLE: 503,
  INTERNAL: 500,
};
export const LOCATION_CONSENT_VERSION = "loc-2026-01";
export const PRIVACY_NOTICE_VERSION = "privacy-2026-01";
export const LEGAL_LAST_UPDATED = "2026-11-01";

/** Customer feedback after delivery: five questions, each rated 1 to 5 stars. The link works for 3 days. */
export const FEEDBACK_QUESTIONS = [
  { key: "onTime", label: "Did your parcel arrive within the window you chose?" },
  { key: "courtesy", label: "Was the delivery agent polite and helpful?" },
  { key: "condition", label: "Was the parcel in good condition?" },
  { key: "updates", label: "Were our emails and updates clear?" },
  { key: "overall", label: "Overall, how was your delivery?" },
];
export const FEEDBACK_LINK_DAYS = 3;

