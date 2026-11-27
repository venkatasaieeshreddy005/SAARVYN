import { useApi } from "@/lib/auth.jsx";
import { pct } from "@/lib/format.js";
import { ChartCard } from "../ui/rich.jsx";
import { ErrorState, Skeleton } from "../ui/primitives.jsx";
/** Daily metric series chart from /analytics/:metric (data table toggle and text summary included). */
export function MetricChart({ metric, title, params = "", kind = "line", percent, money: isMoney }) {
  const q = useApi(`/analytics/${metric}${params ? `?${params}` : ""}`);
  if (q.isLoading) return <Skeleton className="h-60 w-full" />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const data = q.data.items.map((i) => ({ date: i.date.slice(5), value: isMoney ? i.value / 100 : i.value }));
  const fmt = percent ? (v) => pct(v, 0) : isMoney ? (v) => `₹${Math.round(v).toLocaleString("en-IN")}` : undefined;
  const vals = data.map((d) => d.value);
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  const last = vals[vals.length - 1];
  const summary = vals.length
    ? `${title} over ${vals.length} days. Average ${fmt ? fmt(avg) : avg.toFixed(1)}, latest ${fmt ? fmt(last) : last?.toFixed(1)}.`
    : `No ${title.toLowerCase()} data for this period.`;
  return (
    <ChartCard
      title={title}
      summary={summary}
      data={data}
      x="date"
      kind={kind}
      series={[{ key: "value", label: title }]}
      format={fmt}
    />
  );
}
