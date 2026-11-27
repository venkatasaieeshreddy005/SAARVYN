import { WINDOW_IDS, WINDOWS } from "@saarvyn/shared";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { useBranch } from "@/lib/branch.js";
import { addDays, istToday, pct, when, words } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { Dialog, useToast } from "@/components/ui/overlays.jsx";
import { AIDecisionCard } from "@/components/ui/rich.jsx";
import {
  Button,
  Card,
  Checkbox,
  Chip,
  cx,
  EmptyState,
  ErrorState,
  Field,
  Input,
  KpiTile,
  PageHeader,
  PageSkeleton,
  Ph,
  StatusChip,
  Textarea,
} from "@/components/ui/primitives.jsx";

const EDITABLE = ["HELD", "PROPOSED", "OPEN"];

function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Minutes and seconds left until a time, with a bar that empties over the one hour review window. */
function Countdown({ until }) {
  const now = useNow();
  const left = Math.max(0, Date.parse(until) - now);
  const m = Math.floor(left / 60000);
  const s = String(Math.floor((left % 60000) / 1000)).padStart(2, "0");
  return (
    <div className="flex min-w-48 flex-col gap-1">
      <span className="heading-5 font-mono tabular-nums">{`${m}:${s}`}</span>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-hover">
        <div className="bar h-full rounded-full bg-accent" style={{ width: `${Math.min(100, left / 36000)}%` }} />
      </div>
    </div>
  );
}

