import { Link } from "@/lib/router.jsx";
import { day, money } from "@/lib/format.js";
import { Chip, Id, Ph, StatusChip, WindowBadge } from "../ui/primitives.jsx";
/** Customer parcel card (03 §8): partner name, status, window, OTP large when out for delivery, agent and ETA. */
export function CustomerParcelCard({ p }) {
  const ofd = p.status === "OUT_FOR_DELIVERY";
  return (
    <Link href={`/app/parcels/${p.code}`} className="card press flex flex-col gap-3 p-4 hover:bg-surface-hover">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="title-4">{p.partnerName ?? "Your parcel"}</span>
        <StatusChip status={p.status} />
      </div>
      <Id value={p.code} className="caption-4" />
      {p.deliveryDate ? (
        <p className="flex flex-wrap items-center gap-2 body-5">
          {day(p.deliveryDate)} <WindowBadge window={p.window} />
        </p>
      ) : p.status === "AWAITING_SLOT" ? (
        <p className="flex items-center gap-2 body-5 text-accent">
          <Ph.CalendarPlus size={16} /> Choose a delivery window
        </p>
      ) : null}
      {ofd && p.otp ? (
        <div className="rounded-xl border border-accent p-3">
          <p className="caption-3 text-muted">Delivery code. Share only when you have the parcel.</p>
          <p className="heading-3 font-mono tracking-widest" aria-label={`Delivery code ${p.otp.split("").join(" ")}`}>
            {p.otp}
          </p>
          <p className="caption-2">
            {p.agent ? `${p.agent.firstName} is delivering.` : ""}{" "}
            {p.eta?.stopsAway !== undefined && p.eta.stopsAway <= 3
              ? p.eta.eta
                ? `Expected around ${new Date(p.eta.eta).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}.`
                : `${p.eta.stopsAway} stops before yours.`
              : ""}
          </p>
        </div>
      ) : null}
      {p.codAmountPaise && p.status !== "DELIVERED" ? <Chip>Pay {money(p.codAmountPaise)} on delivery</Chip> : null}
      {p.status === "DELIVERED" && p.deliveredAt ? (
        <p className="caption-2 text-muted">
          Delivered{" "}
          {new Date(p.deliveredAt).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
            day: "numeric",
            month: "short",
            hour: "numeric",
            minute: "2-digit",
          })}
        </p>
      ) : null}
    </Link>
  );
}
