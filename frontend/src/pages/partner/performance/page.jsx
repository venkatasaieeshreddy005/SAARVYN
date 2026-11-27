import { useApi } from "@/lib/auth.jsx";
import { money, pct } from "@/lib/format.js";
import { MetricChart } from "@/components/domain/charts.jsx";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { ChartCard } from "@/components/ui/rich.jsx";
import { Card, ErrorState, PageHeader, PageSkeleton } from "@/components/ui/primitives.jsx";
/** Partner performance (03 §7): HYD against BLR, by window, by PIN, trend, SLA analytics. */
export default function PartnerPerformance() {
  const cities = useApi("/analytics/summary?groupBy=branch");
  const win = useApi("/analytics/by-window");
  const pins = useApi("/analytics/summary?groupBy=pin");
  if (cities.isLoading) return <PageSkeleton />;
  if (cities.error || !cities.data) return <ErrorState error={cities.error} onRetry={() => cities.refetch()} />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Performance" description="Last 30 days of your shipments. Simulated data." />
      <Card title="City comparison">
        <DataTable
          rows={cities.data.items}
          rowKey={(c) => c.branch}
          serverSearch={false}
          exportName="city-comparison"
          columns={[
            col("city", "City"),
            col("delivered", "Delivered"),
            col("onTimeRate", "On time", (c) => pct(c.onTimeRate)),
            col("firstAttemptSuccess", "First attempt", (c) => pct(c.firstAttemptSuccess)),
            col("failedAttemptRate", "Failed rate", (c) => pct(c.failedAttemptRate)),
            col("rtoRate", "Returned to you", (c) => pct(c.rtoRate)),
            col("penaltiesPaise", "SLA credits", (c) => money(Math.abs(c.penaltiesPaise))),
          ]}
        />
      </Card>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {win.data ? (
          <ChartCard
            title="On time by window"
            summary={win.data.items.map((w) => `${w.window} ${pct(w.onTimeRate)}`).join(", ")}
            data={win.data.items.map((w) => ({ window: w.window, onTime: w.onTimeRate ?? 0, delivered: w.delivered }))}
            x="window"
            kind="bar"
            series={[{ key: "onTime", label: "On time rate" }]}
            format={(v) => pct(v, 0)}
          />
        ) : null}
        <MetricChart metric="onTimeRate" title="On time trend" percent />
      </div>
      {pins.data ? (
        <Card title="By PIN code">
          <DataTable
            rows={pins.data.items}
            rowKey={(p) => p.pin}
            serverSearch={false}
            columns={[
              col("pin", "PIN", (p) => <span className="mono-data">{p.pin}</span>),
              col("locality", "Locality"),
              col("delivered", "Delivered", undefined, { sort: true }),
              col("onTimeRate", "On time", (p) => pct(p.onTimeRate)),
            ]}
          />
        </Card>
      ) : null}
    </div>
  );
}
