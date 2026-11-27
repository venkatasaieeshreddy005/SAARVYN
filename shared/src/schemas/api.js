import { z } from "zod";
import {
  AVAILABILITY_KINDS,
  BRANCH_STATUSES,
  COD_MODES,
  DATA_REQUEST_STATUSES,
  DATA_REQUEST_TYPES,
  DEMO_ACCOUNT_KEYS,
  FAILURE_REASONS,
  HANDOVER_MODES,
  INCIDENT_STATUSES,
  INCIDENT_TYPES,
  INVOICE_STATUSES,
  LEAD_STATUSES,
  LEAVE_TYPES,
  LEDGER_KINDS,
  MONTHLY_PARCEL_BANDS,
  PARCEL_CLASSES,
  RECEIVE_CONDITIONS,
  RECEIVER_TYPES,
  REASSIGN_REASONS,
  RETURN_CONDITIONS,
  ROLES,
  SCAN_CONTEXTS,
  SEVERITIES,
  SHIFT_TEMPLATES,
  THEME_PREFS,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  VEHICLE_TYPES,
  WINDOW_IDS,
  AUTONOMY_MODES,
  PERMISSION_TOGGLES,
  AI_CAPABILITY_IDS,
} from "../enums.js";
/* ---------- primitives ---------- */
export const zIstDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
export const zHhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm");
export const zPin = z.string().regex(/^\d{6}$/, "PIN code must be 6 digits");
export const zPhone = z.string().regex(/^\+91[6-9]\d{9}$/, "Use +91 followed by 10 digits");
export const zEmail = z.string().trim().toLowerCase().email("Enter a valid email");
export const zObjectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");
export const zIdOrCode = z.string().min(3).max(64);
export const zPaise = z.number().int().min(0);
export const zWindow = z.enum(WINDOW_IDS);
export const zGeo = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict();
export const zText = (max = 500) => z.string().trim().min(1).max(max);
export const zPassword = z
  .string()
  .min(10, "Use at least 10 characters")
  .max(128)
  .refine((v) => /[a-z]/i.test(v) && /\d/.test(v), "Use letters and numbers");
export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((v) => [25, 50, 100].includes(v), "Page size must be 25, 50 or 100")
    .default(25),
  sort: z.string().max(40).optional(),
  q: z.string().max(100).optional(),
});
/* ---------- auth ---------- */
export const loginBody = z
  .object({ identifier: z.string().trim().min(2).max(120), password: z.string().min(1).max(128) })
  .strict();
export const magicLinkBody = z.object({ email: zEmail }).strict();
export const tokenBody = z.object({ token: z.string().min(16).max(512) }).strict();
export const forgotPasswordBody = z.object({ identifier: z.string().trim().min(2).max(120) }).strict();
export const resetPasswordBody = z.object({ token: z.string().min(16).max(512), password: zPassword }).strict();
export const inviteAcceptBody = resetPasswordBody;
export const reauthBody = z
  .object({
    password: z.string().min(1).max(128).optional(),
    emailCode: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
  })
  .strict()
  .refine((v) => v.password || v.emailCode, "Enter your password or the email code");
export const demoLoginBody = z.object({ account: z.enum(DEMO_ACCOUNT_KEYS) }).strict();
export const viewAsBody = z.object({ branchId: zIdOrCode }).strict();
export const changePasswordBody = z.object({ currentPassword: z.string().min(1), newPassword: zPassword }).strict();
export const themeBody = z.object({ themePref: z.enum(THEME_PREFS) }).strict();
/* ---------- organisation ---------- */
export const slotSettingsBody = z
  .object({
    windowsEnabled: z.array(zWindow).min(1).max(4),
    bufferPct: z.number().int().min(0).max(50),
    maxStopsBike: z.number().int().min(5).max(60),
    maxStopsVan: z.number().int().min(5).max(80),
    autonomyMode: z.enum(AUTONOMY_MODES),
  })
  .strict();
export const slotLimitsBody = z
  .object({
    bufferPctMin: z.number().int().min(0).max(50),
    bufferPctMax: z.number().int().min(0).max(60),
    capacityMultiplierMax: z.number().min(1).max(3),
  })
  .strict()
  .refine((v) => v.bufferPctMin <= v.bufferPctMax, "Minimum buffer must not exceed the maximum");
