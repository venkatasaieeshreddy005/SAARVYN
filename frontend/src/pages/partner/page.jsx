import { useApi } from "@/lib/auth.jsx";
import { money, pct } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { MetricChart } from "@/components/domain/charts.jsx";
import { Card, Chip, ErrorState, KpiTile, PageHeader, PageSkeleton, StatusChip } from "@/components/ui/primitives.jsx";
/** Partner overview (03 §7). */
export default function PartnerOverview() {
  const q = useApi("/dashboard/partner", { refetchInterval: 60_000 });
  useRealtime({}, ["/dashboard/partner"]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const total = Object.values(d.shipmentsToday).reduce((a, b) => a + b, 0);
  const wh = d.webhookHealth;
  const whTotal = Object.values(wh).reduce((a, b) => a + b, 0);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Overview"
        description="Your shipments with SAARVYN. Figures for 30 days unless marked."
        badge={<Chip tone="info">Simulated partner data</Chip>}
      />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-7">
        <KpiTile label="Shipments today" value={total} />
        <KpiTile label="On time" value={pct(d.onTimeRate)} />
        <KpiTile label="First attempt success" value={pct(d.firstAttemptSuccess)} />
        <KpiTile label="Failed attempts" value={d.failedAttempts} />
        <KpiTile label="Returned to you" value={d.rto} />
        <KpiTile label="Open returns" value={d.openReturns} />
        <KpiTile
          label="SLA credits this month"
          value={money(d.slaPenaltiesThisMonthPaise)}
          hint={`${d.slaPenaltyCount} missed windows`}
          basis="ACTUAL"
        />
      </div>
      <Card title="Shipments today by status">
        <div className="flex flex-wrap gap-3">
          {Object.entries(d.shipmentsToday).map(([s, n]) => (
            <span key={s} className="flex items-center gap-1">
              <StatusChip status={s} /> <span className="mono-data">{n}</span>
            </span>
          ))}
        </div>
      </Card>
      <Card title="Webhook health">
        <p className="body-6">
          {whTotal
            ? `${pct((wh.DELIVERED ?? 0) / whTotal)} delivered first time. ${wh.FAILED_RETRY ?? 0} retrying, ${wh.DEAD ?? 0} dead.`
            : "No webhooks sent yet."}
        </p>
      </Card>
      <MetricChart metric="delivered" title="Delivered per day" kind="bar" />
    </div>
  );
}
