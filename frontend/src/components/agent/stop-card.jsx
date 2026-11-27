import { Ph } from "@/components/ui/icons.js";
import { money } from "@/lib/format.js";
import { Chip, WindowBadge } from "../ui/primitives.jsx";
export const t = (d) =>
  d
    ? new Date(d).toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "—";
export const navUrl = (l) => `https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lng}&travelmode=driving`;
export const addressText = (s) =>
  s.address
    ? `${s.address.line1}${s.address.line2 ? `, ${s.address.line2}` : ""}, ${s.address.locality ?? ""} ${s.address.pin}`
    : "";
export function StopSummary({ s }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="heading-6">Stop {s.seq}</span>
        <WindowBadge window={s.window} />
        <span className="caption-2 font-mono text-muted">
          ETA {t(s.etaStart)} to {t(s.etaEnd)}
        </span>
      </div>
      <p className="title-3">{s.customer?.firstName ?? "Customer"}</p>
      <p className="body-3">{addressText(s)}</p>
      {s.fromPrevKm != null ? (
        <p className="flex items-center gap-2 body-4">
          <Ph.Path size={20} />
          <span>
            {s.fromPrevKm < 0.1 ? (
              <>Same place as {s.fromPrevLabel}</>
            ) : (
              <>
                <span className="mono-data">{s.fromPrevKm} km</span> from {s.fromPrevLabel}
              </>
            )}
          </span>
        </p>
      ) : null}
      {s.customer?.gateInstructions ? (
        <p className="flex items-start gap-2 body-4">
          <Ph.DoorOpen size={20} /> {s.customer.gateInstructions}
        </p>
      ) : null}
      {s.customer?.alternateRecipients.length ? (
        <p className="caption-2 text-muted">
          Can also receive: {s.customer.alternateRecipients.map((a) => `${a.name} (${a.relation})`).join(", ")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Chip>
          {s.parcels.length} parcel{s.parcels.length === 1 ? "" : "s"}
        </Chip>
        {s.returns.length ? <Chip tone="info">{s.returns.length} pickup</Chip> : null}
        {s.parcels.some((p) => p.fragile) ? <Chip tone="warning">Fragile</Chip> : null}
        {s.codDuePaise ? (
          <Chip tone="warning">Collect {money(s.codDuePaise)}</Chip>
        ) : (
          <Chip tone="success">Prepaid</Chip>
        )}
      </div>
    </div>
  );
}
