import { WINDOWS } from "@saarvyn/shared";
import { Link } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { money } from "@/lib/format.js";
import { MapPanel } from "@/components/ui/map-panel.jsx";
import { Dialog, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  EmptyState,
  ErrorState,
  Field,
  PageSkeleton,
  Ph,
  StatusChip,
  Textarea,
  WindowBadge,
} from "@/components/ui/primitives.jsx";
import { t } from "@/components/agent/stop-card.jsx";
/** Route (03 §5): map and ordered list with window, ETA and status. Reordering is the manager's; agents request a change. */
export default function AgentRoute() {
  const q = useApi("/agent/route");
  const toast = useToast();
  const [req, setReq] = useState(false);
  const [text, setText] = useState("");
  if (q.isLoading) return <PageSkeleton rows={5} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const routes = q.data.routes;
  if (!routes.length)
    return (
      <EmptyState
        icon={<Ph.Path size={32} />}
        title="No route yet"
        text="Your route is built at 08:45 after the warehouse hands over your parcels."
      />
    );
  const stops = routes.flatMap((r) => r.stops);
  return (
    <div className="flex flex-col gap-4">
      <MapPanel
        height={300}
        listTitle="Your stops"
        points={stops.map((s) => ({
          id: `${s.routeId}-${s.seq}`,
          lat: s.location.coordinates[1],
          lng: s.location.coordinates[0],
          label: `Stop ${s.seq}`,
          sub: s.customerFirstName,
          kind: "stop",
          color:
            s.status === "DONE" ? "var(--success)" : s.status === "FAILED" ? "var(--danger)" : WINDOWS[s.window]?.color,
        }))}
        lines={routes.filter((r) => r.geometry).map((r) => ({ id: `r-${r.id}`, coords: r.geometry.coordinates }))}
      />
      <ol className="flex flex-col gap-2">
        {stops.map((s) => (
          <li key={`${s.routeId}-${s.seq}`}>
            <Link
              href={`/agent/stop/${s.routeId}-${s.seq}`}
              className="press flex min-h-tap items-center gap-3 rounded-xl border border-border bg-surface p-3"
            >
              <span className="w-8 heading-6 font-mono">{s.seq}</span>
              <span className="flex flex-1 flex-col">
                <span className="title-4">
                  {s.customerFirstName ?? "Customer"} · {s.locality}
                </span>
                <span className="flex flex-wrap items-center gap-2 caption-2 text-muted">
                  <WindowBadge window={s.window} showLabel={false} /> ETA {t(s.etaStart)} · {s.parcelCodes.length}{" "}
                  parcel{s.parcelCodes.length === 1 ? "" : "s"}
                  {s.fromPrevKm != null
                    ? s.fromPrevKm < 0.1
                      ? ` · same place as ${s.fromPrevLabel}`
                      : ` · ${s.fromPrevKm} km from ${s.fromPrevLabel}`
                    : ""}
                  {s.kind !== "DELIVERY" ? " · pickup" : ""}
                  {s.codDuePaise ? ` · COD ${money(s.codDuePaise)}` : ""}
                </span>
              </span>
              <StatusChip status={s.status} />
            </Link>
          </li>
        ))}
      </ol>
      <Button
        size="lg"
        variant="secondary"
        className="w-full"
        icon={<Ph.ChatText size={20} />}
        onClick={() => setReq(true)}
      >
        Request route change
      </Button>
      <Dialog
        open={req}
        onOpenChange={setReq}
        title="Request a route change"
        description="Your manager sees this note and can reorder your stops."
        footer={
          <Button
            disabled={!text.trim()}
            disabledReason="Write a note"
            onClick={() =>
              api("/agent/route/change-request", { body: { reason: text } }).then(
                () => {
                  toast("Sent to your manager.");
                  setReq(false);
                  setText("");
                },
                (e) => toast(e.message, "danger"),
              )
            }
          >
            Send
          </Button>
        }
      >
        <Field label="What should change">
          {(f) => (
            <Textarea
              id={f.id}
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Stop 7 and 8 are in the same building, do them together"
            />
          )}
        </Field>
      </Dialog>
    </div>
  );
}