export const createBranchBody = z
  .object({
    city: zText(60),
    code: z.string().regex(/^[A-Z]{3}-\d{3}$/, "Use a code like PUN-001"),
    state: zText(60),
    address: z.string().trim().max(200).optional(),
    location: zGeo.optional(),
    fromPlannedId: zIdOrCode.optional(),
  })
  .strict();
export const patchBranchBody = z
  .object({
    city: zText(60).optional(),
    state: zText(60).optional(),
    address: z.string().trim().max(200).optional(),
    location: zGeo.optional(),
    fixedCostPerDayPaise: zPaise.optional(),
  })
  .strict();
export const pinCodesBody = z
  .object({
    pins: z
      .array(z.object({ pin: zPin, locality: zText(80), centroid: zGeo.optional() }).strict())
      .min(1)
      .max(200),
  })
  .strict();
export const removePinBody = z.object({ pin: zPin }).strict();
export const warehouseBody = z
  .object({
    branchId: zIdOrCode,
    name: zText(80),
    address: zText(200),
    location: zGeo,
    capacityUnits: z.number().int().min(50).max(20000),
    dockHours: z.object({ open: zHhmm, close: zHhmm }).strict(),
  })
  .strict();
export const patchWarehouseBody = warehouseBody.partial().omit({ branchId: true });
export const zonesBody = z
  .object({
    zones: z
      .array(
        z
          .object({
            code: z.string().regex(/^Z-[A-Z]{3}-[A-Z0-9]{2,4}$/),
            name: zText(40),
            capacityUnits: z.number().int().min(1),
          })
          .strict(),
      )
      .min(1)
      .max(64),
  })
  .strict();
/* ---------- people ---------- */
export const inviteManagerBody = z
  .object({
    name: zText(80),
    email: zEmail,
    phone: zPhone,
    branchId: zIdOrCode,
    replaceExisting: z.enum(["DEACTIVATE", "MOVE_TO_BRANCH"]).optional(),
    moveToBranchId: zIdOrCode.optional(),
  })
  .strict();
export const transferManagerBody = z
  .object({
    toBranchId: zIdOrCode,
    replaceExisting: z.enum(["DEACTIVATE", "MOVE_TO_BRANCH"]).optional(),
    moveToBranchId: zIdOrCode.optional(),
  })
  .strict();
export const vehicleBody = z
  .object({
    type: z.enum(VEHICLE_TYPES),
    regNo: zText(20),
    capacityUnits: z.number().int().min(10).max(400),
    allowsLarge: z.boolean(),
    maxStops: z.number().int().min(5).max(80),
  })
  .strict();
export const createEmployeeBody = z
  .object({
    name: zText(80),
    email: zEmail,
    phone: zPhone,
    role: z
      .enum(ROLES)
      .refine(
        (r) => ["WAREHOUSE_OPERATOR", "DELIVERY_AGENT", "SUPPORT_EXECUTIVE", "OPS_ADMIN"].includes(r),
        "Role not allowed here",
      ),
    branchId: zIdOrCode.optional(),
    vehicle: vehicleBody.optional(),
    salaryMonthlyPaise: zPaise.optional(),
    emergencyContact: z
      .object({ name: zText(80), phone: zPhone })
      .strict()
      .optional(),
    homeBase: zGeo.optional(),
  })
  .strict();
export const patchEmployeeBody = z
  .object({
    name: zText(80).optional(),
    phone: zPhone.optional(),
    vehicle: vehicleBody.optional(),
    salaryMonthlyPaise: zPaise.optional(),
    emergencyContact: z
      .object({ name: zText(80), phone: zPhone })
      .strict()
      .optional(),
    homeBase: zGeo.optional(),
  })
  .strict();
