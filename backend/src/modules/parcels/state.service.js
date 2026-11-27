import { assertReturnTransition, assertTransition, canActorTransition } from "@saarvyn/shared";
import { AuditService, DB, OutboxService } from "../../common/core.js";
import { AppError } from "../../common/errors.js";
const EVENT_FOR = {
  RECEIVED: "parcel.received",
  AWAITING_SLOT: "parcel.awaiting_slot",
  SCHEDULED: "parcel.scheduled",
  ASSIGNED: "parcel.assigned",
  OUT_FOR_DELIVERY: "parcel.out_for_delivery",
  DELIVERED: "parcel.delivered",
  ATTEMPT_FAILED: "parcel.attempt_failed",
  AT_HUB_AFTER_ATTEMPT: "parcel.at_hub",
  RTO_PENDING: "parcel.rto_initiated",
  RTO_HANDED_OVER: "parcel.rto_handed_over",
  CANCELLED: "parcel.cancelled",
  ON_HOLD: "parcel.on_hold",
  LOST: "parcel.lost",
};
export function actorFor(p) {
  if (p.kind === "SYSTEM") return "SYSTEM";
  if (p.kind === "PARTNER_KEY") return "API";
  if (p.kind === "GUEST") return "CUSTOMER";
  return p.role ?? "SYSTEM";
}
export function actorDoc(p, decisionId) {
  return {
    kind: p.kind === "SYSTEM" ? (decisionId ? "AI" : "SYSTEM") : p.kind === "PARTNER_KEY" ? "PARTNER" : "USER",
    userId: p.userId,
    role: p.role,
    decisionId,
    name: p.simulated ? "Simulator" : p.name,
    simulated: !!p.simulated,
  };
}
export class ParcelStateService {
  static {
    this.inject = [DB, AuditService, OutboxService];
  }
  constructor(db, audit, outbox) {
    this.db = db;
    this.audit = audit;
    this.outbox = outbox;
  }
  /**
   * The only way a parcel changes status (CLAUDE.md §4): checks the shared state machine, writes parcel_events,
   * audit_logs when a human acted, and an outbox event, all inside the caller's transaction.
   */
  async transition(input, session) {
    return this.db.tx(async (s) => {
      const parcel = await this.db.m.Parcel.findById(input.parcelId).session(s);
      if (!parcel) throw new AppError("NOT_FOUND", "Parcel not found.");
      const from = parcel.status;
      const expected = input.expectFrom ? [].concat(input.expectFrom) : null;
      if (expected && !expected.includes(from)) {
        throw new AppError("INVALID_TRANSITION", `Parcel ${parcel.code} is ${from.toLowerCase().replace(/_/g, " ")}.`, {
          from,
          to: input.to,
          allowed: expected,
        });
      }
      const previous = parcel.statusBeforeHold ?? undefined;
      assertTransition(from, input.to, previous);
      const actor = actorFor(input.actor);
      const allowed =
        canActorTransition(from, input.to, actor, previous) ||
        // Admins (including view as) may perform branch manager transitions.
        ((actor === "SUPER_ADMIN" || actor === "OPS_ADMIN") &&
          canActorTransition(from, input.to, "BRANCH_MANAGER", previous));
      if (!allowed) throw new AppError("FORBIDDEN", `Your role cannot move a parcel from ${from} to ${input.to}.`);
      const set = { ...(input.set ?? {}), status: input.to };
      const unset = {};
      for (const k of input.unset ?? []) unset[k] = "";
      if (input.to === "ON_HOLD") set.statusBeforeHold = from;
      if (from === "ON_HOLD") unset.statusBeforeHold = "";
      if (["DELIVERED", "RTO_HANDED_OVER", "CANCELLED", "LOST"].includes(input.to)) set.closedAt = new Date();
      const update = { $set: set };
      if (Object.keys(unset).length) update.$unset = unset;
      if (input.inc) update.$inc = input.inc;
      if (input.push) update.$push = input.push;
      const updated = await this.db.m.Parcel.findOneAndUpdate({ _id: parcel._id, status: from }, update, {
        new: true,
        session: s,
      });
      if (!updated)
        throw new AppError("CONFLICT", "The parcel changed while you were working on it. Refresh and try again.");
      const type =
        from === "ON_HOLD"
          ? "parcel.released"
          : from === "ASSIGNED" && input.to === "SCHEDULED"
            ? "parcel.unassigned"
            : from === "ASSIGNED" && input.to === "ASSIGNED"
              ? "parcel.reassigned"
              : (input.event ?? EVENT_FOR[input.to] ?? "parcel.awaiting_slot");
      await this.db.m.ParcelEvent.create(
        [
          {
            parcelId: parcel._id,
            type,
            from,
            to: input.to,
            at: new Date(),
            actor: actorDoc(input.actor, input.decisionId),
            location: input.location
              ? { type: "Point", coordinates: [input.location.lng, input.location.lat] }
              : undefined,
            data: { ...(input.data ?? {}), ...(input.reason ? { reason: input.reason } : {}) },
          },
        ],
        { session: s },
      );
      if (input.actor.kind === "USER" && !input.actor.simulated) {
        await this.audit.log(
          input.actor,
          {
            action: `parcel.${input.to.toLowerCase()}`,
            object: { kind: "parcel", id: String(parcel._id), code: parcel.code },
            branchId: parcel.branchId,
            before: { status: from },
            after: { status: input.to, ...(input.set ?? {}) },
            reason: input.reason,
          },
          s,
        );
      }
      if (!input.silent) {
        await this.outbox.emit(
          {
            type,
            aggregate: { kind: "parcel", id: String(parcel._id), code: parcel.code },
            branchId: parcel.branchId,
            partnerId: parcel.partnerId,
            actor: input.actor,
            data: {
              from,
              to: input.to,
              customerId: String(parcel.customerId),
              ...(input.data ?? {}),
              ...(input.reason ? { reason: input.reason } : {}),
            },
          },
          s,
        );
      }
      return updated;
    }, session);
  }
  /** Non status timeline notes (zone moves, OTP reissue, label printed). */
  async note(parcelId, type, actor, data, session) {
    await this.db.m.ParcelEvent.create([{ parcelId, type, at: new Date(), actor: actorDoc(actor), data }], { session });
  }
  /** Return requests use the same pattern with their own machine (04 §8). */
  async transitionReturn(input, session) {
    return this.db.tx(async (s) => {
      const r = await this.db.m.ReturnRequest.findById(input.returnId).session(s);
      if (!r) throw new AppError("NOT_FOUND", "Return not found.");
      const from = r.status;
      assertReturnTransition(from, input.to);
      const update = { $set: { ...(input.set ?? {}), status: input.to } };
      if (input.inc) update.$inc = input.inc;
      const updated = await this.db.m.ReturnRequest.findOneAndUpdate({ _id: r._id, status: from }, update, {
        new: true,
        session: s,
      });
      if (!updated)
        throw new AppError("CONFLICT", "The return changed while you were working on it. Refresh and try again.");
      await this.db.m.ParcelEvent.create(
        [
          {
            parcelId: r.originalParcelId,
            returnId: r._id,
            type: `return.${input.to.toLowerCase()}`,
            from,
            to: input.to,
            at: new Date(),
            actor: actorDoc(input.actor),
            data: { ...(input.data ?? {}), returnCode: r.code, reason: input.reason },
          },
        ],
        { session: s },
      );
      if (input.actor.kind === "USER" && !input.actor.simulated) {
        await this.audit.log(
          input.actor,
          {
            action: `return.${input.to.toLowerCase()}`,
            object: { kind: "return", id: String(r._id), code: r.code },
            branchId: r.branchId,
            before: { status: from },
            after: { status: input.to },
            reason: input.reason,
          },
          s,
        );
      }
      const evt =
        input.event ??
        {
          AWAITING_SLOT: "return.awaiting_slot",
          SCHEDULED: "return.scheduled",
          ASSIGNED: "return.assigned",
          PICKED_UP: "return.picked_up",
          PICKUP_FAILED: "return.pickup_failed",
          RECEIVED_AT_HUB: "return.received",
          HANDED_TO_PARTNER: "return.handed_over",
          CANCELLED: "return.cancelled",
        }[input.to] ??
        "return.requested";
      await this.outbox.emit(
        {
          type: evt,
          aggregate: { kind: "return", id: String(r._id), code: r.code },
          branchId: r.branchId,
          partnerId: r.partnerId,
          actor: input.actor,
          data: { from, to: input.to, customerId: String(r.customerId), ...(input.data ?? {}) },
        },
        s,
      );
      return updated;
    }, session);
  }
}
