import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { Button, Ph, cx } from "./primitives.jsx";
const LIGHT_STYLE = "https://tiles.openfreemap.org/styles/positron";
/**
 * MapPanel (MapLibre + OpenFreeMap, no API key). Markers interpolate position over 5 s (transform only).
 * Every map has an equivalent list (12 §6).
 */
export function MapPanel({
  points,
  lines = [],
  center,
  zoom = 10,
  height = 420,
  listTitle = "Places on this map",
  legend,
  fit = true,
}) {
  const el = useRef(null);
  const map = useRef(null);
  const markers = useRef(new Map());
  const lineIds = useRef(new Set());
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [showList, setShowList] = useState(false);
  const fitted = useRef(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const ml = await import("maplibre-gl");
        const style = LIGHT_STYLE;
        if (cancelled || !el.current) return;
        const first = points[0];
        map.current?.remove();
        markers.current.clear();
        fitted.current = false;
        map.current = new ml.Map({
          container: el.current,
          style,
          center: center ?? (first ? [first.lng, first.lat] : [78.9, 20.6]),
          zoom,
          attributionControl: { compact: true },
        });
        map.current.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
        map.current.on("load", () => !cancelled && setReady(true));
        map.current.on("error", () => undefined);
      } catch {
        setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      setReady(false);
      map.current?.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!ready || !map.current) return;
    (async () => {
      const ml = await import("maplibre-gl");
      const seen = new Set();
      for (const p of points) {
        seen.add(p.id);
        const existing = markers.current.get(p.id);
        if (existing) {
          existing.setLngLat([p.lng, p.lat]);
          continue;
        }
        const node = document.createElement("button");
        node.type = "button";
        node.setAttribute("aria-label", `${p.label}${p.sub ? `, ${p.sub}` : ""}`);
        node.title = `${p.label}${p.sub ? ` · ${p.sub}` : ""}`;
        const size = p.size ?? (p.kind === "branch" ? 18 : p.kind === "warehouse" ? 16 : p.kind === "heat" ? 24 : 12);
        node.className = cx(
          "map-marker rounded-full border-2",
          p.kind === "planned" ? "border-dashed" : "",
          p.kind === "agent" ? "map-agent" : "",
        );
        node.style.width = `${size}px`;
        node.style.height = `${size}px`;
        node.style.background = p.kind === "planned" ? "transparent" : (p.color ?? "var(--accent)");
        node.style.borderColor = p.kind === "planned" ? "var(--text-muted)" : "var(--surface)";
        if (p.kind === "heat") node.style.opacity = "0.75";
        if (p.onClick) node.addEventListener("click", p.onClick);
        const m = new ml.Marker({ element: node }).setLngLat([p.lng, p.lat]).addTo(map.current);
        markers.current.set(p.id, m);
      }
      for (const [id, m] of markers.current) {
        if (!seen.has(id)) {
          m.remove();
          markers.current.delete(id);
        }
      }
      const wanted = new Set(lines.map((l) => l.id));
      for (const id of lineIds.current)
        if (!wanted.has(id)) {
          if (map.current.getLayer(id)) map.current.removeLayer(id);
          if (map.current.getSource(id)) map.current.removeSource(id);
        }
      lineIds.current = wanted;
      for (const l of lines) {
        const src = map.current.getSource(l.id);
        const data = { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: l.coords } };
        if (src?.setData) src.setData(data);
        else {
          map.current.addSource(l.id, { type: "geojson", data: data });
          map.current.addLayer({
            id: l.id,
            type: "line",
            source: l.id,
            layout: { "line-join": "round", "line-cap": "round" },
            paint: { "line-color": l.color ?? "#14B8A6", "line-width": l.width ?? 3, "line-opacity": l.opacity ?? 0.85 },
          });
          continue;
        }
        map.current.setPaintProperty(l.id, "line-width", l.width ?? 3);
        map.current.setPaintProperty(l.id, "line-opacity", l.opacity ?? 0.85);
        map.current.setPaintProperty(l.id, "line-color", l.color ?? "#14B8A6");
      }
      if (fit && !fitted.current && points.length > 1) {
        const b = new ml.LngLatBounds();
        points.forEach((p) => b.extend([p.lng, p.lat]));
        map.current.fitBounds(b, { padding: 40, maxZoom: 14, duration: 0 });
        fitted.current = true;
      }
    })();
  }, [points, lines, ready, fit]);
  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-hidden rounded-xl border border-border" style={{ height }}>
        {failed ? (
          <div className="flex h-full items-center justify-center p-6 text-center body-6 text-muted">
            The map could not load. Use the list below.
          </div>
        ) : (
          <div ref={el} className="h-full w-full" aria-label={listTitle} role="region" />
        )}
        {legend ? (
          <div className="absolute bottom-2 left-2 rounded-xl border border-border bg-surface-raised p-2 caption-5">
            {legend}
          </div>
        ) : null}
      </div>
      <div>
        <Button
          variant="ghost"
          size="sm"
          icon={<Ph.ListBullets size={16} />}
          onClick={() => setShowList((s) => !s)}
          aria-expanded={showList}
        >
          {showList ? "Hide list" : `Show list (${points.length})`}
        </Button>
        {showList || failed ? (
          <ul className="mt-2 grid max-h-72 grid-cols-1 gap-1 overflow-auto sm:grid-cols-2">
            {points.map((p) => (
              <li key={p.id} className="flex items-center gap-2 rounded-lg px-2 py-1 body-6">
                <span className="h-2 w-2 rounded-full" style={{ background: p.color ?? "var(--accent)" }} aria-hidden />
                <button type="button" className="text-left hover:underline" onClick={p.onClick} disabled={!p.onClick}>
                  {p.label}
                </button>
                {p.sub ? <span className="caption-5 text-muted">{p.sub}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
