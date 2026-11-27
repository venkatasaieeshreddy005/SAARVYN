import { WINDOWS } from "@saarvyn/shared";
import { Link } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { useBranch } from "@/lib/branch.js";
import { money } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { LiveRouteMap } from "@/components/domain/live-ops.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import { AIDecisionCard } from "@/components/ui/rich.jsx";
import {
  Button,
  Card,
  Chip,
  ErrorState,
  Id,
  KpiTile,
  PageHeader,
  PageSkeleton,
  Ph,
  StatusChip,
  WindowBadge,
} from "@/components/ui/primitives.jsx";
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;
const ACTION_TEXT = {
  AUTO_SWAP: "Swap to a nearer agent",
  CALL_CUSTOMER: "Call the customer",
  RESEQUENCE: "Move earlier in the route",
  RESCHEDULE: "Offer a new window",
  ESCALATE: "Escalate",
  NONE: "Watch",
};
export default function BranchToday() {
  const [allDecisions, setAllDecisions] = useState(false);
  const b = useBranch();
  const q = useApi(b ? `/dashboard/branch/${b.id}` : null, { refetchInterval: 60_000 });
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  useRealtime({}, ["/dashboard/branch"]);
  if (!b || q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { kpis, windows, exceptions, decisions, incidents } = q.data;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`Today in ${b.city}`}
        description="Live view of parcels, agents and risks. Updates as the day runs."
        badge={<Chip tone="ai">AI {q.data.branch.autonomyMode === "AUTO" ? "auto" : "assisted"}</Chip>}
      />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-9">
        <KpiTile label="Received today" value={kpis.receivedToday} />
        <KpiTile label="Awaiting slot" value={kpis.awaitingSlot} />
        <KpiTile label="Scheduled tomorrow" value={kpis.scheduledTomorrow} />
        <KpiTile label="Out for delivery" value={kpis.outForDelivery} />
        <KpiTile label="Delivered" value={kpis.delivered} />
        <KpiTile label="Failed" value={kpis.failed} deltaTone={kpis.failed ? "warning" : undefined} />
        <KpiTile label="Returns pending" value={kpis.returnsPending} />
        <KpiTile
          label="Agents present"
          value={`${kpis.agentsPresent} of ${kpis.agentsRostered}`}
          hint={kpis.agentsAbsent ? `${kpis.agentsAbsent} absent` : undefined}
        />
        <KpiTile label="SLA risks" value={kpis.slaRisks} deltaTone={kpis.slaRisks ? "danger" : "success"} />
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card title="Live map" className="xl:col-span-2">
          <LiveRouteMap height={420} />
        </Card>
        <Card title="Window progress">
          <div className="flex flex-col gap-4">
            {windows.map((w) => {
              const total = w.delivered + w.remaining + w.failed;
              const pctOf = (n) => (total ? (n / total) * 100 : 0);
              return (
                <div key={w.window} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <WindowBadge window={w.window} />
                    <span className="caption-4 font-mono text-muted">
                      {w.delivered} done · {w.remaining} left{w.atRisk ? ` · ${w.atRisk} at risk` : ""}
                    </span>
                  </div>
                  <div
                    className="flex h-2 overflow-hidden rounded-full bg-surface-hover"
                    role="img"
                    aria-label={`${WINDOWS[w.window].label}: ${w.delivered} delivered, ${w.remaining} remaining, ${w.failed} failed, ${w.atRisk} at risk`}
                  >
                    <span className="bar bg-success" style={{ width: `${pctOf(w.delivered)}%` }} />
                    <span className="bar bg-danger" style={{ width: `${pctOf(w.failed)}%` }} />
                    <span className="bar bg-warning" style={{ width: `${pctOf(Math.min(w.atRisk, w.remaining))}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
      <Card title="Exception command centre" actions={<Chip tone="ai">AI-19 SLA risk</Chip>}>
        {exceptions.length ? (
          <ul className="flex flex-col divide-y divide-border">
            {exceptions.slice(0, 10).map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-3 py-3">
                <Id value={x.parcelCode ?? x.parcelIds[0]} />
                <WindowBadge window={x.window} showLabel={false} />
                <span className="caption-4 font-mono text-muted">
                  ETA {hhmm(x.etaMin)} · window ends {hhmm(x.windowEnd)} ·{" "}
                  {x.slackMin < 0
                    ? `${Math.abs(Math.round(x.slackMin))} min late`
                    : `${Math.round(x.slackMin)} min spare`}
                </span>
                <Chip tone={x.riskProb > 0.7 ? "danger" : "warning"}>{Math.round(x.riskProb * 100)}% risk</Chip>
                {x.codAmount ? <Chip>COD {money(x.codAmount)}</Chip> : null}
                <span className="flex-1 caption-2">{x.recommendation?.text ?? ACTION_TEXT[x.action] ?? x.action}</span>
                {x.action === "AUTO_SWAP" && x.recommendation?.toAgentId ? (
                  <Button
                    size="sm"
                    loading={busy === x.id}
                    onClick={async () => {
                      setBusy(x.id);
                      await api("/assignments/reassign", {
                        body: {
                          parcelIds: x.parcelIds,
                          toAgentId: x.recommendation.toAgentId,
                          reason: { code: "WORKLOAD", text: "SLA risk swap from the exception list" },
                        },
                      }).then(
                        () => (toast("Parcel moved."), q.refetch()),
                        (e) => toast(e.message, "danger"),
                      );
                      setBusy(null);
                    }}
                  >
                    Apply swap
                  </Button>
                ) : (
                  <span className="flex gap-3">
                    <Link href={`/branch/parcels/${x.parcelCode ?? x.parcelIds[0]}`} className="caption-1 underline">
                      Open parcel
                    </Link>
                    {x.recommendation?.action === "REASSIGN" ? (
                      <Link href="/branch/dispatch" className="caption-1 underline">
                        Reassign on the board
                      </Link>
                    ) : null}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="body-6 text-muted">No parcels at risk right now.</p>
        )}
      </Card>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title="AI decisions today">
          <div className="flex flex-col gap-2">
            {decisions.length ? (
              (allDecisions ? decisions : decisions.slice(0, 6)).map((d) => (
                <AIDecisionCard key={d._id ?? d.code} d={d} onUndone={() => q.refetch()} />
              ))
            ) : (
              <p className="body-6 text-muted">No decisions yet today.</p>
            )}
            {decisions.length > 6 ? (
              <Button size="sm" variant="ghost" onClick={() => setAllDecisions((x) => !x)}>
                {allDecisions ? "Show fewer" : `Show all ${decisions.length}`}
              </Button>
            ) : null}
          </div>
        </Card>
        <Card
          title="Incidents"
          actions={
            <Link href="/branch/incidents" className="caption-1 underline">
              All incidents
            </Link>
          }
        >
          <ul className="flex flex-col divide-y divide-border">
            {incidents.map((i) => (
              <li key={i._id} className="flex flex-wrap items-center gap-2 py-2">
                <Id value={i.code} /> <span className="body-6">{i.type.replace(/_/g, " ").toLowerCase()}</span>{" "}
                <StatusChip status={i.severity} /> <StatusChip status={i.status} />
              </li>
            ))}
            {!incidents.length ? <li className="py-2 body-6 text-muted">No open incidents.</li> : null}
          </ul>
        </Card>
      </div>
      <p className="flex items-center gap-1 caption-5 text-muted">
        <Ph.Info size={12} /> Map, risks and forecasts use simulated data.
      </p>
    </div>
  );
}
