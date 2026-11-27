import { Link } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { day, words } from "@/lib/format.js";
import { WindowPicker } from "@/components/domain/window-picker.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Card,
  DefinitionList,
  ErrorState,
  Id,
  PageSkeleton,
  Ph,
  StatusChip,
  Timeline,
} from "@/components/ui/primitives.jsx";
/** Return pickup (03 §8): choose a pickup window, see the pickup code and status. */
export default function CustomerReturn({ params }) {
  const { id } = params;
  const q = useApi(`/returns/${id}`);
  const canChoose = q.data && ["AWAITING_SLOT", "SCHEDULED", "PICKUP_FAILED"].includes(q.data.status);
  const opts = useApi(canChoose ? `/returns/${id}/slot-options` : null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data;
  return (
    <div className="flex flex-col gap-6">
      <Link href="/app" className="flex items-center gap-1 caption-1 text-muted">
        <Ph.ArrowLeft size={16} /> My parcels
      </Link>
      <div className="flex items-center gap-2">
        <h1 className="heading-5">Return pickup</h1>
        <StatusChip status={r.status} />
      </div>
      <Card>
        <DefinitionList
          items={[
            ["Return ID", <Id key="i" value={r.code} />],
            ["For parcel", r.originalParcel?.code ?? "—"],
            ["Reason", r.reason],
            ["Pickup", r.pickupDate ? `${day(r.pickupDate)} ${r.window ?? ""}` : "Not booked yet"],
          ]}
        />
      </Card>
      {["SCHEDULED", "AWAITING_SLOT"].includes(r.status) ? (
        <Card title="Pickup code">
          <p className="body-6">
            Your 6 digit pickup code is in the email we sent when the return was created. Give it to the agent when they
            collect the item. We store only a protected copy, so it cannot be shown here.
          </p>
        </Card>
      ) : null}
      {canChoose ? (
        <Card title="Choose a pickup window">
          {opts.data ? (
            <WindowPicker
              days={opts.data.days}
              current={{ date: r.pickupDate, window: r.window }}
              busy={busy}
              confirmLabel="Confirm pickup window"
              onConfirm={async (date, window) => {
                setBusy(true);
                await api(`/returns/${id}/reservation`, { body: { date, window } }).then(
                  () => (toast("Pickup booked."), q.refetch(), opts.refetch()),
                  (e) => toast(e.message, "danger"),
                );
                setBusy(false);
              }}
            />
          ) : (
            <PageSkeleton rows={2} />
          )}
        </Card>
      ) : null}
      {r.events?.length ? (
        <Card title="History">
          <Timeline items={r.events.filter((e) => e.to).map((e) => ({ at: e.at, title: words(e.to) }))} />
        </Card>
      ) : null}
    </div>
  );
}
