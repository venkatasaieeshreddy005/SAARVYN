import { useState } from "react";
import { useApi } from "@/lib/auth.jsx";
import { useBranch } from "@/lib/branch.js";
import { addDays, day, istToday } from "@/lib/format.js";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { MapPanel } from "@/components/ui/map-panel.jsx";
import { AIDecisionCard } from "@/components/ui/rich.jsx";
import { Card, Chip, ErrorState, Field, Input, PageHeader, PageSkeleton } from "@/components/ui/primitives.jsx";
/** Demand heatmap (03 §3): tomorrow's AI-01 forecast by PIN code on the map with numbers. */
export default function HeatmapPage() {
  const b = useBranch();
  const [date, setDate] = useState(addDays(istToday(), 1));
  const q = useApi(b ? `/ai/heatmap?date=${date}` : null);
  if (!b || q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const max = Math.max(1, ...q.data.pins.map((p) => p.p50));
  const color = (v) =>
    v / max > 0.75
      ? "var(--danger)"
      : v / max > 0.5
        ? "var(--warning)"
        : v / max > 0.25
          ? "var(--accent)"
          : "var(--success)";
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Demand heatmap"
        description={`Forecast parcels per PIN code for ${day(q.data.date)}: ${Math.round(q.data.total.p50)} expected, between ${Math.round(q.data.total.p10)} and ${Math.round(q.data.total.p90)}.`}
        badge={<Chip tone="ai">AI-01</Chip>}
        actions={
          <Field label="Date">
            {(f) => (
              <Input id={f.id} type="date" value={date} min={istToday()} onChange={(e) => setDate(e.target.value)} />
            )}
          </Field>
        }
      />
      <AIDecisionCard
        d={{
          code: "Forecast",
          capability: "AI-01",
          title: "Demand forecast",
          explanation: q.data.explanation,
          modelVersions: q.data.modelVersions,
          fallbackUsed: q.data.fallbackUsed,
        }}
        canUndo={false}
      />
      <MapPanel
        height={460}
        listTitle="Forecast by PIN code"
        points={q.data.pins.map((p) => ({
          id: p.pin,
          lat: p.lat,
          lng: p.lng,
          label: `${p.pin} ${p.locality ?? ""}`,
          sub: `${p.p50.toFixed(1)} parcels`,
          kind: "heat",
          color: color(p.p50),
          size: 16 + Math.round((p.p50 / max) * 28),
        }))}
      />
      <Card title="Numbers">
        <DataTable
          rows={[...q.data.pins].sort((a, c) => c.p50 - a.p50)}
          rowKey={(p) => p.pin}
          serverSearch={false}
          exportName={`forecast-${q.data.date}`}
          columns={[
            col("pin", "PIN", (p) => <span className="mono-data">{p.pin}</span>),
            col("locality", "Locality"),
            col("p50", "Expected", (p) => <span className="mono-data">{p.p50.toFixed(1)}</span>),
            col("p10", "Low (p10)", (p) => <span className="mono-data">{p.p10.toFixed(1)}</span>),
            col("p90", "High (p90)", (p) => <span className="mono-data">{p.p90.toFixed(1)}</span>),
          ]}
        />
      </Card>
    </div>
  );
}
