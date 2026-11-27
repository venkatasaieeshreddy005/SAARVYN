import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { money } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { useToast } from "@/components/ui/overlays.jsx";
import { ScanBox, feedback } from "@/components/ui/scan-box.jsx";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Id,
  PageHeader,
  PageSkeleton,
  Ph,
  Progress,
  WindowBadge,
  cx,
} from "@/components/ui/primitives.jsx";
/** Dispatch handover (03 §4): pick agent, scan parcels in loading order (last stop first); the agent accepts in their app. */
export default function DispatchHandover() {
  const agents = useApi("/handover", { refetchInterval: 30_000 });
  const [sel, setSel] = useState(null);
  const list = useApi(sel ? `/handover/${sel}` : null);
  const toast = useToast();
  const [recent, setRecent] = useState([]);
  useRealtime({ "handover.progress": () => void list.refetch() }, ["/handover"]);
  if (agents.isLoading) return <PageSkeleton />;
  if (agents.error || !agents.data) return <ErrorState error={agents.error} onRetry={() => agents.refetch()} />;
  const onScan = async (s) => {
    try {
      const r = await api(`/handover/${sel}/scan`, { body: { code: s.code, manual: s.manual } });
      feedback(true);
      setRecent((x) => [{ code: r.parcel ?? s.code, ok: true, text: "Scanned" }, ...x].slice(0, 10));
      await list.refetch();
    } catch (e) {
      feedback(false);
      setRecent((x) => [{ code: s.code, ok: false, text: e.message }, ...x].slice(0, 10));
    }
  };
  const d = list.data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Dispatch handover"
        description="Load the last stop first. Every parcel is scanned here and accepted by the agent in their app."
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {agents.data.agents.map((a) => (
          <button
            key={a.id}
            type="button"
            onClick={() => {
              setSel(a.id);
              setRecent([]);
            }}
            aria-pressed={sel === a.id}
            className={cx(
              "press flex min-h-tap flex-col gap-1 rounded-xl border p-4 text-left",
              sel === a.id ? "border-accent bg-surface-hover" : "border-border bg-surface",
            )}
          >
            <span className="title-3">{a.name}</span>
            <span className="caption-4 font-mono text-muted">{a.code}</span>
            <span className="body-6">
              {a.assigned} assigned · {a.out} out{a.scannedPending ? ` · ${a.scannedPending} waiting for agent` : ""}
            </span>
          </button>
        ))}
      </div>
      {!sel ? (
        <EmptyState icon={<Ph.HandArrowUp size={32} />} title="Pick an agent" text="Choose who is loading now." />
      ) : list.isLoading ? (
        <PageSkeleton rows={4} />
      ) : list.error || !d ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="heading-3 font-mono" aria-live="polite">
                {d.scanned} of {d.total}
              </p>
              <div className="min-w-60 flex-1">
                <Progress
                  value={d.scanned}
                  max={d.total || 1}
                  label={`${d.scanned} of ${d.total} scanned`}
                  tone={d.scanned === d.total && d.total ? "success" : "accent"}
                />
              </div>
              {d.total && d.scanned === d.total ? (
                <Button
                  size="lg"
                  icon={<Ph.CheckCircle size={20} />}
                  onClick={() =>
                    api(`/handover/${sel}/complete`, { method: "POST" }).then(
                      (r) => toast(r.message),
                      (e) => toast(e.message, "danger"),
                    )
                  }
                >
                  Ask agent to accept {d.total}
                </Button>
              ) : null}
            </div>
            <div className="mt-4">
              <ScanBox onScan={onScan} recent={recent} label={`Scan parcels for ${d.agent.name}`} />
            </div>
          </Card>
          <Card title="Loading order">
            <ol className="flex flex-col divide-y divide-border">
              {d.items.map((p, i) => (
                <li key={p._id} className={cx("flex flex-wrap items-center gap-3 py-2", p.scanned && "opacity-60")}>
                  <span className="w-8 mono-data">{i + 1}</span>
                  {p.scanned ? (
                    <Ph.CheckCircle size={20} className="text-success" aria-label="Scanned" />
                  ) : (
                    <Ph.Circle size={20} className="text-muted" aria-label="Not scanned" />
                  )}
                  <Id value={p.code} />
                  <span className="mono-data">{p.zone ?? "—"}</span>
                  <WindowBadge window={p.window} showLabel={false} />
                  <Chip>Class {p.class}</Chip>
                  {p.fragile ? <Chip tone="warning">Fragile</Chip> : null}
                  {p.codAmountPaise ? <Chip>COD {money(p.codAmountPaise)}</Chip> : null}
                  <span className="caption-5 text-muted">Stop {p.stopSeq ?? "—"}</span>
                  {p.out ? <Chip tone="success">With agent</Chip> : null}
                </li>
              ))}
            </ol>
          </Card>
        </>
      )}
    </div>
  );
}
