import { Schema } from "mongoose";
import * as E from "@saarvyn/shared";
/** 05-DATA-MODEL. Every schema uses strict 'throw', timestamps, enums from the shared folder. */
const opts = { strict: "throw", timestamps: true, versionKey: false };
const { ObjectId, Mixed } = Schema.Types;
const ref = (r) => ({ type: ObjectId, ref: r });
const enumOf = (v) => ({ type: String, enum: v });
const GeoPoint = new Schema(
  { type: { type: String, enum: ["Point"], default: "Point" }, coordinates: { type: [Number], required: true } },
  { _id: false, strict: "throw" },
);
const LineString = new Schema(
  {
    type: { type: String, enum: ["LineString"], default: "LineString" },
    coordinates: { type: [[Number]], default: [] },
  },
  { _id: false, strict: "throw" },
);
export const geo = (lat, lng) => ({ type: "Point", coordinates: [lng, lat] });
export const latLng = (p) => (p ? { lat: p.coordinates[1], lng: p.coordinates[0] } : null);
/* ---------- identity & organisation ---------- */
export const UserSchema = new Schema(
  {
    username: { type: String, required: true, lowercase: true, trim: true },
    name: { type: String, required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: String,
    passwordHash: String,
    role: { ...enumOf(E.ROLES), required: true },
    status: { ...enumOf(E.USER_STATUSES), default: "ACTIVE" },
    branchId: ref("Branch"),
    partnerId: ref("Partner"),
    customerId: ref("Customer"),
    employeeId: ref("Employee"),
    partnerAdmin: { type: Boolean, default: false },
    mustChangePassword: { type: Boolean, default: false },
    /** Set when an admin gave a temporary password: it must be changed at the next sign in, demo accounts too. */
    tempPassword: { type: Boolean, default: false },
    failedLogins: { type: Number, default: 0 },
    failedLoginsDay: { type: Number, default: 0 },
    failedWindowStart: Date,
    lockedUntil: Date,
    lastLoginAt: Date,
    tokenVersion: { type: Number, default: 0 },
    isDemo: { type: Boolean, default: false },
    themePref: { ...enumOf(E.THEME_PREFS), default: "SYSTEM" },
    sidebarCollapsed: { type: Boolean, default: false },
  },
  opts,
);
UserSchema.index({ username: 1 }, { unique: true });
UserSchema.index({ email: 1 }, { unique: true });
UserSchema.index({ role: 1, branchId: 1 });
/** Refresh token families (rotation with reuse detection) and the sessions list. */
export const SessionSchema = new Schema(
  {
    userId: { ...ref("User"), required: true },
    familyId: { type: String, required: true },
    tokenHash: { type: String, required: true },
    usedHashes: { type: [String], default: [] },
    ip: String,
    userAgent: String,
    lastUsedAt: Date,
    expiresAt: { type: Date, required: true },
    revokedAt: Date,
    revokedReason: String,
    reauthUntil: Date,
    actingBranchId: ref("Branch"),
  },
  opts,
);
SessionSchema.index({ familyId: 1 }, { unique: true });
SessionSchema.index({ tokenHash: 1 });
SessionSchema.index({ usedHashes: 1 });
SessionSchema.index({ userId: 1, revokedAt: 1 });
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
/** Single use hashed tokens: magic links, invites, password resets, reauth and data request email codes. */
export const AuthTokenSchema = new Schema(
  {
    kind: { type: String, enum: ["MAGIC", "INVITE", "RESET", "REAUTH_CODE", "DATA_REQUEST_CODE"], required: true },
    tokenHash: { type: String, required: true },
    userId: ref("User"),
    email: String,
    expiresAt: { type: Date, required: true },
    usedAt: Date,
    tries: { type: Number, default: 0 },
  },
  opts,
);
AuthTokenSchema.index({ tokenHash: 1 }, { unique: true });
AuthTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });
export const EmployeeSchema = new Schema(
  {
    code: { type: String, required: true },
    userId: ref("User"),
    name: { type: String, required: true },
    role: { ...enumOf(E.ROLES), required: true },
    branchId: ref("Branch"),
    phone: { type: String, required: true },
    email: String,
    emergencyContact: { type: new Schema({ name: String, phone: String }, { _id: false, strict: "throw" }) },
    joinedOn: { type: Date, default: () => new Date() },
    vehicle: {
      type: new Schema(
        { type: enumOf(E.VEHICLE_TYPES), regNo: String, capacityUnits: Number, allowsLarge: Boolean, maxStops: Number },
        { _id: false, strict: "throw" },
      ),
    },
    homeBase: GeoPoint,
    locationConsent: {
      type: new Schema({ granted: Boolean, at: Date, version: String }, { _id: false, strict: "throw" }),
    },
    salaryMonthlyPaise: { type: Number, default: 0 },
    status: { ...enumOf(E.EMPLOYEE_STATUSES), default: "ACTIVE" },
    photoInitials: String,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
EmployeeSchema.index({ code: 1 }, { unique: true });
EmployeeSchema.index({ branchId: 1, role: 1, status: 1 });
const SlotSettings = new Schema(
  {
    windowsEnabled: [enumOf(E.WINDOW_IDS)],
    bufferPct: Number,
    maxStopsBike: Number,
    maxStopsVan: Number,
    autonomyMode: enumOf(E.AUTONOMY_MODES),
  },
  { _id: false, strict: "throw" },
);
const SlotLimits = new Schema(
  { bufferPctMin: Number, bufferPctMax: Number, capacityMultiplierMax: Number },
  { _id: false, strict: "throw" },
);
export const BranchSchema = new Schema(
  {
    code: { type: String, required: true },
    city: { type: String, required: true },
    state: { type: String, required: true },
    status: { ...enumOf(E.BRANCH_STATUSES), default: "DRAFT" },
    address: String,
    location: GeoPoint,
    pinCodes: { type: [String], default: [] },
    /** Delivery zones: named groups of PIN codes. Slot capacity and agent territories are planned per zone. */
    zones: {
      type: [
        new Schema({ code: String, name: String, color: String, pins: [String] }, { _id: false, strict: "throw" }),
      ],
      default: [],
    },
    managerUserId: ref("User"),
    warehouseIds: [ref("Warehouse")],
    slotSettings: { type: SlotSettings, default: () => ({ ...E.DEFAULT_SLOT_SETTINGS }) },
    slotLimits: { type: SlotLimits, default: () => ({ ...E.DEFAULT_SLOT_LIMITS }) },
    fixedCostPerDayPaise: { type: Number, default: 450000 },
    /** Route cost rates the optimiser minimises (paise): per km by vehicle and per minute of agent time. */
    routeCosts: {
      bikePerKmPaise: { type: Number, default: 300 },
      vanPerKmPaise: { type: Number, default: 800 },
      perMinutePaise: { type: Number, default: 200 },
    },
    launchedAt: Date,
    deactivatedAt: Date,
    gateInstructionTemplates: { type: [String], default: [] },
    notificationPrefs: { type: Mixed, default: {} },
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
BranchSchema.index({ code: 1 }, { unique: true });
BranchSchema.index({ status: 1 });
export const PinCodeSchema = new Schema(
  {
    pin: { type: String, required: true },
    branchId: { ...ref("Branch"), required: true },
    locality: String,
    centroid: GeoPoint,
    active: { type: Boolean, default: true },
  },
  opts,
);
PinCodeSchema.index({ pin: 1 }, { unique: true, partialFilterExpression: { active: true } });
PinCodeSchema.index({ branchId: 1 });
PinCodeSchema.index({ centroid: "2dsphere" });
export const WarehouseSchema = new Schema(
  {
    code: { type: String, required: true },
    branchId: { ...ref("Branch"), required: true },
    name: String,
    address: String,
    location: GeoPoint,
    capacityUnits: Number,
    dockHours: {
      type: new Schema({ open: String, close: String }, { _id: false, strict: "throw" }),
      default: () => ({ open: "07:00", close: "22:00" }),
    },
    zones: {
      type: [new Schema({ code: String, name: String, capacityUnits: Number }, { _id: false, strict: "throw" })],
      default: [],
    },
    status: { type: String, enum: ["ACTIVE", "INACTIVE"], default: "ACTIVE" },
  },
  opts,
);
WarehouseSchema.index({ code: 1 }, { unique: true });
export const PartnerSchema = new Schema(
  {
    code: { type: String, required: true },
    name: { type: String, required: true },
    isSimulated: { type: Boolean, default: true },
    status: { ...enumOf(E.PARTNER_STATUSES), default: "ACTIVE" },
    contact: { type: new Schema({ name: String, email: String }, { _id: false, strict: "throw" }) },
    webhook: {
      type: new Schema(
        {
          url: String,
          secretHash: String,
          secretEnc: String,
          secretLast4: String,
          previousSecretEnc: String,
          previousValidUntil: Date,
          active: Boolean,
        },
        { _id: false, strict: "throw" },
      ),
      default: () => ({ active: false }),
    },
    sla: {
      type: new Schema(
        { graceDays: Number, maxAttempts: Number, returnWindowDays: Number, penaltyPaise: Number },
        { _id: false, strict: "throw" },
      ),
      default: () => ({ ...E.DEFAULT_PARTNER_SLA }),
    },
    pricingOverride: { type: Mixed },
    branchIds: [ref("Branch")],
    trackingPrefix: String,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
PartnerSchema.index({ code: 1 }, { unique: true });
export const PartnerApiKeySchema = new Schema(
  {
    partnerId: { ...ref("Partner"), required: true },
    prefix: { type: String, required: true },
    hash: String,
    name: String,
    createdBy: ref("User"),
    lastUsedAt: Date,
    revokedAt: Date,
  },
  opts,
);
PartnerApiKeySchema.index({ prefix: 1 }, { unique: true });
const Address = new Schema(
  {
    id: String,
    label: String,
    line1: String,
    line2: String,
    locality: String,
    city: String,
    pin: String,
    location: GeoPoint,
    isDefault: Boolean,
  },
  { _id: false, strict: "throw" },
);
export const CustomerSchema = new Schema(
  {
    code: { type: String, required: true },
    name: String,
    email: { type: String, required: true, lowercase: true },
    phone: String,
    status: { ...enumOf(E.CUSTOMER_STATUSES), default: "UNCLAIMED" },
    addresses: { type: [Address], default: [] },
    preferences: {
      type: new Schema(
        {
          windows: [enumOf(E.WINDOW_IDS)],
          avoidDays: [Number],
          gateInstructions: String,
          alternateRecipients: [new Schema({ name: String, relation: String }, { _id: false, strict: "throw" })],
          combineDeliveries: Boolean,
          emailOptIn: { type: new Schema({ reports: Boolean }, { _id: false, strict: "throw" }) },
        },
        { _id: false, strict: "throw" },
      ),
      default: () => ({
        windows: [],
        avoidDays: [],
        alternateRecipients: [],
        combineDeliveries: false,
        emailOptIn: { reports: false },
      }),
    },
    tokenVersion: { type: Number, default: 0 },
    consents: {
      type: [
        new Schema(
          { type: String, version: String, grantedAt: Date, withdrawnAt: Date },
          { _id: false, strict: "throw" },
        ),
      ],
      default: [],
    },
    prioritySlotCredit: { type: Number, default: 0 },
    gated: { type: Boolean, default: false },
    stats: {
      type: new Schema({ deliveries: Number, failures: Number }, { _id: false, strict: "throw" }),
      default: () => ({ deliveries: 0, failures: 0 }),
    },
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
CustomerSchema.index({ code: 1 }, { unique: true });
CustomerSchema.index({ email: 1 }, { unique: true });
CustomerSchema.index({ phone: 1 });
CustomerSchema.index({ "addresses.location": "2dsphere" });
/* ---------- parcels & custody ---------- */
export const ManifestSchema = new Schema(
  {
    code: { type: String, required: true },
    partnerId: { ...ref("Partner"), required: true },
    branchId: { ...ref("Branch"), required: true },
    source: enumOf(E.MANIFEST_SOURCES),
    expectedCount: { type: Number, default: 0 },
    receivedCount: { type: Number, default: 0 },
    missingCount: { type: Number, default: 0 },
    unexpectedCount: { type: Number, default: 0 },
    rejectedCount: { type: Number, default: 0 },
    status: { ...enumOf(E.MANIFEST_STATUSES), default: "OPEN" },
    idempotencyKey: { type: String, required: true },
    submittedAt: { type: Date, default: () => new Date() },
    closedAt: Date,
    handover: String,
    response: Mixed,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
ManifestSchema.index({ partnerId: 1, idempotencyKey: 1 }, { unique: true });
ManifestSchema.index({ code: 1 }, { unique: true });
ManifestSchema.index({ branchId: 1, status: 1 });
const Otp = new Schema(
  { hash: String, enc: String, expiresAt: Date, tries: Number, lockedAt: Date, issuedCount: Number },
  { _id: false, strict: "throw" },
);
export const ParcelSchema = new Schema(
  {
    code: { type: String, required: true },
    partnerId: { ...ref("Partner"), required: true },
    partnerTrackingId: { type: String, required: true },
    partnerOrderId: String,
    manifestId: ref("Manifest"),
    branchId: { ...ref("Branch"), required: true },
    warehouseId: ref("Warehouse"),
    customerId: { ...ref("Customer"), required: true },
    addressId: String,
    deliveryLocation: GeoPoint,
    pin: String,
    class: enumOf(E.PARCEL_CLASSES),
    units: Number,
    weightGrams: Number,
    dims: [Number],
    fragile: { type: Boolean, default: false },
    declaredValuePaise: { type: Number, default: 0 },
    codAmountPaise: { type: Number, default: 0 },
    expectedArrival: Date,
    arrivalProb: Number,
    promisedBy: String,
    status: { ...enumOf(E.PARCEL_STATUSES), required: true },
    statusBeforeHold: enumOf(E.PARCEL_STATUSES),
    earliestDate: String,
    deliveryDate: String,
    window: enumOf(E.WINDOW_IDS),
    windowSource: { type: String, enum: ["CUSTOMER", "SUPPORT", "AUTO", "MANAGER"] },
    reservationId: ref("SlotReservation"),
    assignmentId: ref("Assignment"),
    attemptCount: { type: Number, default: 0 },
    rescheduleCount: { type: Number, default: 0 },
    combineGroupId: String,
    /**
     * A parcel that could not be delivered on its day (agent's shift ended or a failed attempt). After the customer
     * chooses a new window, the manager assigns it by hand (Dispatch, Missed parcels); auto assign leaves it alone.
     * Cleared once it is assigned.
     */
    missed: {
      reason: String,
      at: Date,
      agentId: ref("Employee"),
      count: { type: Number, default: 1 },
      /** Set when the manager gives the parcel to an agent (Dispatch, Missed parcels). */
      assignedAt: Date,
      assignedBy: ref("User"),
    },
    /** A "choose a new window" email waiting until the customer has a day they can book (sent when a plan publishes). */
    invitePending: {
      template: String,
      data: { type: Schema.Types.Mixed },
      at: Date,
    },
    /** Parcels entered by hand at the warehouse wait for the branch manager's approval before planning. */
    approval: {
      status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"] },
      requestedBy: ref("User"),
      requestedAt: Date,
      decidedBy: ref("User"),
      decidedAt: Date,
      reason: String,
    },
    combineOptIn: { type: Boolean, default: false },
    zone: String,
    otp: Otp,
    riskScore: Number,
    labelPrintedAt: Date,
    receivedAt: Date,
    deliveredAt: Date,
    closedAt: Date,
    onTime: Boolean,
    lastFailureReason: String,
    gateInstructions: String,
    alternateRecipient: { type: new Schema({ name: String, relation: String }, { _id: false, strict: "throw" }) },
    flags: { type: [enumOf(E.PARCEL_FLAGS)], default: [] },
    lostRequestedBy: ref("User"),
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
ParcelSchema.index({ code: 1 }, { unique: true });
ParcelSchema.index({ partnerId: 1, partnerTrackingId: 1 }, { unique: true });
ParcelSchema.index({ partnerOrderId: 1 });
ParcelSchema.index({ partnerTrackingId: 1 });
ParcelSchema.index({ branchId: 1, status: 1 });
ParcelSchema.index({ branchId: 1, deliveryDate: 1, window: 1 });
ParcelSchema.index({ customerId: 1, status: 1 });
ParcelSchema.index({ assignmentId: 1 });
ParcelSchema.index({ deliveryLocation: "2dsphere" });
const Actor = new Schema(
  {
    kind: enumOf(E.ACTOR_KINDS),
    userId: ObjectId,
    role: String,
    decisionId: ObjectId,
    name: String,
    simulated: Boolean,
  },
  { _id: false, strict: "throw" },
);
export const ParcelEventSchema = new Schema(
  {
    parcelId: { ...ref("Parcel"), required: true },
    returnId: ref("ReturnRequest"),
    type: { type: String, required: true },
    from: String,
    to: String,
    at: { type: Date, default: () => new Date() },
    actor: Actor,
    location: GeoPoint,
    data: Mixed,
  },
  { ...opts, timestamps: false },
);
ParcelEventSchema.index({ parcelId: 1, at: 1 });
const Holder = new Schema({ type: enumOf(E.HOLDER_TYPES), id: String }, { _id: false, strict: "throw" });
export const CustodyEventSchema = new Schema(
  {
    parcelId: ref("Parcel"),
    returnId: ref("ReturnRequest"),
    kind: enumOf(E.CUSTODY_KINDS),
    fromHolder: Holder,
    toHolder: Holder,
    scannedBy: ref("User"),
    confirmedBy: ref("User"),
    pendingConfirmation: { type: Boolean, default: false },
    manual: { type: Boolean, default: false },
    at: { type: Date, default: () => new Date() },
    location: GeoPoint,
  },
  { ...opts, timestamps: false },
);
CustodyEventSchema.index({ parcelId: 1, at: 1 });
CustodyEventSchema.index({ kind: 1, pendingConfirmation: 1 });
/* ---------- scheduling & dispatch ---------- */
export const SlotPlanSchema = new Schema(
  {
    branchId: { ...ref("Branch"), required: true },
    date: { type: String, required: true },
    status: enumOf(E.SLOT_PLAN_STATUSES),
    decisionId: ref("AiDecision"),
    source: enumOf(E.SLOT_PLAN_SOURCES),
    publishAt: Date,
    publishedAt: Date,
    approvedBy: ref("User"),
    summary: {
      type: new Schema(
        {
          forecastParcels: Number,
          receivedParcels: Number,
          agentsRostered: Number,
          expectedAbsent: Number,
          capacityUnits: Number,
          utilisation: Number,
          agentMinutesAvailable: Number,
          agentMinutesNeeded: Number,
          /** The manager's own total forecast, when they typed one; planning uses it instead of the AI number. */
          managerForecastParcels: { type: Number, default: null },
          /** Parcels the warehouse said it expects (arriving the day before), and the AI's number before blending. */
          expectedArrivals: { type: Number, default: null },
          aiOnlyForecastParcels: { type: Number, default: null },
        },
        { _id: false, strict: "throw" },
      ),
    },
    warnings: { type: [Mixed], default: [] },
    /** Per zone: the AI forecast, the manager's own forecast (if typed), and planned agents and capacity. */
    zones: {
      type: [
        new Schema(
          {
            zone: String,
            name: String,
            aiForecast: { p10: Number, p50: Number, p90: Number },
            managerForecast: { type: Number, default: null },
            agents: Number,
            capacityUnits: Number,
            agentCapacityUnits: Number,
          },
          { _id: false, strict: "throw" },
        ),
      ],
      default: [],
    },
    /** Which agents work which zones on that day (their territory). Routes stay inside it. */
    /** AI capacity per window before zone limits, so a changed forecast can share it again. */
    aiWindowTotals: { type: Schema.Types.Mixed },
    /** True once the manager saved agent zones by hand; forecast changes then keep them. */
    territoriesSetByManager: { type: Boolean, default: false },
    territories: {
      type: [new Schema({ agentId: ref("Employee"), zones: [String] }, { _id: false, strict: "throw" })],
      default: [],
    },
    approvedAt: Date,
    lastEditedBy: ref("User"),
    lastEditedAt: Date,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
SlotPlanSchema.index({ branchId: 1, date: 1, status: 1 });
export const DeliverySlotSchema = new Schema(
  {
    branchId: { ...ref("Branch"), required: true },
    planId: { ...ref("SlotPlan"), required: true },
    date: { type: String, required: true },
    window: enumOf(E.WINDOW_IDS),
    /** Delivery zone code (for example HYD-Z1). Capacity is shared by every PIN code in the zone. */
    zone: String,
    pin: String,
    capacityUnits: { type: Number, default: 0 },
    reservedUnits: { type: Number, default: 0 },
    status: { ...enumOf(E.SLOT_STATUSES), default: "OPEN" },
    version: { type: Number, default: 0 },
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
DeliverySlotSchema.index(
  { planId: 1, window: 1, zone: 1 },
  { unique: true, partialFilterExpression: { zone: { $exists: true } } },
);
DeliverySlotSchema.index({ branchId: 1, date: 1, window: 1, zone: 1 });
DeliverySlotSchema.index({ date: 1, status: 1 });
export const SlotReservationSchema = new Schema(
  {
    slotId: { ...ref("DeliverySlot"), required: true },
    parcelId: ref("Parcel"),
    parcelIds: [ref("Parcel")],
    returnId: ref("ReturnRequest"),
    customerId: ref("Customer"),
    units: Number,
    status: { ...enumOf(E.RESERVATION_STATUSES), default: "ACTIVE" },
    source: enumOf(E.RESERVATION_SOURCES),
    decisionId: ref("AiDecision"),
    releasedReason: String,
    date: String,
    window: enumOf(E.WINDOW_IDS),
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
SlotReservationSchema.index(
  { parcelId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "ACTIVE", parcelId: { $exists: true } } },
);
SlotReservationSchema.index(
  { returnId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "ACTIVE", returnId: { $exists: true } } },
);
SlotReservationSchema.index({ slotId: 1, status: 1 });
/** Parcels the warehouse expects per partner and day (entered by the warehouse operator; used in planning). */
export const ExpectedArrivalSchema = new Schema(
  {
    branchId: { ...ref("Branch"), required: true },
    partnerId: { ...ref("Partner"), required: true },
    date: { type: String, required: true },
    expectedCount: { type: Number, required: true, min: 0 },
    updatedBy: ref("User"),
    mismatchCheckedAt: Date,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
ExpectedArrivalSchema.index({ branchId: 1, partnerId: 1, date: 1 }, { unique: true });
/** Customer feedback after a delivery: five star questions, a link that works for 3 days. */
export const FeedbackSchema = new Schema(
  {
    parcelId: { ...ref("Parcel"), required: true },
    parcelCode: String,
    customerId: ref("Customer"),
    agentId: ref("Employee"),
    branchId: ref("Branch"),
    partnerId: ref("Partner"),
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    deliveredAt: Date,
    onTime: Boolean,
    ratings: {
      onTime: { type: Number, min: 1, max: 5 },
      courtesy: { type: Number, min: 1, max: 5 },
      condition: { type: Number, min: 1, max: 5 },
      updates: { type: Number, min: 1, max: 5 },
      overall: { type: Number, min: 1, max: 5 },
    },
    comment: String,
    submittedAt: Date,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
FeedbackSchema.index({ tokenHash: 1 }, { unique: true });
FeedbackSchema.index({ branchId: 1, submittedAt: -1 });
FeedbackSchema.index({ agentId: 1, submittedAt: -1 });
export const ShiftSchema = new Schema(
  {
    branchId: ref("Branch"),
    agentId: { ...ref("Employee"), required: true },
    date: { type: String, required: true },
    template: enumOf(E.SHIFT_TEMPLATES),
    start: String,
    end: String,
    source: { ...enumOf(E.SHIFT_SOURCES), default: "MANAGER" },
    status: { ...enumOf(E.SHIFT_STATUSES), default: "ROSTERED" },
    /** Shift start code the warehouse operator sends to the agent (hash; enc only for the demo test hook). */
    startCode: {
      hash: String,
      enc: String,
      expiresAt: Date,
      tries: { type: Number, default: 0 },
      sentBy: ref("User"),
      sentAt: Date,
      verifiedAt: Date,
    },
    /** Manager's capacity for this agent on this day; used exactly as given instead of the vehicle's. */
    capacityUnits: Number,
    maxStops: Number,
    /** Set when End shift (or the 23:00 day close) has moved undelivered parcels back to slot choice. */
    closedAt: Date,
    /** The agent pressed Request start code; cleared when the warehouse sends one. */
    codeRequestedAt: Date,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
ShiftSchema.index({ agentId: 1, date: 1 }, { unique: true });
ShiftSchema.index({ branchId: 1, date: 1 });
export const AttendanceSchema = new Schema(
  {
    agentId: { ...ref("Employee"), required: true },
    branchId: ref("Branch"),
    date: { type: String, required: true },
    checkInAt: Date,
    checkInLocation: GeoPoint,
    checkOutAt: Date,
    /** Checked out by the 23:00 day close, not by the agent. */
    autoCheckOut: Boolean,
    status: enumOf(E.ATTENDANCE_STATUSES),
    correctedBy: ref("User"),
    correctionReason: String,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
AttendanceSchema.index({ agentId: 1, date: 1 }, { unique: true });
AttendanceSchema.index({ branchId: 1, date: 1 });
export const LeaveRequestSchema = new Schema(
  {
    agentId: { ...ref("Employee"), required: true },
    branchId: ref("Branch"),
    from: String,
    to: String,
    type: enumOf(E.LEAVE_TYPES),
    reason: String,
    status: { ...enumOf(E.LEAVE_STATUSES), default: "PENDING" },
    decidedBy: ref("User"),
    decisionNote: String,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
LeaveRequestSchema.index({ branchId: 1, status: 1 });
export const AvailabilityReportSchema = new Schema(
  {
    agentId: { ...ref("Employee"), required: true },
    branchId: ref("Branch"),
    kind: enumOf(E.AVAILABILITY_KINDS),
    from: Date,
    to: Date,
    note: String,
    acknowledgedBy: ref("User"),
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
const Reason = new Schema({ code: String, text: String }, { _id: false, strict: "throw" });
export const AssignmentSchema = new Schema(
  {
    parcelId: ref("Parcel"),
    returnId: ref("ReturnRequest"),
    agentId: { ...ref("Employee"), required: true },
    branchId: ref("Branch"),
    date: String,
    window: enumOf(E.WINDOW_IDS),
    routeId: ref("Route"),
    stopSeq: Number,
    status: { ...enumOf(E.ASSIGNMENT_STATUSES), default: "ACTIVE" },
    source: enumOf(E.ASSIGNMENT_SOURCES),
    decisionId: ref("AiDecision"),
    assignedBy: ref("User"),
    reason: Reason,
    previousAssignmentId: ref("Assignment"),
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
AssignmentSchema.index({ branchId: 1, date: 1, status: 1 });
AssignmentSchema.index({ agentId: 1, date: 1, status: 1 });
AssignmentSchema.index(
  { parcelId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "ACTIVE", parcelId: { $exists: true } } },
);
AssignmentSchema.index({ returnId: 1, status: 1 });
const Stop = new Schema(
  {
    seq: Number,
    kind: enumOf(E.STOP_KINDS),
    parcelIds: [ObjectId],
    returnIds: [ObjectId],
    location: GeoPoint,
    window: enumOf(E.WINDOW_IDS),
    etaStart: Date,
    etaEnd: Date,
    serviceMinutes: Number,
    status: { ...enumOf(E.STOP_STATUSES), default: "PENDING" },
    arrivedAt: Date,
    doneAt: Date,
  },
  { _id: false, strict: "throw" },
);
export const RouteSchema = new Schema(
  {
    branchId: ref("Branch"),
    agentId: { ...ref("Employee"), required: true },
    date: String,
    run: Number,
    status: { ...enumOf(E.ROUTE_STATUSES), default: "PROVISIONAL" },
    decisionId: ref("AiDecision"),
    stops: { type: [Stop], default: [] },
    geometry: LineString,
    distanceKm: Number,
    durationMin: Number,
    /** Route cost (distance and agent time) and the same stops in nearest first order, for comparison. */
    costPaise: Number,
    baselineCostPaise: Number,
    baselineDistanceKm: Number,
    savingPct: Number,
    lateMin: Number,
    baselineLateMin: Number,
    version: { type: Number, default: 1 },
    changeRequests: { type: [new Schema({ at: Date, note: String }, { _id: false, strict: "throw" })], default: [] },
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
RouteSchema.index({ agentId: 1, date: 1, run: 1 }, { unique: true });
RouteSchema.index({ branchId: 1, date: 1 });
export const DeliveryAttemptSchema = new Schema(
  {
    kind: enumOf(E.ATTEMPT_KINDS),
    parcelIds: [ref("Parcel")],
    returnId: ref("ReturnRequest"),
    agentId: { ...ref("Employee"), required: true },
    branchId: ref("Branch"),
    routeId: ref("Route"),
    stopSeq: Number,
    arrivedAt: Date,
    arrivedLocation: GeoPoint,
    finishedAt: Date,
    outcome: enumOf(E.ATTEMPT_OUTCOMES),
    failureReason: enumOf(E.FAILURE_REASONS),
    failureNote: String,
    waitStartedAt: Date,
    callTappedAt: Date,
    receiver: { type: new Schema({ type: enumOf(E.RECEIVER_TYPES), name: String }, { _id: false, strict: "throw" }) },
    otpVerifiedAt: Date,
    distanceMeters: Number,
    scannedParcelIds: { type: [ObjectId], default: [] },
    photoKeys: { type: [String], default: [] },
    flags: { type: [String], default: [] },
    clientActionIds: { type: [String], default: [] },
    serviceMinutes: Number,
    attemptNo: Number,
    window: enumOf(E.WINDOW_IDS),
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
DeliveryAttemptSchema.index({ agentId: 1, arrivedAt: -1 });
DeliveryAttemptSchema.index({ parcelIds: 1 });
export const AgentLocationSchema = new Schema(
  {
    agentId: { ...ref("Employee"), required: true },
    branchId: ref("Branch"),
    at: Date,
    location: GeoPoint,
    speedKmh: Number,
    accuracyM: Number,
  },
  { ...opts, timestamps: false },
);
AgentLocationSchema.index({ agentId: 1, at: -1 });
AgentLocationSchema.index({ at: 1 }, { expireAfterSeconds: 2592000 });
/* ---------- returns, cod, incidents, support ---------- */
export const ReturnRequestSchema = new Schema(
  {
    code: { type: String, required: true },
    partnerId: { ...ref("Partner"), required: true },
    originalParcelId: { ...ref("Parcel"), required: true },
    exchangeParcelId: ref("Parcel"),
    customerId: ref("Customer"),
    branchId: ref("Branch"),
    pickupLocation: GeoPoint,
    pin: String,
    reason: String,
    status: { ...enumOf(E.RETURN_STATUSES), default: "REQUESTED" },
    pickupDate: String,
    window: enumOf(E.WINDOW_IDS),
    reservationId: ref("SlotReservation"),
    assignmentId: ref("Assignment"),
    attemptCount: { type: Number, default: 0 },
    pickupCode: {
      type: new Schema(
        { hash: String, expiresAt: Date, tries: Number, verifiedAt: Date },
        { _id: false, strict: "throw" },
      ),
    },
    condition: enumOf(E.RETURN_CONDITIONS),
    photoKeys: { type: [String], default: [] },
    partnerReturnId: String,
    pickedUpAt: Date,
    receivedAt: Date,
    handedOverAt: Date,
    handoverBatchId: String,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
ReturnRequestSchema.index({ code: 1 }, { unique: true });
ReturnRequestSchema.index({ partnerId: 1, partnerReturnId: 1 }, { unique: true });
ReturnRequestSchema.index({ branchId: 1, status: 1 });
ReturnRequestSchema.index({ customerId: 1 });
export const CodCollectionSchema = new Schema(
  {
    parcelId: ref("Parcel"),
    attemptId: ref("DeliveryAttempt"),
    agentId: ref("Employee"),
    branchId: ref("Branch"),
    partnerId: ref("Partner"),
    amountPaise: Number,
    mode: enumOf(E.COD_MODES),
    upiRef: String,
    collectedAt: Date,
    date: String,
    depositId: ref("CodDeposit"),
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
CodCollectionSchema.index({ branchId: 1, date: 1, agentId: 1 });
CodCollectionSchema.index({ parcelId: 1 }, { unique: true });
export const CodDepositSchema = new Schema(
  {
    agentId: ref("Employee"),
    branchId: ref("Branch"),
    date: String,
    expectedCashPaise: Number,
    countedCashPaise: Number,
    receivedBy: ref("User"),
    status: enumOf(E.DEPOSIT_STATUSES),
    incidentId: ref("Incident"),
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
CodDepositSchema.index({ branchId: 1, date: 1 });
const Note = new Schema({ by: ObjectId, byName: String, at: Date, text: String }, { _id: false, strict: "throw" });
export const IncidentSchema = new Schema(
  {
    code: { type: String, required: true },
    type: enumOf(E.INCIDENT_TYPES),
    severity: enumOf(E.SEVERITIES),
    branchId: ref("Branch"),
    parcelId: ref("Parcel"),
    returnId: ref("ReturnRequest"),
    agentId: ref("Employee"),
    partnerId: ref("Partner"),
    holdApplied: { type: Boolean, default: false },
    status: { ...enumOf(E.INCIDENT_STATUSES), default: "OPEN" },
    ownerUserId: ref("User"),
    dueAt: Date,
    notes: { type: [Note], default: [] },
    aiRecommendation: {
      type: new Schema({ decisionId: ObjectId, text: String, action: String }, { _id: false, strict: "throw" }),
    },
    resolution: {
      type: new Schema({ code: String, text: String, by: ObjectId, at: Date }, { _id: false, strict: "throw" }),
    },
    evidence: Mixed,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
IncidentSchema.index({ code: 1 }, { unique: true });
IncidentSchema.index({ branchId: 1, status: 1, severity: 1 });
const Message = new Schema(
  { by: ObjectId, byName: String, byKind: String, at: Date, text: String, internal: Boolean },
  { _id: false, strict: "throw" },
);
export const SupportTicketSchema = new Schema(
  {
    code: { type: String, required: true },
    subject: String,
    createdByKind: enumOf(E.TICKET_CREATED_BY),
    customerId: ref("Customer"),
    partnerId: ref("Partner"),
    parcelId: ref("Parcel"),
    category: enumOf(E.TICKET_CATEGORIES),
    priority: enumOf(E.TICKET_PRIORITIES),
    status: { ...enumOf(E.TICKET_STATUSES), default: "OPEN" },
    branchId: ref("Branch"),
    assigneeUserId: ref("User"),
    escalatedTo: String,
    responseDueAt: Date,
    messages: { type: [Message], default: [] },
    aiSuggestion: {
      type: new Schema(
        { category: String, priority: String, reply: String, decisionId: ObjectId },
        { _id: false, strict: "throw" },
      ),
    },
    resolution: {
      type: new Schema({ outcome: String, text: String, by: ObjectId, at: Date }, { _id: false, strict: "throw" }),
    },
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
SupportTicketSchema.index({ code: 1 }, { unique: true });
SupportTicketSchema.index({ status: 1, priority: 1, responseDueAt: 1 });
/* ---------- notifications & integrations ---------- */
export const NotificationSchema = new Schema(
  {
    userId: { ...ref("User"), required: true },
    kind: enumOf(E.NOTIFICATION_KINDS),
    title: String,
    body: String,
    link: String,
    severity: { type: String, default: "LOW" },
    readAt: Date,
  },
  opts,
);
NotificationSchema.index({ userId: 1, readAt: 1, createdAt: -1 });
NotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 86400 });
export const EmailOutboxSchema = new Schema(
  {
    to: { type: String, required: true },
    template: enumOf(E.EMAIL_TEMPLATES),
    data: Mixed,
    sendAfter: { type: Date, default: () => new Date() },
    status: { ...enumOf(E.EMAIL_STATUSES), default: "QUEUED" },
    causedByDecisionId: ref("AiDecision"),
    attempts: { type: Number, default: 0 },
    lastError: String,
    messageId: String,
    category: { ...enumOf(E.EMAIL_CATEGORIES), default: "TRANSACTIONAL" },
    parcelId: ref("Parcel"),
    sentAt: Date,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
EmailOutboxSchema.index({ status: 1, sendAfter: 1 });
EmailOutboxSchema.index({ causedByDecisionId: 1 });
export const WebhookDeliverySchema = new Schema(
  {
    partnerId: { ...ref("Partner"), required: true },
    event: enumOf(E.WEBHOOK_EVENTS),
    payload: Mixed,
    eventId: { type: String, required: true },
    attempt: { type: Number, default: 0 },
    status: { ...enumOf(E.WEBHOOK_STATUSES), default: "PENDING" },
    nextAttemptAt: { type: Date, default: () => new Date() },
    responseCode: Number,
    responseMs: Number,
    lastError: String,
    deliveredAt: Date,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
WebhookDeliverySchema.index({ eventId: 1 }, { unique: true });
WebhookDeliverySchema.index({ partnerId: 1, status: 1, nextAttemptAt: 1 });
export const SimPartnerInboxSchema = new Schema(
  {
    partnerCode: String,
    headers: Mixed,
    payload: Mixed,
    signatureValid: Boolean,
    receivedAt: { type: Date, default: () => new Date() },
  },
  opts,
);
SimPartnerInboxSchema.index({ partnerCode: 1, receivedAt: -1 });
export const PartnerLeadSchema = new Schema(
  {
    name: String,
    email: String,
    company: String,
    monthlyParcels: String,
    cities: [String],
    message: String,
    kind: { type: String, enum: ["DEMO", "CONTACT"], default: "DEMO" },
    consentAt: Date,
    status: { ...enumOf(E.LEAD_STATUSES), default: "NEW" },
  },
  opts,
);
export const OutboxEventSchema = new Schema(
  {
    eventId: { type: String, required: true },
    type: { type: String, required: true },
    aggregateId: String,
    payload: Mixed,
    occurredAt: { type: Date, default: () => new Date() },
    publishedAt: Date,
    claimedAt: Date,
    attempts: { type: Number, default: 0 },
    lastError: String,
  },
  { ...opts, timestamps: false },
);
OutboxEventSchema.index({ publishedAt: 1, occurredAt: 1 });
OutboxEventSchema.index({ eventId: 1 }, { unique: true });
export const IdempotencyKeySchema = new Schema(
  {
    key: String,
    principal: String,
    route: String,
    requestHash: String,
    response: Mixed,
    statusCode: Number,
    status: { type: String, enum: ["IN_PROGRESS", "DONE"], default: "IN_PROGRESS" },
    createdAt: { type: Date, default: () => new Date() },
  },
  { strict: "throw", versionKey: false },
);
IdempotencyKeySchema.index({ key: 1, route: 1, principal: 1 }, { unique: true });
IdempotencyKeySchema.index({ createdAt: 1 }, { expireAfterSeconds: 48 * 3600 });
/* ---------- finance ---------- */
export const LedgerEntrySchema = new Schema(
  {
    date: { type: String, required: true },
    branchId: ref("Branch"),
    partnerId: ref("Partner"),
    agentId: ref("Employee"),
    kind: enumOf(E.LEDGER_KINDS),
    amountPaise: { type: Number, required: true },
    basis: { ...enumOf(E.BASES), default: "ACTUAL" },
    refType: String,
    refId: String,
    createdBy: ref("User"),
    reason: String,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
LedgerEntrySchema.index({ date: 1, branchId: 1, kind: 1 });
LedgerEntrySchema.index({ partnerId: 1, date: 1 });
LedgerEntrySchema.index(
  { kind: 1, refId: 1 },
  { unique: true, partialFilterExpression: { refId: { $type: "string" } } },
);
export const InvoiceSchema = new Schema(
  {
    code: { type: String, required: true },
    partnerId: ref("Partner"),
    period: { type: new Schema({ from: String, to: String }, { _id: false, strict: "throw" }) },
    lines: {
      type: [
        new Schema(
          { kind: String, label: String, count: Number, amountPaise: Number },
          { _id: false, strict: "throw" },
        ),
      ],
      default: [],
    },
    penaltiesPaise: Number,
    codRemitPaise: Number,
    totalPaise: Number,
    status: { ...enumOf(E.INVOICE_STATUSES), default: "DRAFT" },
    pdfKey: String,
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
InvoiceSchema.index({ code: 1 }, { unique: true });
/* ---------- AI ---------- */
export const AiDecisionSchema = new Schema(
  {
    code: { type: String, required: true },
    capability: { type: String, enum: E.AI_CAPABILITY_IDS },
    branchId: ref("Branch"),
    date: String,
    trigger: enumOf(E.AI_TRIGGERS),
    title: String,
    snapshotKey: String,
    snapshotHash: String,
    request: Mixed,
    response: Mixed,
    modelVersions: { type: Mixed, default: {} },
    fallbackUsed: Boolean,
    latencyMs: Number,
    applied: { type: Boolean, default: false },
    appliedAt: Date,
    undoUntil: Date,
    undoneAt: Date,
    undoneBy: ref("User"),
    before: Mixed,
    affected: { type: [new Schema({ kind: String, id: String }, { _id: false, strict: "throw" })], default: [] },
    explanation: String,
    guardrailErrors: { type: [String], default: [] },
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
AiDecisionSchema.index({ code: 1 }, { unique: true });
AiDecisionSchema.index({ capability: 1, createdAt: -1 });
AiDecisionSchema.index({ branchId: 1, createdAt: -1 });
export const AiPredictionSchema = new Schema(
  {
    capability: String,
    modelVersion: String,
    subject: { type: new Schema({ kind: String, id: String }, { _id: false, strict: "throw" }) },
    predictedAt: Date,
    target: String,
    predicted: Number,
    actual: Number,
    resolvedAt: Date,
    branchId: ref("Branch"),
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
AiPredictionSchema.index({ capability: 1, modelVersion: 1, resolvedAt: 1 });
AiPredictionSchema.index({ "subject.id": 1, target: 1 });
export const AiModelSchema = new Schema(
  {
    capability: String,
    version: String,
    algorithm: String,
    status: enumOf(E.AI_MODEL_STATUSES),
    trainedAt: Date,
    dataWindow: Mixed,
    metrics: Mixed,
    comparison: Mixed,
    hubPath: String,
    sha256: String,
    featureList: [String],
    notes: String,
  },
  opts,
);
AiModelSchema.index({ capability: 1, version: 1 }, { unique: true });
export const AiJobSchema = new Schema(
  {
    name: String,
    branchId: ref("Branch"),
    scheduledFor: Date,
    startedAt: Date,
    finishedAt: Date,
    status: enumOf(E.JOB_STATUSES),
    error: String,
    decisionId: ref("AiDecision"),
  },
  opts,
);
AiJobSchema.index({ createdAt: -1 });
export const AiChatSessionSchema = new Schema(
  {
    userId: ref("User"),
    role: String,
    scope: Mixed,
    messages: {
      type: [
        new Schema(
          { role: String, content: String, toolName: String, citations: [String], at: Date, useful: Boolean },
          { _id: false, strict: "throw" },
        ),
      ],
      default: [],
    },
    model: String,
    tokensIn: { type: Number, default: 0 },
    tokensOut: { type: Number, default: 0 },
  },
  opts,
);
AiChatSessionSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 86400 });
/* ---------- governance ---------- */
export const AuditLogSchema = new Schema(
  {
    at: { type: Date, default: () => new Date() },
    actor: {
      type: new Schema(
        {
          userId: ObjectId,
          name: String,
          role: String,
          viaViewAs: Boolean,
          ip: String,
          userAgent: String,
          kind: String,
        },
        { _id: false, strict: "throw" },
      ),
    },
    action: { type: String, required: true },
    object: { type: new Schema({ kind: String, id: String, code: String }, { _id: false, strict: "throw" }) },
    branchId: ref("Branch"),
    before: Mixed,
    after: Mixed,
    reason: String,
    flags: { type: [String], default: [] },
    category: { type: String, enum: ["GENERAL", "FINANCE", "PERMISSION"], default: "GENERAL" },
  },
  { strict: "throw", versionKey: false },
);
AuditLogSchema.index({ at: -1 });
AuditLogSchema.index({ "object.id": 1 });
AuditLogSchema.index({ "actor.userId": 1, at: -1 });
AuditLogSchema.index({ branchId: 1, at: -1 });
export const SettingsSchema = new Schema(
  {
    _id: { type: String, default: "company" },
    pricing: Mixed,
    cutoffs: Mixed,
    otp: Mixed,
    permissionToggles: Mixed,
    defaultSlotLimits: Mixed,
    email: Mixed,
    demo: Mixed,
    aiServices: { type: Mixed, default: {} },
    autonomyDefault: { type: String, default: "AUTO" },
    simulator: Mixed,
  },
  opts,
);
export const ConsentRecordSchema = new Schema(
  {
    subject: {
      type: new Schema({ kind: enumOf(E.CONSENT_SUBJECT_KINDS), id: String }, { _id: false, strict: "throw" }),
    },
    type: enumOf(E.CONSENT_TYPES),
    version: String,
    granted: Boolean,
    at: { type: Date, default: () => new Date() },
    ip: String,
  },
  opts,
);
ConsentRecordSchema.index({ "subject.id": 1, type: 1, at: -1 });
export const DataRequestSchema = new Schema(
  {
    code: { type: String, required: true },
    customerId: ref("Customer"),
    email: String,
    type: enumOf(E.DATA_REQUEST_TYPES),
    status: { ...enumOf(E.DATA_REQUEST_STATUSES), default: "RECEIVED" },
    dueAt: Date,
    notes: String,
    exportKey: String,
    handledBy: ref("User"),
  },
  opts,
);
DataRequestSchema.index({ code: 1 }, { unique: true });
export const DailyMetricSchema = new Schema(
  {
    date: { type: String, required: true },
    branchId: { type: ObjectId, default: null },
    partnerId: { type: ObjectId, default: null },
    agentId: { type: ObjectId, default: null },
    metric: { type: String, required: true },
    value: Number,
    basis: { ...enumOf(E.BASES), default: "ACTUAL" },
  },
  opts,
);
DailyMetricSchema.index({ date: 1, branchId: 1, partnerId: 1, agentId: 1, metric: 1 }, { unique: true });
export const JobRunSchema = new Schema(
  {
    name: String,
    branchId: ref("Branch"),
    scheduledFor: Date,
    startedAt: Date,
    finishedAt: Date,
    status: { type: String, enum: ["RUNNING", "OK", "FAILED", "SKIPPED"] },
    error: String,
    lockKey: String,
    durationMs: Number,
  },
  opts,
);
JobRunSchema.index({ createdAt: -1 });
JobRunSchema.index({ name: 1, createdAt: -1 });
export const CounterSchema = new Schema(
  { _id: String, seq: { type: Number, default: 0 } },
  { strict: "throw", versionKey: false },
);
export const ReportSchema = new Schema(
  {
    kind: { type: String, enum: ["DAILY_BRANCH", "WEEKLY_COMPANY"], required: true },
    branchId: ref("Branch"),
    date: String,
    title: String,
    sections: Mixed,
    text: String,
    aiSummary: String,
    kpis: Mixed,
    decisionId: ref("AiDecision"),
    isDemo: { type: Boolean, default: false },
  },
  opts,
);
ReportSchema.index({ kind: 1, branchId: 1, date: -1 });
export const MODEL_DEFS = {
  User: { schema: UserSchema, collection: "users" },
  Session: { schema: SessionSchema, collection: "sessions" },
  AuthToken: { schema: AuthTokenSchema, collection: "auth_tokens" },
  Employee: { schema: EmployeeSchema, collection: "employees" },
  Branch: { schema: BranchSchema, collection: "branches" },
  PinCode: { schema: PinCodeSchema, collection: "pin_codes" },
  Warehouse: { schema: WarehouseSchema, collection: "warehouses" },
  Partner: { schema: PartnerSchema, collection: "partners" },
  PartnerApiKey: { schema: PartnerApiKeySchema, collection: "partner_api_keys" },
  Customer: { schema: CustomerSchema, collection: "customers" },
  Manifest: { schema: ManifestSchema, collection: "manifests" },
  Parcel: { schema: ParcelSchema, collection: "parcels" },
  ParcelEvent: { schema: ParcelEventSchema, collection: "parcel_events" },
  CustodyEvent: { schema: CustodyEventSchema, collection: "custody_events" },
  SlotPlan: { schema: SlotPlanSchema, collection: "slot_plans" },
  DeliverySlot: { schema: DeliverySlotSchema, collection: "delivery_slots" },
  SlotReservation: { schema: SlotReservationSchema, collection: "slot_reservations" },
  Shift: { schema: ShiftSchema, collection: "shifts" },
  Attendance: { schema: AttendanceSchema, collection: "attendance" },
  LeaveRequest: { schema: LeaveRequestSchema, collection: "leave_requests" },
  AvailabilityReport: { schema: AvailabilityReportSchema, collection: "availability_reports" },
  Assignment: { schema: AssignmentSchema, collection: "assignments" },
  Route: { schema: RouteSchema, collection: "routes" },
  DeliveryAttempt: { schema: DeliveryAttemptSchema, collection: "delivery_attempts" },
  Feedback: { schema: FeedbackSchema, collection: "feedback" },
  ExpectedArrival: { schema: ExpectedArrivalSchema, collection: "expected_arrivals" },
  AgentLocation: { schema: AgentLocationSchema, collection: "agent_locations" },
  ReturnRequest: { schema: ReturnRequestSchema, collection: "return_requests" },
  CodCollection: { schema: CodCollectionSchema, collection: "cod_collections" },
  CodDeposit: { schema: CodDepositSchema, collection: "cod_deposits" },
  Incident: { schema: IncidentSchema, collection: "incidents" },
  SupportTicket: { schema: SupportTicketSchema, collection: "support_tickets" },
  Notification: { schema: NotificationSchema, collection: "notifications" },
  EmailOutbox: { schema: EmailOutboxSchema, collection: "email_outbox" },
  WebhookDelivery: { schema: WebhookDeliverySchema, collection: "webhook_deliveries" },
  SimPartnerInbox: { schema: SimPartnerInboxSchema, collection: "sim_partner_inbox" },
  PartnerLead: { schema: PartnerLeadSchema, collection: "partner_leads" },
  OutboxEvent: { schema: OutboxEventSchema, collection: "outbox_events" },
  IdempotencyKey: { schema: IdempotencyKeySchema, collection: "idempotency_keys" },
  LedgerEntry: { schema: LedgerEntrySchema, collection: "ledger_entries" },
  Invoice: { schema: InvoiceSchema, collection: "invoices" },
  AiDecision: { schema: AiDecisionSchema, collection: "ai_decisions" },
  AiPrediction: { schema: AiPredictionSchema, collection: "ai_predictions" },
  AiModel: { schema: AiModelSchema, collection: "ai_models" },
  AiJob: { schema: AiJobSchema, collection: "ai_jobs" },
  AiChatSession: { schema: AiChatSessionSchema, collection: "ai_chat_sessions" },
  AuditLog: { schema: AuditLogSchema, collection: "audit_logs" },
  Settings: { schema: SettingsSchema, collection: "settings" },
  ConsentRecord: { schema: ConsentRecordSchema, collection: "consent_records" },
  DataRequest: { schema: DataRequestSchema, collection: "data_requests" },
  DailyMetric: { schema: DailyMetricSchema, collection: "daily_metrics" },
  JobRun: { schema: JobRunSchema, collection: "job_runs" },
  Counter: { schema: CounterSchema, collection: "counters" },
  Report: { schema: ReportSchema, collection: "reports" },
};
