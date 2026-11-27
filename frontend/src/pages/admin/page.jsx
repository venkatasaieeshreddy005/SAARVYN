import { PARCEL_STATUS_LABEL } from "@saarvyn/shared";
import { Link } from "@/lib/router.jsx";
import { useApi } from "@/lib/auth.jsx";
import { money, pct } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { OpsMap } from "@/components/domain/ops-map.jsx";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { AIDecisionCard } from "@/components/ui/rich.jsx";
import {
  Card,
  Chip,
  ErrorState,
  KpiTile,
  PageHeader,
  PageSkeleton,
  Ph,
  StatusChip,
} from "@/components/ui/primitives.jsx";
const TREND = {
  UP: <Ph.TrendUp size={16} className="text-success" aria-label="Improving" />,
  DOWN: <Ph.TrendDown size={16} className="text-danger" aria-label="Declining" />,
  FLAT: <Ph.Minus size={16} className="text-muted" aria-label="Flat" />,
};
export default function AdminOverview() {
  const q = useApi("/dashboard/company", { refetchInterval: 60_000 });
  useRealtime({}, ["/dashboard/company"]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { kpis, ranking, alerts, webhookHealth } = q.data;
  const total = Object.values(kpis.parcelsToday).reduce((a, b) => a + b, 0);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Company overview"
        description="Today across every live branch. Figures update as the day runs."
      />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-7">
        <KpiTile
          label="Parcels today"
          value={total.toLocaleString("en-IN")}
          hint={Object.entries(kpis.parcelsToday)
            .map(([s, n]) => `${PARCEL_STATUS_LABEL[s] ?? s} ${n}`)
            .join(", ")}
        />
        <KpiTile label="On time rate" value={pct(kpis.onTimeRate)} />
        <KpiTile label="First attempt success" value={pct(kpis.firstAttemptSuccess)} />
        <KpiTile label="Active agents" value={kpis.activeAgents} />
        <KpiTile
          label="Open incidents"
          value={kpis.openIncidents}
          deltaTone={kpis.openIncidents ? "warning" : "success"}
        />
        <KpiTile label="Revenue today" value={money(kpis.revenueTodayPaise)} basis="ACTUAL" />
        <KpiTile label="Margin this month" value={money(kpis.marginMtdPaise)} basis={kpis.basis} />
      </div>
      <div className="flex flex-wrap gap-2">
        {Object.entries(kpis.parcelsToday).map(([s, n]) => (
          <span key={s} className="flex items-center gap-1">
            <StatusChip status={s} /> <span className="mono-data">{n}</span>
          </span>
        ))}
      </div>
      <Card
        title="India live operations"
        actions={
          <Link href="/admin/map" className="caption-1 underline">
            Open full map
          </Link>
        }
      >
        <OpsMap height={420} layersControl={false} />
      </Card>
      <Card title="Branch ranking" actions={<Chip tone="ai">AI-16 health score</Chip>}>
        <DataTable
          rows={ranking}
          rowKey={(r) => r.branchId}
          serverSearch={false}
          columns={[
            col("rank", "Rank", (r) => <span className="mono-data">{r.rank}</span>),
            col("city", "Branch", (r) => `${r.city} ${r.code}`),
            col("score", "Health", (r) => <span className="mono-data">{r.score.toFixed(1)}</span>, {
              sort: true,
            }),
            col("onTime", "On time", (r) => pct(r.kpis.onTimeRate)),
            col("failed", "Failed rate", (r) => pct(r.kpis.failedAttemptRate)),
            col("cpd", "Cost per delivery", (r) => money(r.kpis.costPerDeliveryPaise)),
            col("util", "Utilisation", (r) => pct(r.parts?.utilisation ?? r.kpis.utilisation)),
            col("trend", "Trend", (r) => TREND[r.trend]),
            col("drivers", "Drivers", (r) => <span className="caption-5 text-muted">{r.drivers.join("; ")}</span>),
          ]}
          empty={{ title: "No live branches", text: "Launch a branch to see it ranked here." }}
        />
      </Card>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card
          title="AI alerts"
          actions={
            <Link href="/admin/ai" className="caption-1 underline">
              AI command centre
            </Link>
          }
        >
          <div className="flex flex-col gap-2">
            {alerts.length ? (
              alerts.slice(0, 6).map((d) => <AIDecisionCard key={d._id ?? d.code} d={d} onUndone={() => q.refetch()} />)
            ) : (
              <p className="body-6 text-muted">No alerts today.</p>
            )}
          </div>
        </Card>
        <Card title="Partner webhook health">
          <ul className="flex flex-col divide-y divide-border">
            {webhookHealth.map((w) => (
              <li key={w.partner} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex items-center gap-2">
                  <span className="title-4">{w.name}</span>
                  <Chip tone="info">Simulated partner data</Chip>
                </span>
                <span className="flex items-center gap-3 mono-data">
                  <span>{pct(w.successRate)}</span>
                  <span className="text-muted">{w.delivered} ok</span>
                  {w.failed ? <span className="text-warning">{w.failed} retrying</span> : null}
                  {w.dead ? <span className="text-danger">{w.dead} dead</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
