import { endOfIstDay, istDate } from "@saarvyn/shared";
import { DB, SettingsService } from "../../common/core.js";
import { codeHash, decrypt, encrypt, randomDigits } from "../../common/crypto.js";
import { NotificationsService, guestLink } from "../notifications/notifications.service.js";
/** BR-13: 6 digits, generated when the agent arrives at the door, valid until 23:59 IST, 5 wrong tries lock it. */
export class OtpService {
  static {
    this.inject = [DB, NotificationsService, SettingsService];
  }
  /**
   * D-27: the customer sees the OTP in the dashboard and on the guest link, so it is also stored encrypted
   * (AES-256-GCM). Only customer facing endpoints and the simulator test hook decrypt it; staff APIs never return it.
   */
  static reveal(otp) {
    if (!otp?.enc || otp.lockedAt || (otp.expiresAt && otp.expiresAt.getTime() < Date.now())) return null;
    try {
      return decrypt(otp.enc);
    } catch {
      return null;
    }
  }
  constructor(db, notify, settings) {
    this.db = db;
    this.notify = notify;
    this.settings = settings;
  }
  async issue(parcelId, session, opts = {}) {
    const p = await this.db.m.Parcel.findById(parcelId).session(session ?? null);
    if (!p) return null;
    const len = (await this.settings.get()).otp.length ?? 6;
    const otp = randomDigits(len);
    const issued = (p.otp?.issuedCount ?? 0) + 1;
    await this.db.m.Parcel.updateOne(
      { _id: p._id },
      {
        $set: {
          otp: {
            hash: codeHash(otp, String(p._id)),
            enc: encrypt(otp),
            expiresAt: endOfIstDay(istDate()),
            tries: 0,
            issuedCount: issued,
          },
        },
      },
      { session },
    );
    if (opts.email !== false) {
      const c = await this.db.m.Customer.findById(p.customerId)
        .session(session ?? null)
        .lean();
      if (c && c.status !== "DELETED") {
        await this.notify.email(
          c.email,
          opts.template ?? "delivery_code",
          {
            otp,
            parcelCode: p.code,
            window: p.window,
            agentFirstName: opts.agentFirstName,
            link: guestLink(p._id, c._id, c.tokenVersion ?? 0),
          },
          { session, parcelId: p._id, isDemo: !!p.isDemo },
        );
      }
    }
    return otp;
  }
}
