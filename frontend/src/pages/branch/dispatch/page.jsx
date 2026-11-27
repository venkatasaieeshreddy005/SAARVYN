import { REASSIGN_REASONS, REASSIGN_REASON_LABEL } from "@saarvyn/shared";
import { useMemo, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { useBranch } from "@/lib/branch.js";
import { istToday, money, when } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { Dialog, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Checkbox,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  Id,
  Input,
  KpiTile,
  PageHeader,
  PageSkeleton,
  Ph,
  Progress,
  Select,
  Textarea,
  WindowBadge,
  cx,
} from "@/components/ui/primitives.jsx";

function ZoneDot({ zone, zones }) {
  const z = zones.find((x) => x.code === zone);
  return (
    <span className="inline-flex items-center gap-1 caption-5 text-muted">
      <span className="h-2 w-2 rounded-full" style={{ background: z?.color ?? "var(--muted)" }} />
      {z?.name ?? "No zone"}
    </span>
  );
}

/** Lightest loaded agent on shift whose zones include the parcel's zone (or any agent on shift if none). */
function suggest(columns, zone) {
  const onShift = columns.filter((c) => c.agent.available);
  const inZone = onShift.filter((c) => c.agent.zones?.includes(zone));
  const pool = inZone.length ? inZone : onShift;
  return [...pool].sort((a, b) => a.units / a.capacityUnits - b.units / b.capacityUnits)[0] ?? null;
}

/**
 * Dispatch (03 §3), the simple version: parcels waiting for an agent on the left, one card per agent on the right.
 * The AI assigns everything with one button, keeping each agent inside their zones; the manager moves any parcel with
 * "Move to". Moving a parcel the AI placed asks for a short reason, so the AI can learn from it.
 */
/**
 * Missed parcels: failed deliveries and parcels moved when an agent's shift ended. The customer chooses a new window;
 * then the manager gives each to an agent by hand (the AI suggests one), and the AI orders that agent's route.
 */
function MissedParcels({ date, editable, onAssigned }) {
  const toast = useToast();
  const q = useApi(`/dispatch/missed?date=${date}`);
  const [pick, setPick] = useState({});
  const [busy, setBusy] = useState(null);
  useRealtime({}, ["/dispatch/missed"]);
  if (q.isLoading) return <PageSkeleton rows={2} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { ready, waitingForCustomer } = q.data;
  if (!ready.length && !waitingForCustomer.length) return null;
  const assign = async (row) => {
    const agentId = pick[row.id] ?? row.suggestion?.agentId;
    if (!agentId) return;
    setBusy(row.id);
    try {
      await api("/assignments", { body: { parcelIds: [row.id], agentId } });
      const name = row.agents.find((a) => a.agentId === agentId)?.name ?? "the agent";
      toast(`${row.code} given to ${name}. Their route was optimised again.`);
      await q.refetch();
      onAssigned?.();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  const assignAll = async () => {
    // One request per date and agent (an assignment covers parcels of one date), using any choice the manager made.
    const groups = new Map();
    for (const r of ready) {
      const agentId = pick[r.id] ?? r.suggestion?.agentId;
      if (!agentId) continue;
      const k = `${r.deliveryDate}:${agentId}`;
      if (!groups.has(k)) groups.set(k, { agentId, ids: [] });
      groups.get(k).ids.push(r.id);
    }
    setBusy("all");
    let done = 0;
    const failed = [];
    for (const g of groups.values()) {
      try {
        await api("/assignments", { body: { parcelIds: g.ids, agentId: g.agentId } });
        done += g.ids.length;
      } catch (e) {
        failed.push(e.message);
      }
    }
    toast(
      failed.length
        ? `${done} assigned. Some could not be: ${failed[0]}`
        : `${done} missed parcels assigned. Each agent's route was optimised again.`,
      failed.length ? "danger" : undefined,
    );
    await q.refetch();
    onAssigned?.();
    setBusy(null);
  };
  const assignable = ready.filter((r) => pick[r.id] ?? r.suggestion?.agentId).length;
  return (
    <Card
      title={`Missed parcels (${ready.length} to assign, ${waitingForCustomer.length} waiting for the customer)`}
      padded={false}
      actions={
        editable && assignable ? (
          <Button size="sm" icon={<Ph.Sparkle size={14} />} loading={busy === "all"} onClick={assignAll}>
            Assign all as suggested ({assignable})
          </Button>
        ) : null
      }
    >
      <p className="px-4 pt-1 pb-3 body-6 text-muted">
        Parcels that could not be delivered on their day. The customer chooses a new window by email; then give each one
        to an agent here. The AI suggests the agent with room nearest to it and orders their route after you assign.
        Auto assign leaves these parcels to you.
      </p>
      {ready.length ? (
        <div className="overflow-auto">
          <table className="w-full min-w-[56rem] text-left">
            <thead className="caption-3 text-muted">
              <tr>
                <th className="px-4 py-2">Parcel</th>
                <th className="px-4 py-2">New window</th>
                <th className="px-4 py-2">Why it was missed</th>
                <th className="px-4 py-2">Agent</th>
                <th className="px-4 py-2 text-right" />
              </tr>
            </thead>
            <tbody>
              {ready.map((r) => {
                const chosen = pick[r.id] ?? r.suggestion?.agentId ?? "";
                return (
                  <tr key={r.id} className="border-t border-border body-6 align-top">
                    <td className="px-4 py-2">
                      <Id value={r.code} />
                      <span className="caption-5 block text-muted">
                        {r.customer} · {r.pin} · {r.units} unit{r.units === 1 ? "" : "s"}
                        {r.codAmountPaise ? ` · COD ${money(r.codAmountPaise)}` : ""}
                      </span>
                    </td>
                    <td className="px-4 py-2">
                      {r.deliveryDate} <WindowBadge window={r.window} />
                    </td>
                    <td className="px-4 py-2">
                      {r.reason}
                      {r.times > 1 ? ` (${r.times} times)` : ""}
                      <span className="caption-5 block text-muted">
                        {r.previousAgent ? `Was with ${r.previousAgent}` : ""}
                      </span>
                    </td>
                    <td className="px-4 py-2">
                      <Select
                        aria-label={`Agent for ${r.code}`}
                        style={{ minWidth: "15rem" }}
                        value={chosen}
                        placeholder="Choose agent"
                        disabled={!editable}
                        onChange={(e) => setPick((x) => ({ ...x, [r.id]: e.target.value }))}
                        options={r.agents.map((a) => ({
                          value: a.agentId,
                          label: `${a.name} · ${a.spareUnits} free${a.nearKm !== null ? ` · ${a.nearKm} km` : ""}${a.fits ? "" : " · full"}`,
                        }))}
                      />
                      {r.suggestion ? (
                        <span className="caption-5 mt-1 flex items-center gap-1 text-muted">
                          <Ph.Sparkle size={12} /> AI suggests {r.suggestion.name}: {r.suggestion.why}
                        </span>
                      ) : (
                        <span className="caption-5 mt-1 block text-warning">No agent has room that day</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <Button
                        size="sm"
                        loading={busy === r.id}
                        disabled={!editable || !chosen}
                        disabledReason={!editable ? "Past dates cannot change" : "Choose an agent"}
                        onClick={() => assign(r)}
                      >
                        Assign
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {waitingForCustomer.length ? (
        <div className="border-t border-border px-4 py-3">
          <p className="caption-3 text-muted">Waiting for the customer to choose a new window</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {waitingForCustomer.map((r) => (
              <li key={r.id} className="flex items-center gap-2 rounded-lg border border-border px-2 py-1 caption-4">
                <Id value={r.code} /> {r.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

export default function DispatchPage() {
  const b = useBranch();
  const { can } = useAuth();
  const toast = useToast();
  const [date, setDate] = useState(istToday());
  const q = useApi(b ? `/dispatch/board?date=${date}` : null);
  const [sel, setSel] = useState(new Set());
  const [zoneFilter, setZoneFilter] = useState("");
  const [bulkTo, setBulkTo] = useState("");
  const [move, setMove] = useState(null);
  const [reason, setReason] = useState({ code: "LOCAL_KNOWLEDGE", text: "" });
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(null);
  const [cap, setCap] = useState(null);
  useRealtime({}, ["/dispatch/board"]);
  const board = q.data;
  const waiting = useMemo(
    () => (board?.unassigned ?? []).filter((p) => !zoneFilter || p.zone === zoneFilter),
    [board, zoneFilter],
  );
  if (!b || q.isLoading) return <PageSkeleton />;
  if (q.error || !board) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const zones = board.zones ?? [];
  const editable = can("assignment.create") && date >= istToday();
  const agentOptions = board.columns
    .filter((c) => c.agent.available)
    .map((c) => ({ value: c.agent.id, label: `${c.agent.name} (${c.units}/${c.capacityUnits} units)` }));
  const assignedIds = new Set(board.columns.flatMap((c) => c.parcels.map((p) => p._id)));

  const doMove = async (parcelIds, toAgentId, r) => {
    setBusy("move");
    try {
      const assigned = parcelIds.some((id) => assignedIds.has(id));
      if (!toAgentId) await api("/assignments/unassign", { body: { parcelIds, reason: r } });
      else if (assigned) await api("/assignments/reassign", { body: { parcelIds, toAgentId, reason: r } });
      else await api("/assignments", { body: { parcelIds, agentId: toAgentId } });
      toast(`${parcelIds.length} parcel${parcelIds.length > 1 ? "s" : ""} moved.`);
      setSel(new Set());
      setMove(null);
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  const requestMove = (parcelIds, toAgentId) => {
    if (!parcelIds.some((id) => assignedIds.has(id))) return void doMove(parcelIds, toAgentId);
    setReason({ code: "LOCAL_KNOWLEDGE", text: "" });
    setMove({ parcelIds, toAgentId });
  };
  const autoAssign = async () => {
    setBusy("auto");
    try {
      const r = await api("/dispatch/run", { body: { branchId: b.id, date, mode: "FINAL" } });
      toast(r.explanation ?? `${r.assigned ?? 0} parcels assigned.`);
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  const assignSuggested = async () => {
    const groups = new Map();
    for (const p of waiting) {
      const a = suggest(board.columns, p.zone);
      if (!a) continue;
      if (!groups.has(a.agent.id)) groups.set(a.agent.id, []);
      groups.get(a.agent.id).push(p._id);
    }
    setBusy("suggest");
    try {
      for (const [agentId, parcelIds] of groups) await api("/assignments", { body: { parcelIds, agentId } });
      toast(`${waiting.length} parcels given to the agent of their zone.`);
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  const totalAssigned = board.columns.reduce((a, c) => a + c.parcels.length, 0);
  const late = board.columns.filter((c) => c.workloadWarning).length;
  const toggle = (id) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Dispatch"
        description="Who delivers which parcel today. Each agent stays inside their zones so routes do not cross."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Date">
              {(f) => <Input id={f.id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
            </Field>
            {editable ? (
              <Button icon={<Ph.Sparkle size={16} />} loading={busy === "auto"} onClick={autoAssign}>
                Auto assign with AI
              </Button>
            ) : null}
          </div>
        }
      />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <KpiTile label="Waiting for an agent" value={board.unassigned.length} hint="Scheduled, not assigned" />
        <KpiTile label="Assigned" value={totalAssigned} hint="Across all agents" />
        <KpiTile
          label="Agents on shift"
          value={board.columns.filter((c) => c.agent.available).length}
          hint={`${board.columns.filter((c) => c.agent.checkedIn).length} checked in`}
        />
        <KpiTile
          label="May finish late"
          value={late}
          hint={late ? "Move a few parcels away" : "Everyone finishes in shift"}
        />
      </div>
      <MissedParcels date={date} editable={editable} onAssigned={() => q.refetch()} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card
          title={`Waiting (${board.unassigned.length})`}
          actions={
            editable && waiting.length ? (
              <Button size="sm" variant="secondary" loading={busy === "suggest"} onClick={assignSuggested}>
                Give each to its zone agent
              </Button>
            ) : null
          }
        >
          <div className="mb-3 flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setZoneFilter("")}
              aria-pressed={!zoneFilter}
              className={cx(
                "press rounded-full border px-3 py-1 caption-4",
                !zoneFilter ? "bg-accent text-accent-contrast" : "border-border",
              )}
            >
              All zones
            </button>
            {zones.map((z) => {
              const n = board.unassigned.filter((p) => p.zone === z.code).length;
              return (
                <button
                  key={z.code}
                  type="button"
                  onClick={() => setZoneFilter(z.code)}
                  aria-pressed={zoneFilter === z.code}
                  className={cx(
                    "press inline-flex items-center gap-1 rounded-full border px-3 py-1 caption-4",
                    zoneFilter === z.code ? "border-transparent text-white" : "border-border",
                  )}
                  style={zoneFilter === z.code ? { background: z.color } : undefined}
                >
                  {z.name} <span className="opacity-70">{n}</span>
                </button>
              );
            })}
          </div>
          {waiting.length === 0 ? (
            <EmptyState
              icon={<Ph.CheckCircle size={32} />}
              title="Nothing waiting"
              text="Every scheduled parcel has an agent."
            />
          ) : (
            <>
              {editable ? (
                <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-surface-hover p-2">
                  <Checkbox
                    label={sel.size ? `${sel.size} selected` : "Select all"}
                    checked={sel.size > 0 && waiting.every((p) => sel.has(p._id))}
                    onChange={(e) => setSel(e.target.checked ? new Set(waiting.map((p) => p._id)) : new Set())}
                  />
                  <div className="ml-auto flex items-center gap-2">
                    <Select
                      aria-label="Assign selected to"
                      placeholder="Choose agent"
                      options={agentOptions}
                      value={bulkTo}
                      onChange={(e) => setBulkTo(e.target.value)}
                    />
                    <Button
                      size="sm"
                      disabled={!sel.size || !bulkTo}
                      disabledReason="Select parcels and an agent"
                      loading={busy === "move"}
                      onClick={() => doMove([...sel], bulkTo)}
                    >
                      Assign
                    </Button>
                  </div>
                </div>
              ) : null}
              <ul className="flex max-h-[42rem] flex-col gap-1 overflow-auto">
                {waiting.map((p) => {
                  const s = suggest(board.columns, p.zone);
                  return (
                    <li key={p._id} className="flex items-center gap-3 rounded-xl border border-border p-2">
                      {editable ? (
                        <input
                          type="checkbox"
                          aria-label={`Select ${p.code}`}
                          checked={sel.has(p._id)}
                          onChange={() => toggle(p._id)}
                        />
                      ) : null}
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="flex items-center gap-2">
                          <Id value={p.code} />
                          <WindowBadge window={p.window} showLabel={false} />
                          {p.codAmountPaise ? <Chip tone="warning">COD {money(p.codAmountPaise)}</Chip> : null}
                        </span>
                        <span className="flex items-center gap-2">
                          <ZoneDot zone={p.zone} zones={zones} />
                          <span className="caption-5 text-muted">
                            {p.pin} · {p.units} unit{p.units > 1 ? "s" : ""}
                          </span>
                        </span>
                      </div>
                      {editable && s ? (
                        <Button size="sm" variant="soft" onClick={() => doMove([p._id], s.agent.id)}>
                          To {s.agent.name.split(" ")[0]}
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </Card>
        <div className="grid content-start gap-4 2xl:grid-cols-2">
          {board.columns.map((c) => {
            const expanded = open === c.agent.id;
            return (
              <section
                key={c.agent.id}
                className={cx("card flex flex-col gap-3 p-4", !c.agent.available && "opacity-60")}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-col">
                    <span className="title-3">{c.agent.name}</span>
                    <span className="caption-5 text-muted">
                      {c.agent.vehicle?.type === "VAN" ? "Van" : "Bike"} ·{" "}
                      {c.agent.available ? `${c.agent.shift?.join(" to ")}` : "Not on shift"}
                      {c.agent.checkedIn ? " · checked in" : ""}
                    </span>
                  </div>
                  {c.workloadWarning ? (
                    <Chip tone="warning" icon={<Ph.Warning size={12} />}>
                      May finish late
                    </Chip>
                  ) : c.estimatedFinish ? (
                    <Chip>Done by {when(c.estimatedFinish).split(", ").pop()}</Chip>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-1">
                  {(c.agent.zones ?? []).length ? (
                    c.agent.zones.map((z) => {
                      const zz = zones.find((x) => x.code === z);
                      return (
                        <span
                          key={z}
                          className="rounded-full px-2 py-0.5 caption-4 text-white"
                          style={{ background: zz?.color ?? "var(--muted)" }}
                        >
                          {zz?.name ?? z}
                        </span>
                      );
                    })
                  ) : (
                    <span className="caption-5 text-muted">Zones are set when the AI assigns</span>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2 caption-5 text-muted">
                    <span>
                      Load
                      {c.capacitySetByManager ? <Chip className="ml-1">Set by manager</Chip> : null}
                    </span>
                    <span className="font-mono">
                      {c.units}/{c.capacityUnits} units · {c.stops}/{c.maxStops} stops
                    </span>
                  </div>
                  <Progress
                    value={c.units}
                    max={c.capacityUnits}
                    tone={
                      c.units > c.capacityUnits ? "danger" : c.units / c.capacityUnits > 0.85 ? "warning" : "accent"
                    }
                    label={`${c.agent.name} load`}
                  />
                </div>
                {editable && c.agent.available ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Ph.SlidersHorizontal size={14} />}
                    onClick={() =>
                      setCap({
                        agent: c.agent,
                        units: String(c.capacityUnits),
                        stops: String(c.maxStops),
                        vehicleUnits: c.vehicleCapacityUnits,
                        vehicleStops: c.vehicleMaxStops,
                      })
                    }
                  >
                    Capacity
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => setOpen(expanded ? null : c.agent.id)}>
                  {expanded ? <Ph.CaretUp size={14} /> : <Ph.CaretDown size={14} />}
                  {c.parcels.length} parcels
                </Button>
                {expanded ? (
                  <ul className="flex flex-col gap-1">
                    {[...c.parcels]
                      .sort((x, y) => (x.stopSeq ?? 999) - (y.stopSeq ?? 999))
                      .map((p) => (
                        <li
                          key={p._id}
                          className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-hover px-2 py-2"
                        >
                          <span className="w-6 text-right caption-5 text-muted">{p.stopSeq ?? "·"}</span>
                          <div className="flex min-w-0 flex-1 flex-col">
                            <Id value={p.code} />
                            <ZoneDot zone={p.zone} zones={zones} />
                          </div>
                          <WindowBadge window={p.window} showLabel={false} />
                          {editable && ["SCHEDULED", "ASSIGNED"].includes(p.status) ? (
                            <Select
                              className="basis-full"
                              aria-label={`Move ${p.code} to`}
                              placeholder="Move to"
                              options={[
                                ...agentOptions.filter((o) => o.value !== c.agent.id),
                                { value: "__none", label: "Back to waiting" },
                              ]}
                              value=""
                              onChange={(e) =>
                                e.target.value &&
                                requestMove([p._id], e.target.value === "__none" ? null : e.target.value)
                              }
                            />
                          ) : (
                            <Chip tone={p.status === "DELIVERED" ? "success" : "muted"}>
                              {p.status === "DELIVERED"
                                ? "Delivered"
                                : p.status === "OUT_FOR_DELIVERY"
                                  ? "On the way"
                                  : "Locked"}
                            </Chip>
                          )}
                        </li>
                      ))}
                  </ul>
                ) : null}
              </section>
            );
          })}
        </div>
      </div>
      <Dialog
        open={!!cap}
        onOpenChange={(o) => !o && setCap(null)}
        title={cap ? `Capacity for ${cap.agent.name} on ${date}` : ""}
        description={
          cap
            ? `The vehicle normally takes ${cap.vehicleUnits} units and ${cap.vehicleStops} stops. Any number you set is used as given for this day; the next Auto assign uses it.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="secondary"
              onClick={async () => {
                setBusy("cap");
                try {
                  await api(`/agents/${cap.agent.id}/capacity`, {
                    method: "PUT",
                    body: { date, capacityUnits: null, maxStops: null },
                  });
                  toast("Back to the vehicle's capacity.");
                  setCap(null);
                  await q.refetch();
                } catch (e) {
                  toast(e.message, "danger");
                } finally {
                  setBusy(null);
                }
              }}
            >
              Use vehicle's
            </Button>
            <Button
              loading={busy === "cap"}
              disabled={!(Number(cap?.units) > 0 && Number(cap?.stops) > 0)}
              disabledReason="Enter numbers above zero"
              onClick={async () => {
                setBusy("cap");
                try {
                  await api(`/agents/${cap.agent.id}/capacity`, {
                    method: "PUT",
                    body: { date, capacityUnits: Number(cap.units), maxStops: Number(cap.stops) },
                  });
                  toast(`${cap.agent.name} can take ${cap.units} units and ${cap.stops} stops on ${date}.`);
                  setCap(null);
                  await q.refetch();
                } catch (e) {
                  toast(e.message, "danger");
                } finally {
                  setBusy(null);
                }
              }}
            >
              Save capacity
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="Units (parcel size)">
            {(f) => (
              <Input
                id={f.id}
                type="number"
                min={1}
                value={cap?.units ?? ""}
                onChange={(e) => setCap((x) => ({ ...x, units: e.target.value }))}
              />
            )}
          </Field>
          <Field label="Stops">
            {(f) => (
              <Input
                id={f.id}
                type="number"
                min={1}
                value={cap?.stops ?? ""}
                onChange={(e) => setCap((x) => ({ ...x, stops: e.target.value }))}
              />
            )}
          </Field>
        </div>
        {cap && (Number(cap.units) > cap.vehicleUnits || Number(cap.stops) > cap.vehicleStops) ? (
          <p className="mt-3 flex items-center gap-2 body-6 text-warning">
            <Ph.Warning size={16} /> Above what the vehicle normally takes. It will be used as you set it.
          </p>
        ) : null}
      </Dialog>
      <Dialog
        open={!!move}
        onOpenChange={(o) => !o && setMove(null)}
        title="Why move this parcel?"
        description="A short reason helps the AI plan better next time."
        footer={
          <Button
            loading={busy === "move"}
            onClick={() => doMove(move.parcelIds, move.toAgentId, { code: reason.code, text: reason.text })}
          >
            Move
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Reason">
            {(f) => (
              <Select
                id={f.id}
                options={REASSIGN_REASONS.map((r) => ({ value: r, label: REASSIGN_REASON_LABEL[r] ?? r }))}
                value={reason.code}
                onChange={(e) => setReason((x) => ({ ...x, code: e.target.value }))}
              />
            )}
          </Field>
          <Field label="Note (optional)">
            {(f) => (
              <Textarea
                id={f.id}
                rows={2}
                value={reason.text}
                onChange={(e) => setReason((x) => ({ ...x, text: e.target.value }))}
              />
            )}
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
