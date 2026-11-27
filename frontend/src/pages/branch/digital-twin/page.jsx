import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api.js";
import { useBranch } from "@/lib/branch.js";
import { addDays, istToday, money, pct } from "@/lib/format.js";
import { MapPanel } from "@/components/ui/map-panel.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import { Button, Card, Chip, EmptyState, Field, Input, KpiTile, PageHeader, Ph } from "@/components/ui/primitives.jsx";
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** Branch digital twin (03 §3, AI-20): simulate tomorrow with the current plan, sliders, animated day timeline. */
export default function DigitalTwin() {
  const b = useBranch();
  const toast = useToast();
  const [v, setV] = useState({
    date: addDays(istToday(), 1),
    demandChangePct: 0,
    agentsAbsent: 0,
    trafficSlowdownPct: 0,
  });
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timer = useRef(null);
  useEffect(() => {
    if (!playing || !res) return;
    timer.current = setInterval(
      () => setFrame((f) => (f + 1 >= res.timeline.length ? (setPlaying(false), f) : f + 1)),
      400,
    );
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [playing, res]);
  if (!b) return null;
  const run = async () => {
    setBusy(true);
    try {
      const r = await api("/ai/whatif", {
        body: {
          branchId: b.id,
          date: v.date,
          demandChangePct: v.demandChangePct,
          agentsAbsent: v.agentsAbsent,
          trafficSlowdownPct: v.trafficSlowdownPct,
          runs: 30,
        },
      });
      setRes(r);
      setFrame(0);
      setPlaying(true);
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  const f = res?.timeline[frame];
  const slider = (k, label, min, max, unit) => (
    <label className="flex flex-col gap-1 body-5">
      {label}:{" "}
      <span className="mono-data">
        {v[k]}
        {unit}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={v[k]}
        onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })}
        className="checkbox"
      />
    </label>
  );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Branch digital twin"
        description="Replay tomorrow with the current plan and roster before it happens. Uses simulated data."
        badge={<Chip tone="ai">AI-20</Chip>}
      />
      <Card title="Scenario">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          <Field label="Date">
            {(fi) => (
              <Input
                id={fi.id}
                type="date"
                value={v.date}
                min={istToday()}
                onChange={(e) => setV({ ...v, date: e.target.value })}
              />
            )}
          </Field>
          {slider("demandChangePct", "Demand change", -50, 100, "%")}
          {slider("agentsAbsent", "Agents absent", 0, 5, "")}
          {slider("trafficSlowdownPct", "Traffic slowdown", 0, 100, "%")}
        </div>
        <Button className="mt-4" icon={<Ph.Play size={16} />} loading={busy} onClick={run}>
          Simulate the day
        </Button>
      </Card>
      {res && f ? (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            <KpiTile label="Expected on time" value={pct(res.expectedOnTimeRate.mean)} />
            <KpiTile label="Late stops" value={res.lateStops.mean.toFixed(1)} />
            <KpiTile label="Failed attempts" value={res.failedAttempts.mean.toFixed(1)} />
            <KpiTile label="Overtime" value={`${Math.round(res.overtimeMinutes.mean)} min`} />
            <KpiTile label="Cost" value={money(Math.round(res.costPaise.mean))} basis="ESTIMATE" />
            <KpiTile label="Recommended agents" value={res.recommendedAgents} />
          </div>
          <Card
            title={`Simulated time ${hhmm(f.t)}`}
            actions={
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={playing ? <Ph.Pause size={14} /> : <Ph.Play size={14} />}
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? "Pause" : "Play"}
                </Button>
                <input
                  type="range"
                  aria-label="Timeline"
                  min={0}
                  max={res.timeline.length - 1}
                  value={frame}
                  onChange={(e) => {
                    setPlaying(false);
                    setFrame(Number(e.target.value));
                  }}
                  className="checkbox w-60"
                />
              </div>
            }
          >
            <p className="mb-3 mono-data" aria-live="polite">
              {f.delivered} delivered · {f.failed} failed · {f.late} late · {f.agents.length} agents on the road
            </p>
            <MapPanel
              height={420}
              fit={false}
              listTitle="Agents in the simulation"
              points={f.agents.map((a) => ({
                id: a.id,
                lat: a.lat,
                lng: a.lng,
                label: "Agent",
                kind: "agent",
              }))}
              center={f.agents[0] ? [f.agents[0].lng, f.agents[0].lat] : undefined}
              zoom={11}
            />
          </Card>
        </>
      ) : (
        <EmptyState
          icon={<Ph.Cube size={32} />}
          title="Run a simulation"
          text="Set the sliders and simulate. The day plays back with agents moving and windows filling."
        />
      )}
    </div>
  );
}
