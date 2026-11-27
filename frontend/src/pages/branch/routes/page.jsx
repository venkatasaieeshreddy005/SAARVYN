import { WINDOWS } from "@saarvyn/shared";
import { useEffect, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { useBranch } from "@/lib/branch.js";
import { istToday, money, words } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { MapPanel } from "@/components/ui/map-panel.jsx";
import { RouteCanvas, RouteLegend, routeColor } from "@/components/domain/route-canvas.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  StatusChip,
  cx,
} from "@/components/ui/primitives.jsx";
const t = (d) =>
  d
    ? new Date(d).toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "—";
/** Routes (03 §3): per agent route on the map with stop order and ETAs, reorder, recompute, history. */
export default function RoutesPage() {
  const b = useBranch();
  const { can } = useAuth();
  const toast = useToast();
  const [date, setDate] = useState(istToday());
  const q = useApi(b ? `/routes?date=${date}` : null);
  const zq = useApi(b ? `/branches/${b.id}/zones` : null);
  const [view, setView] = useState("clear");
  // Routes are all drawn at full strength until the manager picks one to follow.
  const [picked, setPicked] = useState(false);
  const [sel, setSel] = useState(null);
  const [order, setOrder] = useState(null);
  const [busy, setBusy] = useState(null);
  useRealtime({}, ["/routes"]);
  useEffect(() => {
    if (!sel && q.data?.items.length) setSel(q.data.items[0]._id);
  }, [q.data, sel]);
  useEffect(() => setOrder(null), [sel]);
  if (!b || q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data.items.find((x) => x._id === sel);
  const stops = r ? (order ? order.map((s) => r.stops.find((x) => x.seq === s)) : r.stops) : [];
  const editable = can("route.edit");
  const colorOf = (id) => routeColor(q.data.items.findIndex((x) => x._id === id));
  const allRoutes = q.data.items.map((x, i) => ({
    id: x._id,
    name: x.agent?.name ?? "Agent",
    sub: `${x.stops.filter((s) => s.status === "DONE").length}/${x.stops.length}`,
    color: routeColor(i),
    coords: x.geometry?.coordinates ?? [],
    stops: x.stops.map((s) => ({
      seq: s.seq,
      status: s.status,
      lat: s.location.coordinates[1],
      lng: s.location.coordinates[0],
      label: `${WINDOWS[s.window]?.label ?? ""} · ETA ${t(s.etaStart)}`,
    })),
  }));
  const g0 = q.data.items[0]?.geometry?.coordinates?.[0];
  const depot = g0 ? { lng: g0[0], lat: g0[1] } : null;
  const moveStop = (i, d) => {
    const seqs = stops.map((s) => s.seq);
    const j = i + d;
    if (j < 0 || j >= seqs.length || stops[j].status === "DONE" || stops[i].status === "DONE") return;
    [seqs[i], seqs[j]] = [seqs[j], seqs[i]];
    setOrder(seqs);
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Routes"
        description="Every agent's route in its own colour. Each agent stays inside their zones, so routes do not cross. Select an agent to follow one route."
        actions={
          <Field label="Date">
            {(f) => (
              <Input
                id={f.id}
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setSel(null);
                }}
              />
            )}
          </Field>
        }
      />
      {!q.data.items.length ? (
        <EmptyState
          icon={<Ph.Path size={32} />}
          title="No routes for this date"
          text="Routes are built at final dispatch, 08:45 on the delivery day."
        />
      ) : (
        <>
          <Card
            title="All routes today"
            actions={
              <div className="flex rounded-full border border-border p-0.5" role="tablist" aria-label="Map view">
                {[
                  ["clear", "Clear view"],
                  ["street", "Street map"],
                ].map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={view === k}
                    onClick={() => setView(k)}
                    className={cx(
                      "press rounded-full px-3 py-1 caption-4",
                      view === k ? "bg-accent text-accent-contrast" : "text-muted",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            }
          >
            <div className="mb-3">
              <RouteLegend
                routes={allRoutes}
                selected={picked ? sel : null}
                onSelect={(id) => {
                  if (id) setSel(id);
                  setPicked(!!id);
                }}
              />
            </div>
            {view === "clear" ? (
              <RouteCanvas
                routes={allRoutes}
                zones={zq.data?.zones ?? []}
                depot={depot}
                selected={picked ? sel : null}
                onSelect={(id) => {
                  setSel(id);
                  setPicked(true);
                }}
                height={560}
              />
            ) : (
              <MapPanel
                height={560}
                points={allRoutes.flatMap((x) =>
                  x.stops.map((s) => ({
                    id: `${x.id}-${s.seq}`,
                    lat: s.lat,
                    lng: s.lng,
                    label: `${x.name} · stop ${s.seq}`,
                    sub: s.label,
                    kind: "stop",
                    color: s.status === "DONE" ? "var(--surface)" : x.color,
                  })),
                )}
                lines={allRoutes.map((x) => ({
                  id: `route-${x.id}`,
                  coords: x.coords,
                  color: x.color,
                  width: picked && x.id === sel ? 5 : 3,
                  opacity: !picked || x.id === sel ? 0.9 : 0.25,
                }))}
                listTitle="Stops of all routes"
              />
            )}
          </Card>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <Card title="Agents" padded={false}>
              <ul className="flex flex-col">
                {q.data.items.map((x) => {
                  const done = x.stops.filter((s) => s.status === "DONE").length;
                  return (
                    <li key={x._id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSel(x._id);
                          setPicked(true);
                        }}
                        aria-current={x._id === sel}
                        className={cx(
                          "flex w-full items-center justify-between gap-2 border-t border-border px-4 py-3 text-left",
                          x._id === sel ? "bg-surface-hover" : "hover:bg-surface-hover",
                        )}
                      >
                        <span className="flex flex-col">
                          <span className="flex items-center gap-2 title-4">
                            <span className="h-3 w-3 rounded-full" style={{ background: colorOf(x._id) }} />
                            {x.agent?.name ?? "Agent"} {x.run > 1 ? <Chip>Run {x.run}</Chip> : null}
                          </span>
                          <span className="caption-5 text-muted">
                            {Math.round(x.distanceKm)} km · {Math.floor(x.durationMin / 60)} h{" "}
                            {Math.round(x.durationMin % 60)} min
                            {x.costPaise ? ` · ${money(x.costPaise)}` : ""}
                          </span>
                          {x.savingPct ? (
                            <span className="caption-5 text-success">
                              {x.savingPct}% cheaper than nearest first
                              {x.baselineLateMin > x.lateMin
                                ? `, ${Math.round(x.baselineLateMin - x.lateMin)} min less late`
                                : ""}
                            </span>
                          ) : null}
                        </span>
                        <span className="mono-data">
                          {done}/{x.stops.length}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
            <div className="flex flex-col gap-4 xl:col-span-2">
              {r ? (
                <>
                  <Card
                    title="Stops"
                    actions={
                      editable ? (
                        <div className="flex gap-2">
                          {order ? (
                            <Button
                              size="sm"
                              loading={busy === "reorder"}
                              onClick={async () => {
                                setBusy("reorder");
                                await api(`/routes/${r._id}/reorder`, {
                                  body: { stopSeqs: order, reason: "Manager reorder" },
                                }).then(
                                  () => (toast("Order saved. ETAs recomputed."), setOrder(null), q.refetch()),
                                  (e) => toast(e.message, "danger"),
                                );
                                setBusy(null);
                              }}
                            >
                              Save order
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={busy === "recompute"}
                            icon={<Ph.ArrowsClockwise size={14} />}
                            onClick={async () => {
                              setBusy("recompute");
                              await api(`/routes/${r._id}/recompute`, { method: "POST" }).then(
                                () => (toast("Route recomputed."), q.refetch()),
                                (e) => toast(e.message, "danger"),
                              );
                              setBusy(null);
                            }}
                          >
                            Recompute
                          </Button>
                        </div>
                      ) : null
                    }
                  >
                    <ol className="flex flex-col divide-y divide-border">
                      {stops.map((s, i) => (
                        <li key={s.seq} className="flex flex-wrap items-center gap-3 py-2">
                          <span className="w-8 mono-data">{i + 1}</span>
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ background: WINDOWS[s.window]?.color }}
                            aria-hidden
                          />
                          <span className="body-6">{words(s.kind)}</span>
                          <span className="caption-4 font-mono text-muted">
                            ETA {t(s.etaStart)} to {t(s.etaEnd)} · {s.parcelIds.length + s.returnIds.length} item
                            {s.parcelIds.length + s.returnIds.length > 1 ? "s" : ""}
                          </span>
                          <StatusChip status={s.status} />
                          <span className="flex-1" />
                          {editable && s.status !== "DONE" ? (
                            <span className="flex gap-1">
                              <IconButton size={32} label={`Move stop ${i + 1} up`} onClick={() => moveStop(i, -1)}>
                                <Ph.ArrowUp size={14} />
                              </IconButton>
                              <IconButton size={32} label={`Move stop ${i + 1} down`} onClick={() => moveStop(i, 1)}>
                                <Ph.ArrowDown size={14} />
                              </IconButton>
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                  </Card>
                  {r.changeRequests?.length ? (
                    <Card title="Change requests from the agent">
                      <ul className="flex flex-col gap-1">
                        {r.changeRequests.map((c, i) => (
                          <li key={i} className="body-6">
                            {t(c.at)} {c.text} <StatusChip status={c.status} />
                          </li>
                        ))}
                      </ul>
                    </Card>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
