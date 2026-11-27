/**
 * Live operations: one screen for "how is today going". A clear route map with every agent's live position, a card per
 * agent (progress, next stop, zones) and a searchable table of today's parcels. Updates live over the socket and
 * refreshes every 20 seconds as a safety net.
 */
import { WINDOWS } from "@saarvyn/shared";
import { useMemo, useState } from "react";
import { useApi } from "@/lib/auth.jsx";
import { when } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { RouteCanvas, RouteLegend, routeColor } from "./route-canvas.jsx";
import {
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Id,
  Input,
  KpiTile,
  PageSkeleton,
  Ph,
  Progress,
  Select,
  WindowBadge,
  cx,
} from "../ui/primitives.jsx";

const time = (d) =>
  d ? new Date(d).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "—";

const STATUS_TONE = {
  DELIVERED: "success",
  OUT_FOR_DELIVERY: "warning",
  ATTEMPT_FAILED: "danger",
  ASSIGNED: "info",
  SCHEDULED: "muted",
};

export function LiveOps({ branchId }) {
  const q = useApi(`/live-ops${branchId ? `?branchId=${branchId}` : ""}`, { refetchInterval: 20_000 });
  const zq = useApi(q.data ? `/branches/${q.data.branch.id}/zones` : null);
  const [sel, setSel] = useState(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  useRealtime({}, ["/live-ops"]);
  const data = q.data;
  const routes = useMemo(
    () =>
      (data?.agents ?? [])
        .filter((a) => a.route?.length || a.position)
        .map((a, i) => ({
          id: a.id,
          name: a.name,
          sub: `${a.progress?.done ?? 0}/${a.progress?.total ?? 0}`,
          color: routeColor(i),
          position: a.position,
          stops: (a.route ?? []).map((s) => ({
            ...s,
            label: `${WINDOWS[s.window]?.label ?? ""}`,
          })),
        })),
    [data],
  );
  const parcels = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (data?.parcels ?? []).filter(
      (p) =>
        (!status || p.status === status) &&
        (!s ||
          [p.code, p.locality, p.pin, p.agentName, p.zoneName, p.partner].some((x) =>
            String(x ?? "")
              .toLowerCase()
              .includes(s),
          )),
    );
  }, [data, search, status]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const sm = data.summary;
  const colorOf = Object.fromEntries(routes.map((r) => [r.id, r.color]));
  const depot = (() => {
    const first = data.agents.find((a) => a.route?.length);
    return first?.depot ?? null;
  })();
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <KpiTile label="Parcels today" value={sm.total} hint={data.branch.city} />
        <KpiTile
          label="Delivered"
          value={sm.delivered}
          hint={sm.total ? `${Math.round((sm.delivered / sm.total) * 100)}% of today` : "—"}
        />
        <KpiTile label="On the way" value={sm.outForDelivery} hint="With an agent" />
        <KpiTile label="Failed" value={sm.failed} hint={sm.failed ? "Will be tried again" : "None so far"} />
        <KpiTile label="Waiting" value={sm.waiting} hint={`${sm.unassigned} without an agent`} />
        <KpiTile label="Agents on the road" value={`${sm.agentsOnRoad}/${sm.agentsOnShift}`} hint="On shift today" />
      </div>
      <Card title="Live map">
        {routes.length ? (
          <>
            <div className="mb-3">
              <RouteLegend routes={routes} selected={sel} onSelect={setSel} />
            </div>
            <RouteCanvas
              routes={routes}
              zones={zq.data?.zones ?? []}
              depot={depot}
              selected={sel}
              onSelect={setSel}
              height={560}
            />
          </>
        ) : (
          <EmptyState
            icon={<Ph.MapTrifold size={32} />}
            title="No routes yet today"
            text="Routes appear after dispatch at 08:45, or when you press Auto assign on the Dispatch page."
          />
        )}
      </Card>
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {data.agents.map((a) => {
          const pr = a.progress ?? { total: 0, done: 0, failed: 0, remaining: 0 };
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => setSel(sel === a.id ? null : a.id)}
              aria-pressed={sel === a.id}
              className={cx("card press flex flex-col gap-3 p-4 text-left", sel === a.id && "ring-2 ring-accent")}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-full" style={{ background: colorOf[a.id] ?? "var(--border)" }} />
                  <span className="flex flex-col">
                    <span className="title-3">{a.name}</span>
                    <span className="caption-5 text-muted">
                      {a.vehicle === "VAN" ? "Van" : "Bike"} · {a.shift ?? "Not on shift"}
                    </span>
                  </span>
                </span>
                <Chip
                  tone={
                    a.attendance === "PRESENT"
                      ? "success"
                      : a.attendance === "ABSENT"
                        ? "danger"
                        : a.attendance === "LATE"
                          ? "warning"
                          : "muted"
                  }
                >
                  {a.attendance === "PRESENT"
                    ? "Working"
                    : a.attendance === "ABSENT"
                      ? "Absent"
                      : a.attendance === "LATE"
                        ? "Late"
                        : "Not checked in"}
                </Chip>
              </div>
              <div className="flex flex-wrap gap-1">
                {(a.zones ?? []).map((z) => (
                  <span key={z.code} className="rounded-full border border-border px-2 py-0.5 caption-4">
                    {z.name}
                  </span>
                ))}
              </div>
              <div className="flex flex-col gap-1">
                <div className="flex justify-between caption-5 text-muted">
                  <span>
                    {pr.done} delivered{pr.failed ? ` · ${pr.failed} failed` : ""}
                  </span>
                  <span>{pr.remaining} to go</span>
                </div>
                <Progress
                  value={pr.done + pr.failed}
                  max={pr.total || 1}
                  tone={pr.failed ? "warning" : "success"}
                  label={`${a.name} progress`}
                />
              </div>
              <p className="body-6">
                {a.nextStop ? (
                  <>
                    Next: stop {a.nextStop.seq} in {a.nextStop.locality ?? "the zone"}, around {time(a.nextStop.eta)}
                  </>
                ) : pr.total ? (
                  "All stops done."
                ) : (
                  "No parcels assigned."
                )}
              </p>
              <span className="caption-5 text-muted">
                {a.position ? `Last seen ${time(a.position.at)}` : "No location yet"}
                {a.distanceKm ? ` · ${Math.round(a.distanceKm)} km route` : ""}
              </span>
            </button>
          );
        })}
      </div>
      <Card
        title={`Parcels today (${parcels.length})`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="Search parcels"
              placeholder="Search code, area, agent"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              aria-label="Status"
              placeholder="Any status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              options={[
                { value: "DELIVERED", label: "Delivered" },
                { value: "OUT_FOR_DELIVERY", label: "On the way" },
                { value: "ATTEMPT_FAILED", label: "Failed" },
                { value: "ASSIGNED", label: "Assigned" },
                { value: "SCHEDULED", label: "Waiting" },
              ]}
            />
          </div>
        }
      >
        <div className="max-h-[36rem] overflow-auto">
          <table className="w-full min-w-[48rem] text-left">
            <thead className="sticky top-0 bg-surface caption-3 text-muted">
              <tr>
                <th className="px-2 py-2">Parcel</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2">Window</th>
                <th className="px-2 py-2">Area</th>
                <th className="px-2 py-2">Agent</th>
                <th className="px-2 py-2">Partner</th>
                <th className="px-2 py-2">Delivered</th>
              </tr>
            </thead>
            <tbody>
              {parcels.slice(0, 300).map((p) => (
                <tr key={p.id} className="border-t border-border body-6">
                  <td className="px-2 py-2">
                    <Id value={p.code} />
                    {p.cod ? (
                      <Chip tone="warning" className="ml-1">
                        COD
                      </Chip>
                    ) : null}
                  </td>
                  <td className="px-2 py-2">
                    <Chip tone={STATUS_TONE[p.status] ?? "muted"}>{p.statusLabel}</Chip>
                  </td>
                  <td className="px-2 py-2">
                    <WindowBadge window={p.window} />
                  </td>
                  <td className="px-2 py-2">
                    {p.locality}
                    <span className="caption-5 block text-muted">
                      {p.zoneName} · {p.pin}
                    </span>
                  </td>
                  <td className="px-2 py-2">
                    {p.agentName ? (
                      <span className="inline-flex items-center gap-1">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ background: colorOf[p.agentId] ?? "var(--border)" }}
                        />
                        {p.agentName}
                      </span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="px-2 py-2 caption-5">{p.partner}</td>
                  <td className="px-2 py-2 caption-5">{p.deliveredAt ? when(p.deliveredAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {parcels.length > 300 ? (
            <p className="p-2 caption-5 text-muted">Showing the first 300. Search to narrow down.</p>
          ) : null}
        </div>
      </Card>
    </div>
  );
}

/** Just the live route map (used on the branch Today page). */
export function LiveRouteMap({ branchId, height = 420 }) {
  const q = useApi(`/live-ops${branchId ? `?branchId=${branchId}` : ""}`, { refetchInterval: 20_000 });
  const zq = useApi(q.data ? `/branches/${q.data.branch.id}/zones` : null);
  const [sel, setSel] = useState(null);
  useRealtime({}, ["/live-ops"]);
  const routes = useMemo(
    () =>
      (q.data?.agents ?? [])
        .filter((a) => a.route?.length || a.position)
        .map((a, i) => ({
          id: a.id,
          name: a.name,
          sub: `${a.progress?.done ?? 0}/${a.progress?.total ?? 0}`,
          color: routeColor(i),
          position: a.position,
          stops: (a.route ?? []).map((s) => ({ ...s, label: WINDOWS[s.window]?.label ?? "" })),
        })),
    [q.data],
  );
  if (q.isLoading) return <PageSkeleton rows={3} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!routes.length)
    return (
      <EmptyState icon={<Ph.MapTrifold size={32} />} title="No routes yet today" text="Routes appear after dispatch." />
    );
  const depot = q.data.agents.find((a) => a.depot)?.depot ?? null;
  return (
    <div className="flex flex-col gap-3">
      <RouteLegend routes={routes} selected={sel} onSelect={setSel} />
      <RouteCanvas
        routes={routes}
        zones={zq.data?.zones ?? []}
        depot={depot}
        selected={sel}
        onSelect={setSel}
        height={height}
      />
    </div>
  );
}
