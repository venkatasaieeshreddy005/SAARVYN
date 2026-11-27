import { useApi } from "@/lib/auth.jsx";
import { when } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { Card, Chip, ErrorState, KpiTile, PageSkeleton, Progress, StatusChip } from "../ui/primitives.jsx";
/** Warehouse overview (03 §3 /branch/warehouse): inventory by status and rack zone, dwell, capacity gauge, inbound manifests. */
export function WarehouseOverview() {
  const t = useApi("/warehouse/today", { refetchInterval: 60_000 });
  const inv = useApi("/warehouse/inventory?pageSize=25");
  useRealtime({}, ["/warehouse"]);
  if (t.isLoading || inv.isLoading) return <PageSkeleton />;
  if (t.error || !t.data) return <ErrorState error={t.error} onRetry={() => t.refetch()} />;
  if (inv.error || !inv.data) return <ErrorState error={inv.error} onRetry={() => inv.refetch()} />;
  const d = t.data;
  const i = inv.data;
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <KpiTile label="Received today" value={d.received} />
        <KpiTile label="Pending scans" value={d.pendingScans} />
        <KpiTile label="Damaged" value={d.damaged} deltaTone={d.damaged ? "warning" : undefined} />
        <KpiTile label="Ready for dispatch" value={d.readyForDispatch} />
        <KpiTile label="Returns waiting" value={d.returnsWaiting} />
        <KpiTile label="Partner handovers due" value={d.partnerHandoversDue} />
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card title="Capacity">
          <Progress
            value={i.usedUnits}
            max={i.capacityUnits}
            label={`${i.usedUnits} of ${i.capacityUnits} units used`}
            tone={i.usedUnits / i.capacityUnits > 0.85 ? "danger" : "accent"}
          />
          <p className="mt-3 body-6">
            {i.total} parcels in the building. Average dwell{" "}
            {i.dwellHours !== null && i.dwellHours >= 0 ? `${i.dwellHours.toFixed(1)} hours` : "under an hour"}.
          </p>
          {i.forecast?.peakUnits ? (
            <p className="mt-2 caption-2">
              <Chip tone="ai">AI-11</Chip> Peak tomorrow {i.forecast.peakUnits} units
              {i.forecast.warning ? ", above 85% of capacity" : ""}.
            </p>
          ) : null}
        </Card>
        <Card title="By status">
          <ul className="flex flex-col gap-2">
            {i.byStatus.map((s) => (
              <li key={s._id} className="flex items-center justify-between">
                <StatusChip status={s._id} /> <span className="mono-data">{s.n}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="By rack zone">
          <ul className="grid grid-cols-2 gap-2">
            {i.zones.map((z) => {
              const used = i.byZone.find((b) => b._id === z.code)?.units ?? 0;
              return (
                <li key={z.code} className="flex flex-col gap-1">
                  <span className="caption-4 font-mono">{z.code}</span>
                  <Progress value={used} max={z.capacityUnits} label={`${used}/${z.capacityUnits}`} />
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
      <Card title="Inbound manifests today">
        <ul className="flex flex-col divide-y divide-border">
          {d.expectedInbound.map((m) => (
            <li key={m._id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="mono-data">{m.code}</span>
              <span className="body-6">{m.partner?.name}</span>
              <StatusChip status={m.status} />
              <span className="caption-4 font-mono text-muted">
                {m.receivedCount} of {m.expectedCount} received{m.missingCount ? ` · ${m.missingCount} missing` : ""}
                {m.unexpectedCount ? ` · ${m.unexpectedCount} unexpected` : ""}
              </span>
              <span className="caption-5 text-muted">{when(m.submittedAt)}</span>
            </li>
          ))}
          {!d.expectedInbound.length ? <li className="py-2 body-6 text-muted">No manifests expected today.</li> : null}
        </ul>
      </Card>
    </div>
  );
}
