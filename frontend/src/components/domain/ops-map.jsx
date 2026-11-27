import { useState } from "react";
import { useApi } from "@/lib/auth.jsx";
import { useRealtime } from "@/lib/socket.js";
import { MapPanel } from "../ui/map-panel.jsx";
import { Checkbox, ErrorState, Skeleton } from "../ui/primitives.jsx";
/** The API returns {lat, lng}; GeoJSON points are accepted too. */
const ll = (l) =>
  !l
    ? null
    : "lat" in l
      ? Number.isFinite(l.lat)
        ? { lat: l.lat, lng: l.lng }
        : null
      : l.coordinates?.length === 2
        ? { lat: l.coordinates[1], lng: l.coordinates[0] }
        : null;
const healthColor = (h) =>
  h === undefined ? "var(--text-muted)" : h >= 80 ? "var(--success)" : h >= 60 ? "var(--warning)" : "var(--danger)";
/** India live operations map (03 §2): branches by health, planned cities greyed, live agents, parcels at risk, alerts. */
export function OpsMap({ height = 480, onBranch, branchId, layersControl = true }) {
  const q = useApi(`/map/live${branchId ? `?branchId=${branchId}` : ""}`, { refetchInterval: 30_000 });
  const [agents, setAgents] = useState({});
  const [layers, setLayers] = useState({ branches: true, warehouses: true, agents: true, risk: true, alerts: true });
  useRealtime(
    {
      "map.agent": (p) =>
        setAgents((a) => ({ ...a, [String(p.agentId ?? p.id)]: { lat: Number(p.lat), lng: Number(p.lng) } })),
    },
    [],
  );
  if (q.isLoading) return <Skeleton className="h-96 w-full" />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const points = [];
  if (layers.branches)
    for (const b of d.branches)
      if (ll(b.location))
        points.push({
          id: `b-${b.id}`,
          lat: ll(b.location).lat,
          lng: ll(b.location).lng,
          label: `${b.city} ${b.code}`,
          sub: b.status === "PLANNED" ? "Planned" : `Health ${b.health ?? "—"}`,
          kind: b.status === "PLANNED" ? "planned" : "branch",
          color: healthColor(b.health),
          onClick: onBranch ? () => onBranch(b) : undefined,
        });
  if (layers.warehouses)
    for (const w of d.warehouses)
      if (w.location)
        points.push({
          id: `w-${w.code}`,
          lat: ll(w.location).lat,
          lng: ll(w.location).lng,
          label: w.name,
          sub: w.code,
          kind: "warehouse",
          color: "#0EA5E9",
        });
  if (layers.agents)
    for (const a of d.agents)
      points.push({
        id: `a-${a.id}`,
        lat: agents[a.id]?.lat ?? a.lat,
        lng: agents[a.id]?.lng ?? a.lng,
        label: a.name,
        sub: a.code,
        kind: "agent",
        color: "var(--accent)",
      });
  if (layers.risk)
    d.stops
      .filter((s) => s.late && s.status !== "DONE")
      .forEach((s, i) =>
        points.push({
          id: `r-${s.agentId}-${s.seq}-${i}`,
          lat: s.lat,
          lng: s.lng,
          label: `Stop ${s.seq} at risk`,
          sub: s.window,
          kind: "stop",
          color: "var(--danger)",
          size: 10,
        }),
      );
  if (layers.alerts)
    for (const a of d.alerts)
      if (Number.isFinite(a.lat) && Number.isFinite(a.lng))
        points.push({
          id: `x-${a._id}`,
          lat: a.lat,
          lng: a.lng,
          label: a.code,
          sub: a.type,
          kind: "alert",
          color: "var(--warning)",
        });
  return (
    <div className="flex flex-col gap-2">
      {layersControl ? (
        <fieldset className="flex flex-wrap gap-4" aria-label="Map layers">
          {Object.keys(layers).map((k) => (
            <Checkbox
              key={k}
              label={
                {
                  branches: "Branches",
                  warehouses: "Warehouses",
                  agents: "Agents",
                  risk: "Parcels at risk",
                  alerts: "Alerts",
                }[k]
              }
              checked={layers[k]}
              onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })}
            />
          ))}
        </fieldset>
      ) : null}
      <MapPanel
        points={points}
        height={height}
        listTitle="Live operations"
        legend={
          <div className="flex flex-col gap-1">
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-success" />
              Healthy branch
            </span>
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-warning" />
              Needs attention
            </span>
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full border border-dashed border-muted" />
              Planned city
            </span>
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-accent" />
              Agent
            </span>
          </div>
        }
      />
    </div>
  );
}
