import { whatIfBody } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { addDays, istToday, money, pct } from "@/lib/format.js";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Ph,
  Select,
} from "@/components/ui/primitives.jsx";
/** What if simulator (03 §2, AI-22): scenario builder, Monte Carlo runs, compare up to 3 scenarios side by side. */
export default function WhatIf() {
  const branches = useApi("/branches");
  const toast = useToast();
  const [v, setV] = useState({
    branchId: "HYD-001",
    date: addDays(istToday(), 1),
    demandChangePct: 0,
    agentsAbsent: 0,
    extraAgents: 0,
    trafficSlowdownPct: 0,
    newCity: false,
    plannedBranchId: "",
    agents: 8,
    expectedVolume: 200,
    runs: 50,
  });
  const [busy, setBusy] = useState(false);
  const [scenarios, setScenarios] = useState([]);
  const live = (branches.data?.items ?? []).filter((b) => b.status === "ACTIVE");
  const planned = (branches.data?.items ?? []).filter((b) => b.status === "PLANNED");
  const run = async () => {
    const body = v.newCity
      ? {
          date: v.date,
          newCity: { plannedBranchId: v.plannedBranchId, agents: v.agents, expectedVolume: v.expectedVolume },
          demandChangePct: v.demandChangePct,
          trafficSlowdownPct: v.trafficSlowdownPct,
          runs: v.runs,
        }
      : {
          branchId: v.branchId,
          date: v.date,
          demandChangePct: v.demandChangePct,
          agentsAbsent: v.agentsAbsent,
          extraAgents: v.extraAgents,
          trafficSlowdownPct: v.trafficSlowdownPct,
          runs: v.runs,
        };
    const p = whatIfBody.safeParse(body);
    if (!p.success) return toast(p.error.issues[0].message, "danger");
    if (v.newCity && !v.plannedBranchId) return toast("Choose a planned city.", "danger");
    setBusy(true);
    try {
      const r = await api("/ai/whatif", { body: p.data });
      const name = v.newCity
        ? (planned.find((b) => b.id === v.plannedBranchId)?.city ?? "New city")
        : (live.find((b) => b.id === v.branchId || b.code === v.branchId)?.city ?? v.branchId);
      const label = `${name}: demand ${v.demandChangePct >= 0 ? "+" : ""}${v.demandChangePct}%, ${v.newCity ? `${v.agents} agents` : `${v.agentsAbsent} absent, ${v.extraAgents} extra`}, traffic +${v.trafficSlowdownPct}%`;
      setScenarios((s) => [{ label, input: p.data, result: r }, ...s].slice(0, 3));
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  const num = (k, label, min, max) => (
    <Field label={label}>
      {(f) => (
        <Input
          id={f.id}
          type="number"
          min={min}
          max={max}
          value={v[k]}
          onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })}
        />
      )}
    </Field>
  );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="What if simulator"
        description="Simulate a day before it happens. Each run replays the day with random travel and service times. Results use simulated data."
        badge={<Chip tone="ai">AI-22</Chip>}
      />
      <Card title="Scenario">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-4">
          <label className="flex items-center gap-2 body-5 md:col-span-3 xl:col-span-4">
            <input
              type="checkbox"
              className="checkbox h-4 w-4"
              checked={v.newCity}
              onChange={(e) => setV({ ...v, newCity: e.target.checked })}
            />{" "}
            Model a new city
          </label>
          {v.newCity ? (
            <>
              <Field label="Planned city">
                {(f) => (
                  <Select
                    id={f.id}
                    value={v.plannedBranchId}
                    onChange={(e) => setV({ ...v, plannedBranchId: e.target.value })}
                    placeholder="Choose a city"
                    options={planned.map((b) => ({ value: b.id, label: b.city }))}
                  />
                )}
              </Field>
              {num("agents", "Agents", 1, 100)}
              {num("expectedVolume", "Expected parcels per day", 10, 10000)}
            </>
          ) : (
            <>
              <Field label="Branch">
                {(f) => (
                  <Select
                    id={f.id}
                    value={v.branchId}
                    onChange={(e) => setV({ ...v, branchId: e.target.value })}
                    options={live.map((b) => ({ value: b.code, label: b.city }))}
                  />
                )}
              </Field>
              {num("agentsAbsent", "Agents absent", 0, 50)}
              {num("extraAgents", "Extra agents", 0, 50)}
            </>
          )}
          <Field label="Date">
            {(f) => (
              <Input id={f.id} type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />
            )}
          </Field>
          {num("demandChangePct", "Demand change %", -80, 300)}
          {num("trafficSlowdownPct", "Traffic slowdown %", 0, 200)}
          {num("runs", "Runs", 5, 100)}
        </div>
        <Button className="mt-4" icon={<Ph.Play size={16} />} loading={busy} onClick={run}>
          Run scenario
        </Button>
      </Card>
      {scenarios.length ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {scenarios.map((s, i) => (
            <Card
              key={i}
              title={`Scenario ${scenarios.length - i}`}
              actions={
                <IconButton
                  size={32}
                  label="Remove scenario"
                  onClick={() => setScenarios(scenarios.filter((_, k) => k !== i))}
                >
                  <Ph.X size={16} />
                </IconButton>
              }
            >
              <p className="caption-2 text-muted">{s.label}</p>
              <dl className="mt-3 grid grid-cols-2 gap-3">
                {[
                  ["Capacity, stops", String(s.result.capacityStops)],
                  [
                    "Expected on time",
                    `${pct(s.result.expectedOnTimeRate.mean)} (p90 ${pct(s.result.expectedOnTimeRate.p90)})`,
                  ],
                  ["Late stops", s.result.lateStops.mean.toFixed(1)],
                  ["Failed attempts", s.result.failedAttempts.mean.toFixed(1)],
                  ["Overtime", `${Math.round(s.result.overtimeMinutes.mean)} min`],
                  ["Cost", money(Math.round(s.result.costPaise.mean))],
                  ["Unserved", pct(s.result.unservedShare.mean)],
                  ["Recommended agents", String(s.result.recommendedAgents)],
                ].map(([k, val]) => (
                  <div key={k}>
                    <dt className="caption-4 text-muted">{k}</dt>
                    <dd className="mono-data">{val}</dd>
                  </div>
                ))}
              </dl>
              {s.result.fallbackUsed ? (
                <Chip tone="warning" className="mt-3">
                  Fallback estimate
                </Chip>
              ) : null}
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<Ph.FlowArrow size={32} />}
          title="No scenarios yet"
          text="Set the inputs and run a scenario. Up to three stay side by side for comparison."
        />
      )}
    </div>
  );
}