/** The next 7 days as cards: plan status, agents rostered and expected parcels. */
function WeekStrip({ days, value, onPick }) {
  const tone = { NONE: "muted", PROPOSED: "info", HELD: "warning", OPEN: "success", CLOSED: "muted" };
  const label = { NONE: "No plan", PROPOSED: "Draft", HELD: "In review", OPEN: "Open", CLOSED: "Closed" };
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7" role="tablist" aria-label="Plan day">
      {days.map((d) => (
        <button
          key={d.date}
          type="button"
          role="tab"
          aria-selected={d.date === value}
          onClick={() => onPick(d.date)}
          className={cx(
            "card press flex flex-col items-start gap-1 p-3 text-left",
            d.date === value && "ring-2 ring-accent",
          )}
        >
          <span className="caption-3 text-muted">
            {new Date(`${d.date}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short" })}
          </span>
          <span className="title-3">{d.label}</span>
          <Chip tone={tone[d.status] ?? "muted"}>
            {d.approvedAt && d.status === "PROPOSED" ? "Approved" : (label[d.status] ?? words(d.status))}
          </Chip>
          <span className="caption-5 text-muted">
            {d.agentsRostered} agents
            {d.forecastParcels !== null ? ` · ${Math.round(d.forecastParcels)} parcels` : ""}
          </span>
        </button>
      ))}
    </div>
  );
}

/** Zone by window capacity table with the AI and manager forecast for each zone. */
function ZoneTable({ plan, slots, zones, editable, onCell, onForecast, busy }) {
  const [draft, setDraft] = useState({});
  const color = Object.fromEntries(zones.map((z) => [z.code, z.color]));
  const localities = Object.fromEntries(zones.map((z) => [z.code, z.localities.map((l) => l.locality).join(", ")]));
  const cell = (zone, w) => slots.find((s) => s.zone === zone && s.window === w);
  const totals = WINDOW_IDS.map((w) => {
    const ss = slots.filter((s) => s.window === w && s.status !== "BLOCKED");
    return { cap: ss.reduce((a, s) => a + s.capacityUnits, 0), res: ss.reduce((a, s) => a + s.reservedUnits, 0) };
  });
  return (
    <div className="overflow-auto" tabIndex={0} role="region" aria-label="Capacity by zone and window">
      <table className="w-full min-w-[56rem] border-separate border-spacing-1">
        <thead>
          <tr className="caption-3 text-muted">
            <th className="px-2 text-left">Zone</th>
            <th className="px-2 text-left">AI forecast</th>
            <th className="px-2 text-left">Your forecast</th>
            {WINDOW_IDS.map((w) => (
              <th key={w} className="px-2 text-left">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full" style={{ background: WINDOWS[w].color }} />
                  {WINDOWS[w].label}
                </span>
              </th>
            ))}
            <th className="px-2 text-left">Capacity</th>
            <th className="px-2 text-left">Agents can do</th>
          </tr>
        </thead>
        <tbody>
          {(plan.zones ?? []).map((z) => {
            const over = z.capacityUnits > (z.agentCapacityUnits ?? Infinity);
            const val = draft[z.zone] ?? z.managerForecast ?? "";
            const changed = draft[z.zone] !== undefined && String(draft[z.zone]) !== String(z.managerForecast ?? "");
            return (
              <tr key={z.zone}>
                <th scope="row" className="px-2 text-left align-middle">
                  <span className="flex items-center gap-2">
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: color[z.zone] }} />
                    <span className="flex flex-col">
                      <span className="title-4">{z.name}</span>
                      <span className="caption-5 max-w-56 truncate text-muted" title={localities[z.zone]}>
                        {localities[z.zone]}
                      </span>
                    </span>
                  </span>
                </th>
                <td className="px-2">
                  <span className="mono-data">{Math.round(z.aiForecast?.p50 ?? 0)}</span>
                  <span className="caption-5 block text-muted">
                    {Math.round(z.aiForecast?.p10 ?? 0)} to {Math.round(z.aiForecast?.p90 ?? 0)}
                  </span>
                </td>
                <td className="px-2">
                  {editable ? (
                    <form
                      className="flex items-center gap-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const v = String(val).trim() === "" ? null : Number(val);
                        onForecast(z.zone, v).then(() => setDraft((d) => ({ ...d, [z.zone]: undefined })));
                      }}
                    >
                      <Input
                        type="number"
                        min={0}
                        style={{ width: "5.5rem" }}
                        aria-label={`Your forecast for ${z.name}`}
                        placeholder="AI"
                        value={val}
                        onChange={(e) => setDraft((d) => ({ ...d, [z.zone]: e.target.value }))}
                      />
                      {changed ? (
                        <Button size="sm" type="submit" loading={busy === `fc:${z.zone}`}>
                          Use
                        </Button>
                      ) : null}
                    </form>
                  ) : (
                    <span className="mono-data">{z.managerForecast ?? "—"}</span>
                  )}
                </td>
                {WINDOW_IDS.map((w) => {
                  const c = cell(z.zone, w);
                  const closed = c?.status === "BLOCKED";
                  const r = c && c.capacityUnits ? c.reservedUnits / c.capacityUnits : 0;
                  const tone =
                    !c || closed
                      ? "bg-surface-hover text-muted"
                      : r >= 1
                        ? "tone-danger"
                        : r >= 0.8
                          ? "tone-warning"
                          : "tone-success";
                  const text = c ? (closed ? "Closed" : `${c.reservedUnits} / ${c.capacityUnits}`) : "—";
                  return (
                    <td key={w} className="p-0">
                      <button
                        type="button"
                        disabled={!c || !editable}
                        onClick={() => c && onCell({ ...c, zoneName: z.name })}
                        aria-label={`${z.name} ${WINDOWS[w].label}: ${text}. Edit`}
                        className={cx(
                          "heat-cell w-full rounded-lg px-2 py-2 text-left mono-data",
                          tone,
                          editable && c && "press hover:opacity-80",
                        )}
                      >
                        {text}
                      </button>
                    </td>
                  );
                })}
                <td className={cx("px-2 mono-data", over && "text-warning")}>{z.capacityUnits}</td>
                <td className="px-2">
                  <span className="mono-data">{z.agentCapacityUnits ?? "—"}</span>
                  <span className="caption-5 block text-muted">
                    {z.agents ?? 0} agent{z.agents === 1 ? "" : "s"}
                  </span>
                  {over ? (
                    <span className="caption-5 flex items-center gap-1 text-warning">
                      <Ph.Warning size={12} /> Over by {z.capacityUnits - z.agentCapacityUnits}
                    </span>
                  ) : null}
                </td>
              </tr>
            );
          })}
          <tr className="caption-3 text-muted">
            <th className="px-2 text-left">All zones</th>
            <td className="px-2 mono-data">
              {Math.round((plan.zones ?? []).reduce((a, z) => a + (z.aiForecast?.p50 ?? 0), 0))}
            </td>
            <td className="px-2 mono-data">{plan.summary.managerForecastParcels ?? "—"}</td>
            {totals.map((t, i) => (
              <td key={i} className="px-2 mono-data">
                {t.res} / {t.cap}
              </td>
            ))}
            <td className="px-2 mono-data">{plan.summary.capacityUnits}</td>
            <td className="px-2 mono-data">
              {(plan.zones ?? []).reduce((a, z) => a + (z.agentCapacityUnits ?? 0), 0)}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** Plan warnings, most important first; the many small per PIN code shortfalls are folded into one line per window. */
function PlanWarnings({ warnings }) {
  const [all, setAll] = useState(false);
  if (!warnings.length) return null;
  const pins = warnings.filter((w) => w.code === "PIN_SHORT");
  const main = warnings.filter((w) => w.code !== "PIN_SHORT");
  const byWindow = {};
  for (const w of pins) byWindow[w.window] = (byWindow[w.window] ?? 0) + 1;
  const folded = Object.entries(byWindow).map(([w, n]) => ({
    message: `${WINDOWS[w]?.label ?? w}: ${n} PIN code${n === 1 ? " has" : "s have"} fewer units than expected demand`,
  }));
  const rows = all ? [...main, ...pins] : [...main, ...folded];
  return (
    <Card
      title="Things to check"
      actions={
        pins.length ? (
          <Button size="sm" variant="ghost" onClick={() => setAll((x) => !x)}>
            {all ? "Show summary" : "Show every PIN code"}
          </Button>
        ) : null
      }
    >
      <ul className="flex flex-col gap-1">
        {rows.map((w, i) => (
          <li key={i} className="flex items-center gap-2 body-6 text-warning">
            <Ph.Warning size={16} className="shrink-0" /> {w.text ?? w.message ?? words(w.code)}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Which agents cover which zones on the day. Each agent needs at least one zone. */
function Territories({ plan, zones, agents, editable, onSave, busy }) {
  const initial = useMemo(
    () => Object.fromEntries((plan.territories ?? []).map((t) => [t.agentId, t.zones])),
    [plan.territories],
  );
  const [map, setMap] = useState(initial);
  useEffect(() => setMap(initial), [initial]);
  const dirty = JSON.stringify(map) !== JSON.stringify(initial);
  const toggle = (agentId, code) =>
    setMap((m) => {
      const cur = m[agentId] ?? [];
      return { ...m, [agentId]: cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code] };
    });
  const empty = agents.filter((a) => !(map[a.id] ?? []).length);
  const uncovered = zones.filter((z) => !agents.some((a) => (map[a.id] ?? []).includes(z.code)));
  return (
    <Card
      title="Agent zones"
      actions={
        editable ? (
          <>
            {dirty ? (
              <Button size="sm" variant="secondary" onClick={() => setMap(initial)}>
                Reset
              </Button>
            ) : null}
            <Button
              size="sm"
              disabled={!dirty || empty.length > 0}
              disabledReason={empty.length ? "Every agent needs a zone" : "No changes"}
              loading={busy === "terr"}
              onClick={() =>
                onSave(agents.filter((a) => (map[a.id] ?? []).length).map((a) => ({ agentId: a.id, zones: map[a.id] })))
              }
            >
              Save zones
            </Button>
          </>
        ) : null
      }
    >
      <p className="mb-3 body-6 text-muted">
        Each agent delivers only inside their zones, so routes never cross. The AI suggests zones from where demand is;
        change them if you know better.
      </p>
      {agents.length === 0 ? (
        <p className="body-6 text-muted">No agents are on shift that day. Add shifts in Shifts and leave.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {agents.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-2">
              <span className="flex min-w-44 items-center gap-2">
                <Ph.Moped size={16} className="text-muted" />
                <span className="title-4">{a.name}</span>
                <span className="caption-5 text-muted">
                  {a.shift?.join(" to ")} · {a.capacityUnits} units
                </span>
              </span>
              <span className="flex flex-wrap gap-1">
                {zones.map((z) => {
                  const on = (map[a.id] ?? []).includes(z.code);
                  return (
                    <button
                      key={z.code}
                      type="button"
                      disabled={!editable}
                      aria-pressed={on}
                      onClick={() => toggle(a.id, z.code)}
                      className={cx(
                        "press inline-flex items-center gap-1 rounded-full border px-3 py-1 caption-4",
                        on ? "border-transparent text-white" : "border-border text-muted",
                      )}
                      style={on ? { background: z.color } : undefined}
                    >
                      {on ? <Ph.Check size={12} weight="bold" /> : null}
                      {z.name}
                    </button>
                  );
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
      {uncovered.length ? (
        <p className="mt-3 flex items-center gap-2 body-6 text-warning">
          <Ph.Warning size={16} /> No agent covers {uncovered.map((z) => z.name).join(", ")}. Parcels there will wait.
        </p>
      ) : null}
    </Card>
  );
}

/**
 * Slot plan (03 §3), zone based. The AI plans the next day every evening; the manager has one hour to change the
 * forecast, capacity and agent zones, then approve. Without a decision the plan publishes on its own after the hour.
 * Days 2 to 7 are drafts that can be prepared early.
 */
export default function SlotPlanPage() {
  const b = useBranch();
  const { can } = useAuth();
  const toast = useToast();
  const [date, setDate] = useState(addDays(istToday(), 1));
  const q = useApi(b ? `/slot-plans?date=${date}` : null);
  const week = useApi(b ? `/slot-plans/week` : null);
  const [cell, setCell] = useState(null);
  const [cap, setCap] = useState(0);
  const [block, setBlock] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(null);
  useRealtime({}, ["/slot-plans"]);
  if (!b || q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { plan, slots, decision, zones, agents } = q.data;
  const run = async (key, fn, ok) => {
    setBusy(key);
    try {
      const r = await fn();
      if (r?.warning) toast(r.warning, "warning");
      else toast(ok);
      await Promise.all([q.refetch(), week.refetch()]);
      return r;
    } catch (e) {
      toast(e.message, "danger");
      throw e;
    } finally {
      setBusy(null);
    }
  };
  const editable = plan && EDITABLE.includes(plan.status) && can("slot.adjust");
  const canApprove = can("slotPlan.approve");
  const runPlan = () =>
    run(
      "run",
      () => api("/slot-plans/run", { body: { branchId: b.id, date } }),
      plan ? "Plan made again." : "Plan made.",
    ).catch(() => undefined);
  const draft = q.data.isDraft;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Slot plan"
        description="How many parcels each zone can take in each window, and which agents cover which zones. Plan up to 7 days ahead."
        actions={
          canApprove ? (
            <Button variant="secondary" icon={<Ph.Sparkle size={16} />} loading={busy === "run"} onClick={runPlan}>
              {plan ? "Plan this day again" : "Plan this day"}
            </Button>
          ) : null
        }
      />
      {week.data ? <WeekStrip days={week.data.days} value={date} onPick={setDate} /> : null}
      {!plan ? (
        <EmptyState
          icon={<Ph.CalendarBlank size={32} />}
          title={`No plan for ${new Date(`${date}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })} yet`}
          text={
            draft
              ? "Make a draft now to see the forecast and agent zones early. It opens to customers the evening before."
              : "Tomorrow's plan is made automatically at 18:00. You can make it now."
          }
          action={
            canApprove ? (
              <Button onClick={runPlan} loading={busy === "run"}>
                Plan this day
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div
            role="status"
            className={cx(
              "card flex flex-wrap items-center justify-between gap-4 p-4",
              plan.status === "HELD" && "ring-2 ring-warning",
            )}
          >
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip status={plan.status} />
                <Chip tone={plan.source === "FALLBACK" ? "warning" : "ai"}>
                  {plan.source === "FALLBACK"
                    ? "Fallback plan"
                    : plan.source === "AI"
                      ? "Planned by AI"
                      : `Planned by ${words(plan.source).toLowerCase()}`}
                </Chip>
                {draft ? <Chip tone="info">Draft</Chip> : null}
                {plan.approvedAt ? <Chip tone="success">Approved {when(plan.approvedAt)}</Chip> : null}
              </div>
              <p className="body-6 max-w-2xl">
                {plan.status === "HELD" && plan.publishAt
                  ? "Review the forecast, capacity and agent zones. Approve when you are happy; if you do nothing it opens to customers automatically when the timer ends."
                  : plan.status === "PROPOSED" && draft
                    ? plan.approvedAt
                      ? "Draft approved. It opens to customers the evening before the day."
                      : "Draft plan. Change anything until the evening before; it is planned again with fresh numbers then."
                    : plan.status === "PROPOSED"
                      ? "Waiting for your approval before customers can choose windows."
                      : plan.status === "OPEN"
                        ? `Open to customers since ${when(plan.publishedAt)}. You can still change capacity and zones.`
                        : plan.status === "CLOSED"
                          ? "Window choice has closed. Parcels without a choice got the best window."
                          : "This plan was discarded."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {plan.status === "HELD" && plan.publishAt ? (
                <div className="flex flex-col">
                  <span className="caption-3 text-muted">Opens to customers in</span>
                  <Countdown until={plan.publishAt} />
                </div>
              ) : null}
              {["PROPOSED", "HELD"].includes(plan.status) && canApprove && !(draft && plan.approvedAt) ? (
                <Button
                  icon={<Ph.CheckCircle size={16} />}
                  loading={busy === "approve"}
                  onClick={() =>
                    run(
                      "approve",
                      () => api(`/slot-plans/${plan._id}/approve`, { method: "POST" }),
                      draft ? "Draft approved." : "Plan approved and open to customers.",
                    ).catch(() => undefined)
                  }
                >
                  Approve plan
                </Button>
              ) : null}
              {plan.status === "HELD" && can("aiDecision.undo") ? (
                <Button
                  variant="secondary"
                  icon={<Ph.ArrowCounterClockwise size={16} />}
                  loading={busy === "undo"}
                  onClick={() =>
                    run("undo", () => api(`/slot-plans/${plan._id}/undo`, { method: "POST" }), "Plan undone.").catch(
                      () => undefined,
                    )
                  }
                >
                  Undo
                </Button>
              ) : null}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            <KpiTile
              label="Expected parcels"
              value={Math.round(plan.summary.managerForecastParcels ?? plan.summary.forecastParcels)}
              hint={
                plan.summary.managerForecastParcels
                  ? `AI said ${Math.round(plan.summary.forecastParcels)}`
                  : plan.summary.expectedArrivals
                    ? `AI ${Math.round(plan.summary.aiOnlyForecastParcels ?? plan.summary.forecastParcels)} with warehouse's ${plan.summary.expectedArrivals}`
                    : "AI forecast"
              }
            />
            <KpiTile label="Already received" value={plan.summary.receivedParcels} hint="At the warehouse" />
            <KpiTile label="Agents on shift" value={plan.summary.agentsRostered} hint="Rostered automatically" />
            <KpiTile label="Likely absent" value={plan.summary.expectedAbsent.toFixed(1)} hint="AI estimate" />
            <KpiTile label="Capacity units" value={plan.summary.capacityUnits} hint="All zones and windows" />
            <KpiTile
              label="Agent time used"
              value={pct(
                plan.summary.utilisation ??
                  (plan.summary.agentMinutesAvailable
                    ? plan.summary.agentMinutesNeeded / plan.summary.agentMinutesAvailable
                    : null),
              )}
              hint="Of shift minutes"
            />
          </div>
          <PlanWarnings warnings={plan.warnings ?? []} />
          <Card title="Capacity by zone and window">
            <p className="mb-3 body-6 text-muted">
              {editable
                ? "Each cell shows booked of capacity units. Select a cell to change it, or type your own forecast for a zone and capacity is shared again."
                : "Read only."}
            </p>
            <ZoneTable
              plan={plan}
              slots={slots}
              zones={zones}
              editable={editable}
              busy={busy}
              onCell={(c) => {
                setCell(c);
                setCap(c.capacityUnits);
                setBlock(c.status === "BLOCKED");
                setReason("");
              }}
              onForecast={(zone, v) =>
                run(
                  `fc:${zone}`,
                  () => api(`/slot-plans/${plan._id}/zones/${zone}`, { method: "PATCH", body: { managerForecast: v } }),
                  v === null ? "Back to the AI forecast." : "Your forecast is used. Capacity was shared again.",
                ).catch(() => undefined)
              }
            />
          </Card>
          <Territories
            plan={plan}
            zones={zones}
            agents={agents}
            editable={editable}
            busy={busy}
            onSave={(territories) =>
              run(
                "terr",
                () => api(`/slot-plans/${plan._id}/territories`, { method: "PUT", body: { territories } }),
                "Agent zones saved.",
              ).catch(() => undefined)
            }
          />
          {decision ? <AIDecisionCard d={decision} onUndone={() => q.refetch()} /> : null}
          {q.data.history.length > 1 ? (
            <Card title="Plan history">
              <ul className="flex flex-col gap-1">
                {q.data.history.map((h) => (
                  <li key={h._id} className="flex items-center gap-2 body-6">
                    <StatusChip status={h.status} /> {words(h.source)} · {when(h.publishedAt ?? h.createdAt)}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      )}
      <Dialog
        open={!!cell}
        onOpenChange={(o) => !o && setCell(null)}
        title={cell ? `${cell.zoneName} · ${WINDOWS[cell.window].label}` : ""}
        description={
          cell
            ? `${cell.reservedUnits} units are already booked, so capacity cannot go below that. You can go above what the agents can deliver; you will see a warning.`
            : undefined
        }
        footer={
          <Button
            loading={busy === "slot"}
            disabled={!reason.trim()}
            disabledReason="Give a reason"
            onClick={() =>
              run(
                "slot",
                () =>
                  api(`/delivery-slots/${cell._id}`, {
                    method: "PATCH",
                    body: {
                      ...(block !== (cell.status === "BLOCKED") ? { status: block ? "BLOCKED" : "OPEN" } : {}),
                      ...(cap !== cell.capacityUnits ? { capacityUnits: cap } : {}),
                      reason,
                    },
                  }),
                "Capacity saved.",
              )
                .then(() => setCell(null))
                .catch(() => undefined)
            }
          >
            Save
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Capacity units">
            {(f) => (
              <Input
                id={f.id}
                type="number"
                min={cell?.reservedUnits ?? 0}
                value={cap}
                onChange={(e) => setCap(Number(e.target.value))}
              />
            )}
          </Field>
          <Checkbox
            label="Close this window in this zone"
            checked={block}
            onChange={(e) => setBlock(e.target.checked)}
          />
          <Field label="Reason" required>
            {(f) => <Textarea id={f.id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
