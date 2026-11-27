import { AI_CAPABILITIES, AI_CAPABILITY_IDS } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { when, words } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { ConfirmDialog, Drawer, Tabs, useReauth, useToast } from "@/components/ui/overlays.jsx";
import { AIDecisionCard, ChartCard } from "@/components/ui/rich.jsx";
import {
  Button,
  Card,
  Chip,
  DefinitionList,
  EmptyState,
  ErrorState,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
  StatusChip,
} from "@/components/ui/primitives.jsx";
export default function AiCommandCentre() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="AI command centre"
        description="Models are trained on simulated operational data."
        badge={<Chip tone="ai">25 capabilities</Chip>}
      />
      <Tabs
        tabs={[
          { value: "decisions", label: "Decisions", content: <Decisions /> },
          { value: "models", label: "Models", content: <Models /> },
          { value: "evaluation", label: "Evaluation", content: <Evaluation /> },
          { value: "services", label: "Services", content: <Services /> },
          { value: "autonomy", label: "Autonomy", content: <Autonomy /> },
          { value: "schedule", label: "Schedule", content: <Schedule /> },
        ]}
      />
    </div>
  );
}
function Decisions() {
  const [cap, setCap] = useState("");
  const [page, setPage] = useState(1);
  const [inputs, setInputs] = useState(null);
  const q = useApi(`/ai/decisions?page=${page}${cap ? `&capability=${cap}` : ""}`);
  const snap = useApi(inputs ? `/ai/decisions/${inputs}/snapshot` : null);
  useRealtime({}, ["/ai/decisions"]);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end gap-2">
        <label className="flex flex-col gap-1 body-5">
          Capability
          <Select
            value={cap}
            onChange={(e) => {
              setCap(e.target.value);
              setPage(1);
            }}
            placeholder="All capabilities"
            options={AI_CAPABILITY_IDS.map((c) => ({ value: c, label: `${c} ${AI_CAPABILITIES[c].name}` }))}
          />
        </label>
      </div>
      {q.isLoading ? (
        <PageSkeleton rows={4} />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState title="No decisions" text="Decisions appear as planning, dispatch and risk checks run." />
      ) : (
        <div className="flex flex-col gap-2">
          {q.data.items.map((d) => (
            <AIDecisionCard key={d._id} d={d} onUndone={() => q.refetch()} showInputs={() => setInputs(d._id)} />
          ))}
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <span className="caption-4 text-muted">
              Page {page} of {Math.max(1, Math.ceil(q.data.total / q.data.pageSize))}
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={page * q.data.pageSize >= q.data.total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
      <Drawer open={!!inputs} onOpenChange={(o) => !o && setInputs(null)} title="Decision inputs" width="max-w-3xl">
        {snap.isLoading ? (
          <PageSkeleton rows={4} />
        ) : snap.error ? (
          <ErrorState error={snap.error} />
        ) : (
          <pre className="max-h-screen overflow-auto rounded-lg bg-surface-hover p-3 font-mono caption-4">
            {JSON.stringify(snap.data, null, 2)}
          </pre>
        )}
      </Drawer>
    </div>
  );
}
function Models() {
  const q = useApi("/ai/models");
  const toast = useToast();
  const { can } = useAuth();
  const { withReauth, reauthDialog } = useReauth();
  const [rollback, setRollback] = useState(null);
  const [busy, setBusy] = useState(null);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <p className="caption-2 text-muted">{q.data.label}</p>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {q.data.capabilities.map((c) => (
          <Card
            key={c.capability}
            title={`${c.capability} ${c.name}`}
            actions={
              <Chip tone={c.mode === "MODEL" ? "success" : "warning"}>
                {c.mode === "MODEL" ? "Model live" : "Fallback"}
              </Chip>
            }
          >
            {c.live ? (
              <DefinitionList
                items={[
                  [
                    "Live version",
                    <span key="v" className="mono-data">
                      {c.live.version}
                    </span>,
                  ],
                  ["Algorithm", c.live.algorithm],
                  [
                    "Metrics",
                    Object.entries(c.live.metrics)
                      .map(([k, v]) => `${k} ${typeof v === "number" ? v.toFixed(3) : v}`)
                      .join(", "),
                  ],
                  ["Trained on", when(c.live.trainedAt)],
                  ["Data window", c.live.dataWindow ? `${c.live.dataWindow.from} to ${c.live.dataWindow.to}` : "—"],
                  ["Challenger", c.challenger ? `${c.challenger.version} (${words(c.challenger.status)})` : "None"],
                ]}
              />
            ) : (
              <p className="body-6 text-muted">No trained model yet. The rule based fallback is serving.</p>
            )}
            {c.live?.comparison?.length ? (
              <details className="mt-3">
                <summary className="cursor-pointer caption-1">Candidate comparison</summary>
                <table className="mt-2 w-full">
                  <tbody>
                    {c.live.comparison.map((r, i) => (
                      <tr key={i} className="border-t border-border">
                        {Object.entries(r).map(([k, v]) => (
                          <td key={k} className="py-1 pr-2 caption-4">
                            <span className="text-muted">{k}</span>{" "}
                            <span className="font-mono">{typeof v === "number" ? v.toFixed(4) : v}</span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            ) : null}
            {can("ai.evaluation") ? (
              <div className="mt-3 flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy === c.capability}
                  icon={<Ph.ArrowsClockwise size={14} />}
                  onClick={async () => {
                    setBusy(c.capability);
                    await withReauth(() => api(`/ai/models/${c.capability}/retrain`, { method: "POST" })).then(
                      () =>
                        toast(`Retraining ${c.capability}. The new version is promoted only if it beats the live one.`),
                      (e) => toast(e.message, "danger"),
                    );
                    setBusy(null);
                    await q.refetch();
                  }}
                >
                  Retrain now
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={c.versions.length < 2}
                  disabledReason="No earlier version to roll back to"
                  onClick={() => setRollback(c)}
                >
                  Roll back
                </Button>
              </div>
            ) : null}
          </Card>
        ))}
      </div>
      <ConfirmDialog
        open={!!rollback}
        onOpenChange={(o) => !o && setRollback(null)}
        title={`Roll back ${rollback?.capability}`}
        consequence="The previous champion version goes live at once. The current version is kept as retired and can be promoted again."
        confirmLabel="Roll back"
        onConfirm={() =>
          withReauth(() => api(`/ai/models/${rollback.capability}/rollback`, { method: "POST" })).then(
            () => (toast("Rolled back."), q.refetch()),
            (e) => toast(e.message, "danger"),
          )
        }
      />
      {reauthDialog}
    </div>
  );
}
function Evaluation() {
  const [cap, setCap] = useState("AI-01");
  const q = useApi(`/ai/evaluation/${cap}`);
  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 body-5">
        Model
        <Select
          value={cap}
          onChange={(e) => setCap(e.target.value)}
          options={["AI-01", "AI-02", "AI-03", "AI-04", "AI-05", "AI-06", "AI-18"].map((c) => ({
            value: c,
            label: `${c} ${AI_CAPABILITIES[c].name}`,
          }))}
        />
      </label>
      {q.isLoading ? (
        <PageSkeleton rows={4} />
      ) : q.error || !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {q.data.recent.length ? (
            <ChartCard
              title="Predicted against actual"
              summary={`${q.data.recent.length} resolved predictions compared.`}
              data={[...q.data.recent]
                .reverse()
                .map((r, i) => ({ n: i + 1, predicted: r.predicted, actual: r.actual }))}
              x="n"
              series={[
                { key: "predicted", label: "Predicted" },
                { key: "actual", label: "Actual" },
              ]}
            />
          ) : (
            <EmptyState
              title="No live outcomes yet"
              text="Live predictions are compared once the actual outcomes are known, the next day. Holdout results from training are shown alongside."
            />
          )}
          {q.data.models.length ? (
            <ChartCard
              title="Holdout metrics by version"
              summary={`Metrics measured on the holdout set when each version was trained. ${q.data.models.length} versions.`}
              data={q.data.models.map((m) => ({ version: m.version, ...m.metrics }))}
              x="version"
              kind="bar"
              series={Object.keys(q.data.models[0].metrics).map((k) => ({ key: k, label: k }))}
            />
          ) : null}
          {q.data.byVersion.length ? (
            <Card title="Live error by version">
              <DefinitionList
                items={q.data.byVersion.map((v) => [
                  v._id,
                  `${v.n} predictions, mean absolute error ${v.mae.toFixed(3)}`,
                ])}
              />
            </Card>
          ) : null}
          {q.data.calibration.length ? (
            <ChartCard
              title="Calibration"
              summary="Predicted probability against the observed rate per bucket."
              data={q.data.calibration}
              x="bucket"
              kind="bar"
              series={[
                { key: "predicted", label: "Predicted" },
                { key: "actual", label: "Observed" },
              ]}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
function Services() {
  const q = useApi("/ai/services");
  const { can } = useAuth();
  const toast = useToast();
  const { withReauth, reauthDialog } = useReauth();
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <Chip tone={q.data.reachable ? "success" : "danger"}>
        {q.data.reachable ? "AI engine reachable" : "AI engine unreachable: every capability uses its fallback"}
      </Chip>
      <ul className="flex flex-col divide-y divide-border">
        {q.data.items.map((s) => (
          <li key={s.capability} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="title-4">
                <span className="font-mono">{s.capability}</span> {s.name}
              </span>
              <span className="caption-5 text-muted">
                {s.type.join(", ")} · {s.version ?? "rules"} · Fallback: {s.fallbackNote}
              </span>
            </div>
            <StatusChip status={s.enabled ? (s.mode === "MODEL" ? "ACTIVE" : "FALLBACK") : "PAUSED"} />
            {can("ai.serviceToggle") ? (
              <Button
                size="sm"
                variant={s.enabled ? "secondary" : "primary"}
                onClick={() =>
                  withReauth(() =>
                    api("/ai/services", { method: "PUT", body: { capability: s.capability, enabled: !s.enabled } }),
                  ).then(
                    () => (
                      toast(`${s.capability} ${s.enabled ? "turned off. The fallback now serves." : "turned on."}`),
                      q.refetch()
                    ),
                    (e) => toast(e.message, "danger"),
                  )
                }
              >
                {s.enabled ? "Turn off" : "Turn on"}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {reauthDialog}
    </div>
  );
}
function Autonomy() {
  const q = useApi("/ai/autonomy");
  const { can } = useAuth();
  const toast = useToast();
  if (q.isLoading) return <PageSkeleton rows={3} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const save = (body) =>
    api("/ai/autonomy", { method: "PUT", body }).then(
      () => (toast("Autonomy saved."), q.refetch()),
      (e) => toast(e.message, "danger"),
    );
  const opts = [
    { value: "AUTO", label: "Auto: AI applies, people can undo" },
    { value: "ASSISTED", label: "Assisted: a person approves first" },
  ];
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <label className="flex flex-col gap-1 body-5">
        Company default
        <Select
          value={q.data.companyDefault}
          disabled={!can("ai.autonomyMode.set")}
          onChange={(e) => save({ companyDefault: e.target.value })}
          options={opts}
        />
      </label>
      {q.data.branches.map((b) => (
        <label key={b.branchId} className="flex flex-col gap-1 body-5">
          {b.city} {b.code}
          <Select
            value={b.mode}
            disabled={!can("ai.autonomyMode.set")}
            onChange={(e) => save({ branches: [{ branchId: b.branchId, mode: e.target.value }] })}
            options={opts}
          />
        </label>
      ))}
    </div>
  );
}
function Schedule() {
  const q = useApi("/ai/jobs", {
    refetchInterval: 30_000,
  });
  const toast = useToast();
  const { me } = useAuth();
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card title="Schedule (IST)">
        <ul className="flex flex-col divide-y divide-border">
          {q.data.schedule.map((s) => (
            <li key={s.name} className="flex items-center justify-between gap-2 py-2">
              <span className="font-mono caption-4">{s.name}</span>
              <span className="flex items-center gap-2">
                <span className="font-mono caption-4 text-muted">{s.cron}</span>
                {me?.featureFlags.demoMode ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      api(`/demo/jobs/${s.name}/run`, { method: "POST" }).then(
                        () => (toast(`${s.name} started.`), q.refetch()),
                        (e) => toast(e.message, "danger"),
                      )
                    }
                  >
                    Run now
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Recent runs">
        <DataTable
          rows={q.data.runs.items}
          serverSearch={false}
          columns={[
            col("name", "Job", (r) => <span className="font-mono caption-4">{r.name}</span>),
            col("status", "Status", (r) => <StatusChip status={r.status} />),
            col("startedAt", "Started", (r) => when(r.startedAt)),
            col("durationMs", "Duration", (r) => (r.durationMs !== undefined ? `${r.durationMs} ms` : "—")),
          ]}
          empty={{ title: "No runs yet", text: "Jobs run on the schedule shown." }}
        />
      </Card>
    </div>
  );
}