export const createOpsAdminBody = z.object({ name: zText(80), email: zEmail, phone: zPhone }).strict();
export const shiftsQuery = z.object({ branchId: zIdOrCode.optional(), from: zIstDate, to: zIstDate });
export const shiftsBulkBody = z
  .object({
    branchId: zIdOrCode,
    shifts: z
      .array(
        z
          .object({
            agentId: zIdOrCode,
            date: zIstDate,
            template: z.enum(SHIFT_TEMPLATES),
            start: zHhmm.optional(),
            end: zHhmm.optional(),
            cancel: z.boolean().optional(),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();
export const shiftSuggestBody = z.object({ branchId: zIdOrCode, weekStart: zIstDate }).strict();
export const attendanceCorrectionBody = z
  .object({
    status: z.enum(["PRESENT", "ABSENT", "LEAVE", "LATE"]),
    reason: zText(300),
    checkInAt: z.string().datetime().optional(),
  })
  .strict();
export const leaveRequestBody = z
  .object({ from: zIstDate, to: zIstDate, type: z.enum(LEAVE_TYPES), reason: zText(300) })
  .strict()
  .refine((v) => v.from <= v.to, "End date must be on or after the start date");
export const leaveDecisionBody = z
  .object({ decision: z.enum(["APPROVED", "REJECTED"]), note: z.string().max(300).optional() })
  .strict();
export const availabilityReportBody = z
  .object({
    kind: z.enum(AVAILABILITY_KINDS),
    from: z.string().datetime(),
    to: z.string().datetime().optional(),
    note: zText(300),
  })
  .strict();
/* ---------- partners ---------- */
export const partnerSlaBody = z
  .object({
    graceDays: z.number().int().min(0).max(10),
    maxAttempts: z.number().int().min(1).max(5),
    returnWindowDays: z.number().int().min(0).max(60),
    penaltyPaise: zPaise,
  })
  .strict();
export const createPartnerBody = z
  .object({
    code: z.string().regex(/^[A-Z0-9]{2,6}$/),
    name: zText(80),
    isSimulated: z.boolean().default(true),
    contact: z.object({ name: zText(80), email: zEmail }).strict(),
    sla: partnerSlaBody.optional(),
    branchIds: z.array(zIdOrCode).default([]),
  })
  .strict();
export const patchPartnerBody = z
  .object({
    name: zText(80).optional(),
    status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
    contact: z
      .object({ name: zText(80), email: zEmail })
      .strict()
      .optional(),
    sla: partnerSlaBody.optional(),
    branchIds: z.array(zIdOrCode).optional(),
  })
  .strict();
export const apiKeyBody = z.object({ name: zText(60) }).strict();
export const webhookBody = z.object({ url: z.string().url().max(300), active: z.boolean() }).strict();
export const partnerUserInviteBody = z.object({ name: zText(80), email: zEmail, phone: zPhone.optional() }).strict();
/* ---------- partner API ---------- */
export const shipmentInput = z
  .object({
    trackingId: z.string().trim().min(3).max(40),
    orderId: z.string().trim().min(3).max(40),
    customer: z.object({ name: zText(80), email: zEmail, phone: zPhone }).strict(),
    address: z
      .object({
        line1: zText(120),
        line2: z.string().trim().max(120).optional(),
        locality: zText(80),
        city: zText(60),
        pin: zPin,
        lat: z.number().optional(),
        lng: z.number().optional(),
      })
      .strict(),
    parcel: z
      .object({
        weightGrams: z.number().int().min(1).max(100_000),
        lengthCm: z.number().min(1).max(300),
        widthCm: z.number().min(1).max(300),
        heightCm: z.number().min(1).max(300),
        fragile: z.boolean().default(false),
        declaredValuePaise: zPaise,
        codAmountPaise: zPaise.default(0),
      })
      .strict(),
    promisedBy: zIstDate,
    expectedArrival: z.string().datetime().optional(),
  })
  .strict();
export const manifestBody = z
  .object({
    branchCode: z.string().regex(/^[A-Z]{3}-\d{3}$/),
    handover: z.enum(HANDOVER_MODES).default("DROP_AT_SAARVYN"),
    /** Rows are validated one by one so a bad row is rejected without failing the batch. */
    shipments: z.array(z.unknown()).min(1).max(500),
  })
  .strict();
export const partnerReturnBody = z
  .object({
    partnerReturnId: z.string().trim().min(3).max(40),
    trackingId: z.string().trim().min(3).max(40),
    reason: zText(200),
    exchange: z
      .object({
        trackingId: z.string().trim().min(3).max(40),
        orderId: z.string().trim().min(3).max(40),
        parcel: shipmentInput.shape.parcel,
        promisedBy: zIstDate,
      })
      .strict()
      .optional(),
  })
  .strict();
export const portalReturnBody = z
  .object({
    parcelId: zIdOrCode,
    reason: zText(200),
    partnerReturnId: z.string().trim().min(3).max(40).optional(),
    withExchange: z.boolean().default(false),
  })
  .strict();
/* ---------- parcels, scan, warehouse ---------- */
export const scanResolveBody = z
  .object({
    code: z.string().trim().min(2).max(64),
    manual: z.boolean().default(false),
    context: z.enum(SCAN_CONTEXTS),
  })
  .strict();
export const receiveBody = z
  .object({
    code: z.string().trim().min(2).max(64),
    manual: z.boolean().default(false),
    manualReason: z.string().trim().max(200).optional(),
    condition: z.enum(RECEIVE_CONDITIONS),
    note: z.string().trim().max(300).optional(),
    actualWeightGrams: z.number().int().min(1).max(100_000).optional(),
    photoKeys: z.array(z.string().max(200)).max(5).optional(),
    zone: z
      .string()
      .regex(/^Z-[A-Z]{3}-[A-Z0-9]{2,4}$/)
      .optional(),
  })
  .strict();
export const unexpectedParcelBody = z
  .object({
    code: z.string().trim().min(2).max(64),
    note: zText(300),
    partnerId: zIdOrCode.optional(),
  })
  .strict();
export const zoneMoveBody = z
  .object({ zone: z.string().regex(/^Z-[A-Z]{3}-[A-Z0-9]{2,4}$/), manual: z.boolean().default(false) })
  .strict();
export const correctionBody = z
  .object({
    reason: zText(300),
    weightGrams: z.number().int().min(1).max(100_000).optional(),
    class: z.enum(PARCEL_CLASSES).optional(),
    address: z
      .object({ line1: zText(120), line2: z.string().max(120).optional(), locality: zText(80), pin: zPin })
      .strict()
      .optional(),
  })
  .strict();
export const holdBody = z.object({ reason: zText(300), incidentType: z.enum(INCIDENT_TYPES).optional() }).strict();
export const reasonBody = z.object({ reason: zText(300) }).strict();
/* ---------- scheduling ---------- */
export const slotPlansQuery = z.object({ branchId: zIdOrCode.optional(), date: zIstDate.optional() });
export const runPlanBody = z.object({ branchId: zIdOrCode.optional(), date: zIstDate }).strict();
/** Manager's own forecast for one zone; null goes back to the AI forecast. */
export const zoneForecastBody = z.object({ managerForecast: z.number().min(0).max(100000).nullable() }).strict();
/** Which agents cover which zones on the plan's day. */
export const territoriesBody = z
  .object({
    territories: z
      .array(z.object({ agentId: z.string().min(1), zones: z.array(z.string().min(1)).min(1).max(10) }).strict())
      .max(200),
  })
  .strict();
/** A branch's delivery zones (names, colours and PIN codes). */
export const deliveryZonesBody = z
  .object({
    zones: z
      .array(
        z
          .object({
            code: z.string().min(2).max(20),
            name: z.string().trim().min(2).max(40),
            color: z
              .string()
              .regex(/^#[0-9a-fA-F]{6}$/)
              .optional(),
            pins: z
              .array(z.string().regex(/^\d{6}$/))
              .min(1)
              .max(100),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();
export const patchSlotBody = z
  .object({
    capacityUnits: z.number().int().min(0).max(1000).optional(),
    status: z.enum(["BLOCKED", "OPEN"]).optional(),
    reason: z.string().max(300).optional(),
  })
  .strict();
export const reservationBody = z
  .object({
    date: zIstDate,
    window: zWindow,
    combineGroupId: z.string().max(60).optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export const combineBody = z.object({ withParcelIds: z.array(zIdOrCode).min(1).max(5) }).strict();
/* ---------- dispatch ---------- */
export const reassignReasonBody = z
  .object({ code: z.enum(REASSIGN_REASONS), text: z.string().trim().max(300).default("") })
  .strict();
export const dispatchQuery = z.object({ branchId: zIdOrCode.optional(), date: zIstDate.optional() });
export const dispatchRunBody = z
  .object({ branchId: zIdOrCode, date: zIstDate, mode: z.enum(["PROVISIONAL", "FINAL"]).default("FINAL") })
  .strict();
export const assignBody = z
  .object({ parcelIds: z.array(zIdOrCode).min(1).max(200), agentId: zIdOrCode, reason: reassignReasonBody.optional() })
  .strict();
/** Route cost rates in paise (₹3 = 300). */
export const routeCostsBody = z
  .object({
    bikePerKmPaise: z.number().int().min(0).max(100000),
    vanPerKmPaise: z.number().int().min(0).max(100000),
    perMinutePaise: z.number().int().min(0).max(100000),
  })
  .strict();
/** Manager's capacity for one agent on one day; any positive value, or null to go back to the vehicle's. */
export const agentCapacityBody = z
  .object({
    date: zIstDate,
    capacityUnits: z.number().int().min(1).max(100000).nullable().optional(),
    maxStops: z.number().int().min(1).max(10000).nullable().optional(),
  })
  .strict();
export const reassignBody = z
  .object({ parcelIds: z.array(zIdOrCode).min(1).max(200), toAgentId: zIdOrCode, reason: reassignReasonBody })
  .strict();
export const unassignBody = z
  .object({ parcelIds: z.array(zIdOrCode).min(1).max(200), reason: reassignReasonBody })
  .strict();
export const rebalancePreviewBody = z.object({ branchId: zIdOrCode, date: zIstDate }).strict();
export const rebalanceApplyBody = z.object({ decisionId: zIdOrCode }).strict();
export const reorderBody = z
  .object({ stopSeqs: z.array(z.number().int().min(1)).min(1), reason: z.string().max(300).optional() })
  .strict();
/* ---------- handover & agent ---------- */
export const handoverScanBody = z
  .object({ code: z.string().trim().min(2).max(64), manual: z.boolean().default(false) })
  .strict();
export const handoverAcceptBody = z
  .object({ parcelIds: z.array(zIdOrCode).max(200), missing: z.array(zIdOrCode).max(200).default([]) })
  .strict();
export const returnsInScanBody = z
  .object({
    code: z.string().trim().min(2).max(64),
    manual: z.boolean().default(false),
    condition: z.enum(RETURN_CONDITIONS).default("GOOD"),
    note: z.string().max(300).optional(),
  })
  .strict();
export const partnerHandoverBody = z
  .object({
    partnerId: zIdOrCode,
    codes: z.array(z.string().trim().min(2).max(64)).min(1).max(500),
    representativeName: zText(80),
  })
  .strict();
export const codDepositBody = z
  .object({ agentId: zIdOrCode, countedCashPaise: zPaise, date: zIstDate.optional() })
  .strict();
export const codReconcileQuery = z.object({ branchId: zIdOrCode.optional(), date: zIstDate.optional() });
export const shiftStartBody = z
  .object({
    location: zGeo,
    consentVersion: z.string().min(3).max(40),
    accuracyM: z.number().optional(),
    /** Start code the warehouse operator sent to the agent's email. */
    code: z.string().regex(/^\d{6}$/, "Enter the 6 digit code"),
  })
  .strict();
export const locationBatchBody = z
  .object({
    points: z
      .array(
        z
          .object({
            at: z.string().datetime(),
            lat: z.number(),
            lng: z.number(),
            speedKmh: z.number().optional(),
            accuracyM: z.number().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(40),
  })
  .strict();
export const arriveBody = z.object({ location: zGeo.optional() }).strict();
export const attemptScanBody = z
  .object({
    code: z.string().trim().min(2).max(64),
    manual: z.boolean().default(false),
    manualReason: z.string().trim().max(200).optional(),
  })
  .strict();
export const codCollectBody = z
  .object({ mode: z.enum(COD_MODES), amountPaise: zPaise, upiRef: z.string().trim().max(40).optional() })
  .strict();
export const verifyOtpBody = z
  .object({
    otp: z.string().regex(/^\d{6}$/, "Enter the 6 digit code"),
    receiver: z.object({ type: z.enum(RECEIVER_TYPES), name: zText(80) }).strict(),
    location: zGeo.optional(),
    photoKeys: z.array(z.string().max(200)).max(3).optional(),
  })
  .strict();
export const failAttemptBody = z
  .object({
    reason: z.enum(FAILURE_REASONS),
    note: z.string().trim().max(300).optional(),
    photoKeys: z.array(z.string().max(200)).max(3).optional(),
    location: zGeo.optional(),
  })
  .strict();
export const pickupVerifyBody = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
export const pickupCompleteBody = z
  .object({
    scanCode: z.string().trim().min(2).max(64),
    manual: z.boolean().default(false),
    condition: z.enum(RETURN_CONDITIONS),
    photoKeys: z.array(z.string().max(200)).max(3).default([]),
  })
  .strict()
  .refine((v) => v.condition === "GOOD" || v.photoKeys.length > 0, "Add a photo for damaged or mismatched items");
export const pickupFailBody = z
  .object({ reason: z.enum(FAILURE_REASONS), note: z.string().trim().max(300).optional() })
  .strict();
export const syncActionTypes = ["ARRIVE", "SCAN", "COD", "VERIFY_OTP", "FAIL", "LOCATION"];
export const syncBody = z
  .object({
    deviceId: z.string().min(4).max(80),
    actions: z
      .array(
        z
          .object({
            clientActionId: z.string().uuid(),
            type: z.enum(syncActionTypes),
            occurredAt: z.string().datetime(),
            payload: z.record(z.string(), z.unknown()),
            hmac: z.string().min(16).max(128),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();
/* ---------- returns ---------- */
export const returnsQuery = paginationQuery.extend({ status: z.string().optional(), branchId: zIdOrCode.optional() });
/* ---------- incidents & support ---------- */
export const createIncidentBody = z
  .object({
    type: z.enum(INCIDENT_TYPES),
    severity: z.enum(SEVERITIES),
    branchId: zIdOrCode.optional(),
    parcelId: zIdOrCode.optional(),
    returnId: zIdOrCode.optional(),
    agentId: zIdOrCode.optional(),
    hold: z.boolean().default(false),
    note: zText(500),
  })
  .strict();
export const patchIncidentBody = z
  .object({
    status: z.enum(INCIDENT_STATUSES).optional(),
    ownerUserId: zIdOrCode.optional(),
    severity: z.enum(SEVERITIES).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export const resolveIncidentBody = z
  .object({ code: zText(60), text: zText(500), release: z.boolean().default(false) })
  .strict();
export const createTicketBody = z
  .object({
    category: z.enum(TICKET_CATEGORIES).optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
    parcelId: zIdOrCode.optional(),
    customerId: zIdOrCode.optional(),
    subject: zText(120),
    message: zText(2000),
  })
  .strict();
export const ticketMessageBody = z.object({ text: zText(4000), internal: z.boolean().default(false) }).strict();
export const escalateBody = z.object({ to: z.enum(["BRANCH_MANAGER", "SUPER_ADMIN"]), reason: zText(300) }).strict();
export const resolveTicketBody = z.object({ outcome: zText(60), text: zText(1000) }).strict();
export const revealContactBody = z.object({ customerId: zIdOrCode, reason: zText(300) }).strict();
export const ticketsQuery = paginationQuery.extend({ status: z.enum(TICKET_STATUSES).optional() });
/* ---------- customer ---------- */
export const profileBody = z.object({ name: zText(80).optional(), phone: zPhone.optional() }).strict();
export const alternateRecipient = z.object({ name: zText(60), relation: zText(40) }).strict();
export const preferencesBody = z
  .object({
    windows: z.array(zWindow).max(4).optional(),
    avoidDays: z.array(z.number().int().min(0).max(6)).max(6).optional(),
    gateInstructions: z.string().trim().max(300).optional(),
    alternateRecipients: z.array(alternateRecipient).max(3).optional(),
    combineDeliveries: z.boolean().optional(),
    emailOptIn: z.object({ reports: z.boolean() }).strict().optional(),
  })
  .strict();
export const addressBody = z
  .object({
    label: zText(30),
    line1: zText(120),
    line2: z.string().trim().max(120).optional(),
    locality: zText(80),
    city: zText(60),
    pin: zPin,
    isDefault: z.boolean().default(false),
  })
  .strict();
export const patchAddressBody = addressBody.partial();
export const dataRequestBody = z
  .object({ type: z.enum(DATA_REQUEST_TYPES), notes: z.string().trim().max(1000).default("") })
  .strict();
export const guestPreferencesBody = z
  .object({
    gateInstructions: z.string().trim().max(300).optional(),
    alternateRecipient: alternateRecipient.optional(),
    combine: z.boolean().optional(),
    consent: z.boolean().optional(),
  })
  .strict();
export const guestClaimBody = z.object({ password: zPassword.optional() }).strict();
export const publicTrackBody = z
  .object({
    code: z.string().trim().min(3).max(64),
    phoneLast4: z
      .string()
      .regex(/^\d{4}$/)
      .optional(),
    email: zEmail.optional(),
  })
  .strict()
  .refine((v) => v.phoneLast4 || v.email, "Enter the last 4 digits of the phone or the email");
export const leadBody = z
  .object({
    name: zText(80),
    email: zEmail,
    company: zText(120),
    monthlyParcels: z.enum(MONTHLY_PARCEL_BANDS).optional(),
    cities: z.array(z.string().max(40)).max(20).optional(),
    message: z.string().trim().max(2000).default(""),
    consent: z.literal(true, { errorMap: () => ({ message: "Please accept the privacy notice" }) }),
  })
  .strict();
export const contactBody = z
  .object({
    name: zText(80),
    email: zEmail,
    company: z.string().trim().max(120).default(""),
    message: zText(2000),
    consent: z.literal(true, { errorMap: () => ({ message: "Please accept the privacy notice" }) }),
  })
  .strict();
export const publicDataRequestBody = z
  .object({
    email: zEmail,
    type: z.enum(DATA_REQUEST_TYPES),
    notes: z.string().trim().max(1000).default(""),
    emailCode: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
  })
  .strict();
/* ---------- admin, finance, ai, demo ---------- */
export const analyticsQuery = z.object({
  branchId: zIdOrCode.optional(),
  partnerId: zIdOrCode.optional(),
  from: zIstDate.optional(),
  to: zIstDate.optional(),
  groupBy: z.enum(["day", "week", "month", "branch", "partner", "window", "pin"]).default("day"),
});
export const financeAdjustmentBody = z
  .object({
    branchId: zIdOrCode,
    partnerId: zIdOrCode.optional(),
    amountPaise: z.number().int(),
    date: zIstDate,
    reason: zText(300),
  })
  .strict();
export const invoiceGenerateBody = z
  .object({ partnerId: zIdOrCode.optional(), month: z.string().regex(/^\d{4}-\d{2}$/) })
  .strict();
export const patchInvoiceBody = z.object({ status: z.enum(INVOICE_STATUSES) }).strict();
export const ledgerQuery = paginationQuery.extend({
  branchId: zIdOrCode.optional(),
  partnerId: zIdOrCode.optional(),
  kind: z.enum(LEDGER_KINDS).optional(),
  from: zIstDate.optional(),
  to: zIstDate.optional(),
});
export const aiServicesBody = z.object({ capability: z.enum(AI_CAPABILITY_IDS), enabled: z.boolean() }).strict();
export const autonomyBody = z
  .object({
    companyDefault: z.enum(AUTONOMY_MODES).optional(),
    branches: z.array(z.object({ branchId: zIdOrCode, mode: z.enum(AUTONOMY_MODES) }).strict()).optional(),
  })
  .strict();
export const whatIfBody = z
  .object({
    branchId: zIdOrCode.optional(),
    date: zIstDate,
    demandChangePct: z.number().min(-80).max(300).default(0),
    agentsAbsent: z.number().int().min(0).max(50).default(0),
    extraAgents: z.number().int().min(0).max(50).default(0),
    trafficSlowdownPct: z.number().min(0).max(200).default(0),
    newCity: z
      .object({
        plannedBranchId: zIdOrCode,
        agents: z.number().int().min(1).max(100),
        expectedVolume: z.number().int().min(10).max(10000),
      })
      .strict()
      .optional(),
    runs: z.number().int().min(5).max(100).default(50),
  })
  .strict();
export const chatBody = z
  .object({
    sessionId: zIdOrCode.optional(),
    message: zText(2000),
    mode: z.enum(["COPILOT", "ADVISOR", "SUPPORT", "AGENT", "PARTNER"]).optional(),
  })
  .strict();
export const chatFeedbackBody = z
  .object({ sessionId: zIdOrCode, messageIndex: z.number().int().min(0), useful: z.boolean() })
  .strict();
export const settingsPatchBody = z
  .object({
    pricing: z.record(z.string(), z.union([z.number().int(), z.record(z.string(), z.number().int())])).optional(),
    cutoffs: z
      .object({
        planAt: zHhmm,
        holdMinutes: z.number().int().min(1).max(120),
        selectionCloseAt: zHhmm,
        receivingCutoff: zHhmm,
        checkInBy: zHhmm,
        finalDispatchAt: zHhmm,
      })
      .partial()
      .strict()
      .optional(),
    otp: z
      .object({ length: z.literal(6), maxTries: z.number().int().min(1).max(10) })
      .partial()
      .strict()
      .optional(),
    permissionToggles: z.record(z.enum(PERMISSION_TOGGLES), z.boolean()).optional(),
    defaultSlotLimits: slotLimitsBody.optional(),
    email: z
      .object({ fromName: zText(60), fromAddress: zEmail })
      .partial()
      .strict()
      .optional(),
  })
  .strict();
export const dataRequestPatchBody = z
  .object({ status: z.enum(DATA_REQUEST_STATUSES), notes: z.string().max(1000).optional() })
  .strict();
export const leadPatchBody = z.object({ status: z.enum(LEAD_STATUSES) }).strict();
export const simulatorSpeedBody = z.object({ speed: z.union([z.literal(1), z.literal(5), z.literal(20)]) }).strict();
export const partnerSimulatorPushBody = z
  .object({
    partnerCode: z.string().regex(/^[A-Z0-9]{2,6}$/),
    branchCode: z.string().regex(/^[A-Z]{3}-\d{3}$/),
    count: z.number().int().min(1).max(200),
    classMix: z
      .object({ S: z.number().min(0).max(100), M: z.number().min(0).max(100), L: z.number().min(0).max(100) })
      .strict()
      .default({ S: 62, M: 30, L: 8 }),
    codPct: z.number().min(0).max(100).default(20),
    promisedOffsetDays: z.number().int().min(1).max(10).default(2),
    includeInvalid: z.boolean().default(false),
  })
  .strict();
export const auditQuery = paginationQuery.extend({
  actorId: zIdOrCode.optional(),
  objectId: z.string().max(64).optional(),
  action: z.string().max(80).optional(),
  branchId: zIdOrCode.optional(),
  from: zIstDate.optional(),
  to: zIstDate.optional(),
});
export const branchStatusFilter = z.enum(BRANCH_STATUSES);
/** Registry used by `pnpm contracts:export` and the Python contract tests. */
export const API_SCHEMAS = {
  loginBody,
  demoLoginBody,
  manifestBody,
  shipmentInput,
  partnerReturnBody,
  scanResolveBody,
  receiveBody,
  reservationBody,
  reassignBody,
  agentCapacityBody,
  routeCostsBody,
  verifyOtpBody,
  failAttemptBody,
  syncBody,
  createIncidentBody,
  createTicketBody,
  preferencesBody,
  publicTrackBody,
  leadBody,
  whatIfBody,
  chatBody,
  partnerSimulatorPushBody,
};
