/**
 * RouteCanvas: a clear, offline route map drawn in SVG (no map tiles needed).
 *
 * Zones are soft shaded areas with their names; every agent's route has its own colour; stops are numbered in
 * delivery order; the agent's live position is a labelled dot. Selecting a route brings it forward and fades the rest,
 * so one route is always easy to follow. Because each agent only works inside their own zones, routes do not cross.
 */
import { pinInfo } from "@saarvyn/shared";
import { useMemo, useState } from "react";
import { cx } from "../ui/primitives.jsx";

/** Distinct route colours, readable on the light background and on each other. */
export const ROUTE_COLORS = [
  "#0F766E",
  "#C2410C",
  "#6D28D9",
  "#BE185D",
  "#1D4ED8",
  "#15803D",
  "#A16207",
  "#0E7490",
  "#A21CAF",
  "#B91C1C",
  "#4D7C0F",
  "#334155",
];
export const routeColor = (i) => ROUTE_COLORS[i % ROUTE_COLORS.length];

function hull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** A buffer around a set of points: a circle of `pad` pixels round each point, then the hull of all of them. */
function grow(points, pad) {
  const out = [];
  for (const [x, y] of points)
    for (let i = 0; i < 12; i++) {
      const t = (i / 12) * Math.PI * 2;
      out.push([x + Math.cos(t) * pad, y + Math.sin(t) * pad]);
    }
  return hull(out);
}

/** Smooth closed path through polygon points (rounded corners). */
function roundedPath(poly) {
  if (poly.length < 3) return "";
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let d = "";
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const m = mid(a, b);
    d +=
      i === 0
        ? `M${mid(poly[poly.length - 1], a).join(",")} Q${a.join(",")} ${m.join(",")}`
        : ` Q${a.join(",")} ${m.join(",")}`;
  }
  return `${d} Z`;
}

/**
 * routes: [{ id, name, color, stops: [{ lat, lng, seq, status, label }], position?: { lat, lng }, zones?: [codes] }]
 * zones: [{ code, name, pins: [pin] }] (shaded areas). depot: { lat, lng }.
 */
