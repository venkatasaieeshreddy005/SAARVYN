import { useState } from "react";
import { useApi } from "@/lib/auth.jsx";
import { useBranch } from "@/lib/branch.js";
import { istToday, pct, words } from "@/lib/format.js";
import { EmployeeDetail, EmployeesView } from "@/components/domain/employees.jsx";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { Drawer, Tabs } from "@/components/ui/overlays.jsx";
import { ChartCard } from "@/components/ui/rich.jsx";
import {
  Card,
  DefinitionList,
  ErrorState,
  PageHeader,
  PageSkeleton,
  Skeleton,
  StatusChip,
} from "@/components/ui/primitives.jsx";
function PerfCell({ id, field }) {
  const q = useApi(`/dashboard/agent?agentId=${id}`);
  if (q.isLoading) return <Skeleton className="h-4 w-12" />;
  if (!q.data) return <span>—</span>;
  return <span className="mono-data">{field === "fairnessScore" ? q.data.fairnessScore : pct(q.data[field])}</span>;
}
function AgentPerformance({ id }) {
  const q = useApi(`/dashboard/agent?agentId=${id}`);
  if (q.isLoading) return <PageSkeleton rows={3} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <DefinitionList
        items={[
          ["Delivered, 7 days", String(q.data.delivered ?? 0)],
          ["On time", pct(q.data.onTimeRate)],
          ["First attempt success", pct(q.data.firstAttemptSuccess)],
          ["Utilisation", pct(q.data.utilisation)],
          ["Fairness score", `${q.data.fairnessScore} of 100`],
        ]}
      />
      <ChartCard
        title="Delivered per day"
        summary={`${q.data.series.length} days of deliveries.`}
        data={q.data.series.map((s) => ({ date: s.date.slice(5), value: s.value }))}
        x="date"
        kind="bar"
        series={[{ key: "value", label: "Delivered" }]}
      />
    </div>
  );
}
/** Agents (03 §3): status today, vehicle, stops done of total, on time, utilisation, fairness; detail with performance. */
export default function AgentsPage() {
  const b = useBranch();
  const agents = useApi(b ? "/employees?role=DELIVERY_AGENT&pageSize=100" : null);
  const routes = useApi(b ? `/routes?date=${istToday()}` : null);
  const [open, setOpen] = useState(null);
  const [manage, setManage] = useState(false);
  if (!b || agents.isLoading) return <PageSkeleton />;
  if (agents.error || !agents.data) return <ErrorState error={agents.error} onRetry={() => agents.refetch()} />;
  if (manage) return <EmployeesView scope="branch" />;
  const stopsFor = (id) => {
    const rs = (routes.data?.items ?? []).filter((r) => r.agentId === id);
    const all = rs.flatMap((r) => r.stops);
    return {
      done: all.filter((s) => s.status === "DONE").length,
      total: all.length,
      onRoute: rs.some((r) => r.status === "ACTIVE"),
    };
  };
  const statusOf = (a) => {
    if (a.status !== "ACTIVE") return a.status;
    const s = stopsFor(a._id);
    if (a.today === "ABSENT" || a.today === "LEAVE") return a.today;
    if (s.onRoute && s.done < s.total) return "ON_ROUTE";
    if (a.today === "PRESENT") return "CHECKED_IN";
    return a.today ?? "OFF";
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Agents" description="Who is on the road today and how the week is going." />
      <DataTable
        rows={agents.data.items}
        serverSearch={false}
        onRowClick={setOpen}
        toolbar={
          <button type="button" className="caption-1 underline" onClick={() => setManage(true)}>
            Create or manage agents
          </button>
        }
        columns={[
          col("code", "Code", (a) => <span className="mono-data">{a.code}</span>),
          col("name", "Name", undefined, { sort: true }),
          col("today", "Today", (a) => <StatusChip status={statusOf(a)} />),
          col("vehicle", "Vehicle", (a) => (a.vehicle ? `${words(a.vehicle.type)} ${a.vehicle.regNo}` : "—")),
          col("stops", "Stops", (a) => {
            const s = stopsFor(a._id);
            return <span className="mono-data">{s.total ? `${s.done} of ${s.total}` : "—"}</span>;
          }),
          col("onTime", "On time, 7 days", (a) => <PerfCell id={a._id} field="onTimeRate" />),
          col("util", "Utilisation", (a) => <PerfCell id={a._id} field="utilisation" />),
          col("fair", "Fairness", (a) => <PerfCell id={a._id} field="fairnessScore" />),
          col("consent", "Location consent", (a) =>
            a.consent ? "Given" : <span className="text-warning">Not given</span>,
          ),
        ]}
        empty={{ title: "No agents yet", text: "Create agents from Team to roster them." }}
      />
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open?.name ?? "Agent"} width="max-w-2xl">
        {open ? (
          <Tabs
            tabs={[
              { value: "perf", label: "Performance", content: <AgentPerformance id={open._id} /> },
              {
                value: "profile",
                label: "Profile and shifts",
                content: <EmployeeDetail code={open.code} onClose={() => setOpen(null)} />,
              },
            ]}
          />
        ) : null}
      </Drawer>
      <Card>
        <p className="caption-2 text-muted">
          Fairness compares each agent&apos;s utilisation with the branch average. 100 means exactly average.
        </p>
      </Card>
    </div>
  );
}