export function RouteCanvas({
  routes,
  zones = [],
  depot,
  selected,
  onSelect,
  height = 520,
  showAllNumbers = false,
  colorZones = false,
}) {
  const [hover, setHover] = useState(null);
  const W = 1000;
  const H = 640;
  const geo = useMemo(() => {
    const pts = [];
    for (const r of routes) {
      for (const s of r.stops) pts.push([s.lng, s.lat]);
      if (r.position) pts.push([r.position.lng, r.position.lat]);
    }
    const zonePts = zones.map((z) => ({
      ...z,
      pts: (z.pins ?? [])
        .map((p) => pinInfo(p))
        .filter((p) => p?.lat !== undefined)
        .map((p) => [p.lng, p.lat]),
    }));
    for (const z of zonePts) pts.push(...z.pts);
    if (depot) pts.push([depot.lng, depot.lat]);
    if (!pts.length) return null;
    const lat0 = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    const k = Math.cos((lat0 * Math.PI) / 180);
    const xs = pts.map((p) => p[0] * k);
    const ys = pts.map((p) => p[1]);
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const pad = 60;
    const scale = Math.min((W - 2 * pad) / (maxX - minX || 0.01), (H - 2 * pad) / (maxY - minY || 0.01));
    const ox = (W - (maxX - minX) * scale) / 2;
    const oy = (H - (maxY - minY) * scale) / 2;
    const proj = (lng, lat) => [ox + (lng * k - minX) * scale, H - (oy + (lat - minY) * scale)];
    // A stop belongs to its parcel's zone, or else to the zone with the nearest PIN centre.
    const nearestZone = (s) => {
      if (s.zone) return s.zone;
      let best = null;
      let bd = Infinity;
      for (const z of zonePts)
        for (const [lng, lat] of z.pts) {
          const d = (lng - s.lng) ** 2 + (lat - s.lat) ** 2;
          if (d < bd) [bd, best] = [d, z.code];
        }
      return best;
    };
    // Zone shapes: hull of the zone's PIN centres plus the stops in that zone.
    const zoneShapes = zonePts.map((z) => {
      const own = z.pts.map(([lng, lat]) => proj(lng, lat));
      for (const r of routes) for (const s of r.stops) if (nearestZone(s) === z.code) own.push(proj(s.lng, s.lat));
      const poly = grow(own, 22);
      const c = own.length
        ? [own.reduce((a, p) => a + p[0], 0) / own.length, own.reduce((a, p) => a + p[1], 0) / own.length]
        : null;
      return { ...z, path: roundedPath(poly), centre: c };
    });
    return { proj, zoneShapes };
  }, [routes, zones, depot]);

  if (!geo)
    return (
      <div className="flex items-center justify-center body-6 text-muted" style={{ height }}>
        No routes to draw.
      </div>
    );
  const { proj, zoneShapes } = geo;
  const focus = hover ?? selected;
  const ordered = [...routes].sort((a, b) => (a.id === focus ? 1 : 0) - (b.id === focus ? 1 : 0));
  const dp = depot ? proj(depot.lng, depot.lat) : null;
  return (
    <div className="relative overflow-hidden rounded-xl border border-border bg-surface" style={{ height }}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" role="img" aria-label="Routes of all agents by zone">
        <defs>
          <pattern id="rc-grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M40 0H0V40" fill="none" stroke="var(--border)" strokeWidth="0.6" opacity="0.6" />
          </pattern>
          {routes.map((r) => (
            <marker
              key={r.id}
              id={`rc-arrow-${r.id}`}
              viewBox="0 0 10 10"
              refX="5"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M0 0L10 5L0 10z" fill={r.color} />
            </marker>
          ))}
        </defs>
        <rect width={W} height={H} fill="url(#rc-grid)" />
        {zoneShapes.map((z) =>
          z.path ? (
            <g key={z.code}>
              <path
                d={z.path}
                fill={colorZones ? z.color : "var(--text)"}
                fillOpacity={colorZones ? 0.16 : 0.045}
                stroke={colorZones ? z.color : "var(--text-muted)"}
                strokeOpacity={colorZones ? 0.9 : 0.45}
                strokeDasharray={colorZones ? undefined : "5 5"}
                strokeWidth={colorZones ? 2 : 1}
              />
              {colorZones
                ? z.pts.map(([lng, lat], i) => {
                    const [x, y] = proj(lng, lat);
                    return <circle key={i} cx={x} cy={y} r="4" fill={z.color} />;
                  })
                : null}
            </g>
          ) : null,
        )}
        {ordered.map((r) => {
          const dim = focus && focus !== r.id;
          const pts = r.stops.map((s) => proj(s.lng, s.lat));
          const all = dp ? [dp, ...pts] : pts;
          const lastDone = r.stops.reduce((m, s, i) => (s.status === "DONE" || s.status === "FAILED" ? i : m), -1);
          const doneCount = lastDone + 1 + (dp ? 1 : 0);
          const donePts = all.slice(0, doneCount);
          const restPts = all.slice(Math.max(0, doneCount - 1));
          const line = (p) => p.map((q) => q.join(",")).join(" ");
          return (
            <g
              key={r.id}
              opacity={dim ? 0.25 : 1}
              className="cursor-pointer transition-opacity duration-300"
              onMouseEnter={() => setHover(r.id)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect?.(r.id)}
            >
              {donePts.length > 1 ? (
                <polyline
                  points={line(donePts)}
                  fill="none"
                  stroke={r.color}
                  strokeWidth="3"
                  strokeOpacity="0.35"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ) : null}
              {restPts.length > 1 ? (
                <polyline
                  points={line(restPts)}
                  fill="none"
                  stroke={r.color}
                  strokeWidth={focus === r.id ? 4.5 : 3.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  markerMid={`url(#rc-arrow-${r.id})`}
                />
              ) : null}
              {r.stops.map((s, i) => {
                const [x, y] = pts[i];
                const done = s.status === "DONE";
                const failed = s.status === "FAILED";
                const big = showAllNumbers || focus === r.id;
                return (
                  <g key={`${r.id}-${s.seq}`}>
                    <title>{`${r.name} · stop ${s.seq}${s.label ? ` · ${s.label}` : ""}${done ? " · delivered" : failed ? " · failed" : ""}`}</title>
                    <circle
                      cx={x}
                      cy={y}
                      r={big ? 9 : 5}
                      fill={done ? "var(--surface)" : failed ? "var(--danger)" : r.color}
                      stroke={r.color}
                      strokeWidth="2"
                    />
                    {big ? (
                      <text
                        x={x}
                        y={y + 3.5}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="600"
                        fill={done ? r.color : "#fff"}
                        style={{ pointerEvents: "none" }}
                      >
                        {s.seq}
                      </text>
                    ) : null}
                  </g>
                );
              })}
              {r.position
                ? (() => {
                    const [x, y] = proj(r.position.lng, r.position.lat);
                    const initials = r.name
                      .split(" ")
                      .map((w) => w[0])
                      .join("")
                      .slice(0, 2);
                    return (
                      <g>
                        <title>{`${r.name} is here`}</title>
                        <circle cx={x} cy={y} r="17" fill={r.color} opacity="0.18" className="rc-pulse" />
                        <circle cx={x} cy={y} r="12" fill={r.color} stroke="#fff" strokeWidth="2.5" />
                        <text x={x} y={y + 4} textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff">
                          {initials}
                        </text>
                      </g>
                    );
                  })()
                : null}
            </g>
          );
        })}
        {zoneShapes.map((z) =>
          z.centre ? (
            <text
              key={`l-${z.code}`}
              x={z.centre[0]}
              y={z.centre[1]}
              textAnchor="middle"
              fontSize="13"
              fontWeight="600"
              fill="var(--text-muted)"
              stroke="var(--surface)"
              strokeWidth="4"
              paintOrder="stroke"
              style={{ pointerEvents: "none" }}
            >
              {z.name}
            </text>
          ) : null,
        )}
        {dp ? (
          <g>
            <title>Warehouse</title>
            <rect x={dp[0] - 11} y={dp[1] - 11} width="22" height="22" rx="6" fill="var(--text)" />
            <path
              d={`M${dp[0] - 5} ${dp[1] + 4}V${dp[1] - 1}L${dp[0]} ${dp[1] - 5}L${dp[0] + 5} ${dp[1] - 1}V${dp[1] + 4}Z`}
              fill="var(--surface)"
            />
          </g>
        ) : null}
      </svg>
      {routes.length ? (
        <div className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap gap-x-3 gap-y-1 rounded-xl border border-border bg-surface-raised px-3 py-2 caption-5">
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm bg-text" /> Warehouse
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-full border-2 border-text bg-surface" /> Delivered
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-full bg-text" /> To do
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-full bg-danger" /> Failed
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-4 rounded-sm border border-dashed border-muted" /> Zone
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** Clickable legend of routes, one chip per agent in their route colour. */
export function RouteLegend({ routes, selected, onSelect }) {
  return (
    <div className="flex flex-wrap gap-2">
      {routes.map((r) => (
        <button
          key={r.id}
          type="button"
          onClick={() => onSelect(selected === r.id ? null : r.id)}
          aria-pressed={selected === r.id}
          className={cx(
            "press inline-flex items-center gap-2 rounded-full border px-3 py-1 caption-4",
            selected === r.id ? "border-transparent text-white" : "border-border",
          )}
          style={selected === r.id ? { background: r.color } : undefined}
        >
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: selected === r.id ? "#fff" : r.color }} />
          {r.name}
          {r.sub ? <span className="opacity-70">{r.sub}</span> : null}
        </button>
      ))}
    </div>
  );
}
