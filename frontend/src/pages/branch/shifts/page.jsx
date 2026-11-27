import { ATTENDANCE_STATUSES, LEAVE_TYPES } from "@saarvyn/shared";
import { useMemo, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { useBranch } from "@/lib/branch.js";
import { addDays, day, istToday, words } from "@/lib/format.js";
import { Dialog, Tabs, useToast } from "@/components/ui/overlays.jsx";
import { AIDecisionCard } from "@/components/ui/rich.jsx";
import {
  Button,
  Chip,
  ErrorState,
  Field,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
  StatusChip,
  Textarea,
} from "@/components/ui/primitives.jsx";
const monday = (d) => {
  const t = new Date(`${d}T00:00:00Z`);
  const wd = (t.getUTCDay() + 6) % 7;
  return addDays(d, -wd);
};
/** Shifts and leave (03 §3): week roster grid, AI-13 shift suggestion, leave decisions, attendance corrections. */
export default function ShiftsPage() {
  const b = useBranch();
  const toast = useToast();
  const [week, setWeek] = useState(monday(istToday()));
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const q = useApi(b ? `/shifts?from=${week}&to=${days[6]}` : null);
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState(null);
  const [suggest, setSuggest] = useState(null);
  if (!b || q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data;
  const current = (agentId, d) => {
    const k = `${agentId}|${d}`;
    if (edits[k]) return edits[k];
    const s = r.shifts.find((x) => x.agentId === agentId && x.date === d && x.status !== "CANCELLED");
    return s ? (s.template === "EVENING" ? "EVENING" : "MORNING") : "OFF";
  };
  const onLeave = (agentId, d) =>
    r.leave.some((l) => l.agentId === agentId && l.status === "APPROVED" && l.from <= d && l.to >= d);
  const save = async () => {
    const shifts = Object.entries(edits).map(([k, v]) => {
      const [agentId, date] = k.split("|");
      return v === "OFF" ? { agentId, date, template: "MORNING", cancel: true } : { agentId, date, template: v };
    });
    setBusy("save");
    await api("/shifts/bulk", { method: "PUT", body: { branchId: b.id, shifts } }).then(
      () => (toast(`${shifts.length} shift changes saved.`), setEdits({}), q.refetch()),
      (e) => toast(e.message, "danger"),
    );
    setBusy(null);
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Shifts and leave"
        description="Morning 08:30 to 18:00, Evening 11:30 to 21:00. Changes save together."
      />
      <Tabs
        tabs={[
          {
            value: "roster",
            label: "Roster",
            content: (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Ph.CaretLeft size={14} />}
                    onClick={() => {
                      setWeek(addDays(week, -7));
                      setEdits({});
                    }}
                  >
                    Previous week
                  </Button>
                  <span className="title-4">Week of {day(week)}</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setWeek(addDays(week, 7));
                      setEdits({});
                    }}
                  >
                    Next week <Ph.CaretRight size={14} />
                  </Button>
                  <span className="flex-1" />
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Ph.Sparkle size={14} />}
                    loading={busy === "suggest"}
                    onClick={async () => {
                      setBusy("suggest");
                      await api("/shifts/suggest", {
                        body: { branchId: b.id, weekStart: week },
                      }).then(setSuggest, (e) => toast(e.message, "danger"));
                      setBusy(null);
                    }}
                  >
                    Suggest shifts
                  </Button>
                  <Button
                    size="sm"
                    disabled={!Object.keys(edits).length}
                    disabledReason="No changes"
                    loading={busy === "save"}
                    onClick={save}
                  >
                    Save {Object.keys(edits).length || ""} changes
                  </Button>
                </div>
                <div className="overflow-auto">
                  <table className="w-full border-separate border-spacing-1">
                    <caption className="sr-only">Roster for the week of {week}</caption>
                    <thead>
                      <tr>
                        <th className="px-2 text-left caption-3 text-muted">Agent</th>
                        {days.map((d) => (
                          <th key={d} className="px-2 text-left caption-3 text-muted">
                            {new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", {
                              weekday: "short",
                              day: "numeric",
                              timeZone: "UTC",
                            })}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {r.agents.map((a) => (
                        <tr key={a.id}>
                          <th scope="row" className="px-2 text-left body-5">
                            {a.name}
                            <span className="block caption-5 font-mono text-muted">{a.code}</span>
                          </th>
                          {days.map((d) => {
                            const v = current(a.id, d);
                            const leave = onLeave(a.id, d);
                            const changed = !!edits[`${a.id}|${d}`];
                            return (
                              <td key={d}>
                                {leave ? (
                                  <Chip tone="warning">Leave</Chip>
                                ) : (
                                  <select
                                    aria-label={`${a.name} on ${d}`}
                                    disabled={d < istToday()}
                                    value={v}
                                    onChange={(e) => setEdits({ ...edits, [`${a.id}|${d}`]: e.target.value })}
                                    className={`w-full rounded-lg border bg-surface px-2 py-1 caption-4 ${changed ? "border-accent" : "border-border"} ${v === "OFF" ? "text-muted" : ""}`}
                                  >
                                    <option value="OFF">Off</option>
                                    <option value="MORNING">Morning</option>
                                    <option value="EVENING">Evening</option>
                                  </select>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ),
          },
          { value: "leave", label: "Leave requests", content: <Leave /> },
          { value: "attendance", label: "Attendance", content: <Attendance /> },
        ]}
      />
      <Dialog
        open={!!suggest}
        onOpenChange={(o) => !o && setSuggest(null)}
        title="AI shift suggestion"
        wide
        footer={
          <Button
            loading={busy === "apply"}
            onClick={async () => {
              setBusy("apply");
              await api(`/shifts/suggest/${suggest.decisionId}/apply`, { method: "POST" }).then(
                () => (
                  toast("Suggestion applied. Undo from AI decisions."),
                  setSuggest(null),
                  setEdits({}),
                  q.refetch()
                ),
                (e) => toast(e.message, "danger"),
              );
              setBusy(null);
            }}
          >
            Apply suggestion
          </Button>
        }
      >
        {suggest ? (
          <div className="flex flex-col gap-3">
            <AIDecisionCard
              d={{
                code: suggest.code,
                capability: "AI-13",
                title: "Shift suggestion",
                explanation: suggest.explanation,
                fallbackUsed: suggest.fallbackUsed,
              }}
              canUndo={false}
            />
            <ul className="flex max-h-80 flex-col gap-1 overflow-auto">
              {suggest.shifts.map((s, i) => (
                <li key={i} className="flex justify-between body-6">
                  <span>{s.agentName ?? s.agentId}</span>
                  <span>{day(s.date)}</span>
                  <span>{words(s.template)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
function Leave() {
  const q = useApi("/leave-requests");
  const toast = useToast();
  const [note, setNote] = useState("");
  if (q.isLoading) return <PageSkeleton rows={3} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const decide = (id, decision) =>
    api(`/leave-requests/${id}/decide`, { body: { decision, ...(note ? { note } : {}) } }).then(
      () => (toast(`Leave ${decision.toLowerCase()}.`), setNote(""), q.refetch()),
      (e) => toast(e.message, "danger"),
    );
  return (
    <div className="flex flex-col gap-3">
      <Field label="Note to the agent (optional)">
        {(f) => <Textarea id={f.id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
      <ul className="flex flex-col divide-y divide-border">
        {q.data.items.map((l) => (
          <li key={l._id} className="flex flex-wrap items-center gap-3 py-3">
            <span className="title-4">{l.agent?.name}</span>
            <span className="body-6">
              {day(l.from)} to {day(l.to)} · {LEAVE_TYPES.includes(l.type) ? words(l.type) : l.type}
            </span>
            <span className="caption-5 text-muted">{l.reason}</span>
            <StatusChip status={l.status} />
            <span className="flex-1" />
            {l.status === "PENDING" ? (
              <span className="flex gap-2">
                <Button size="sm" onClick={() => decide(l._id, "APPROVED")}>
                  Approve
                </Button>
                <Button size="sm" variant="secondary" onClick={() => decide(l._id, "REJECTED")}>
                  Reject
                </Button>
              </span>
            ) : null}
          </li>
        ))}
        {!q.data.items.length ? <li className="py-3 body-6 text-muted">No leave requests.</li> : null}
      </ul>
    </div>
  );
}
function Attendance() {
  const [date, setDate] = useState(istToday());
  const q = useApi(`/attendance?date=${date}`);
  const toast = useToast();
  const [fix, setFix] = useState(null);
  const [reason, setReason] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 body-5">
        Date
        <input
          type="date"
          className="w-auto rounded-lg border border-border bg-surface px-3 py-2"
          value={date}
          max={istToday()}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      {q.isLoading ? (
        <PageSkeleton rows={3} />
      ) : q.error || !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {q.data.items.map((x) => (
            <li key={x.agent.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="title-4">{x.agent.name}</span>
              <span className="caption-4 font-mono text-muted">
                {x.shift ? `${x.shift.start} to ${x.shift.end}` : "Not rostered"}
              </span>
              <span className="mono-data">
                {x.attendance?.checkInAt
                  ? new Date(x.attendance.checkInAt).toLocaleTimeString("en-IN", {
                      timeZone: "Asia/Kolkata",
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: false,
                    })
                  : "—"}
              </span>
              <StatusChip status={x.attendance?.status ?? (x.shift ? "ABSENT" : "OFF")} />
              {x.attendance?.corrected ? <Chip>Corrected</Chip> : null}
              <span className="flex-1" />
              {x.attendance ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setFix({ id: x.attendance._id, name: x.agent.name, status: x.attendance.status });
                    setReason("");
                  }}
                >
                  Correct
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={!!fix}
        onOpenChange={(o) => !o && setFix(null)}
        title={`Correct attendance for ${fix?.name ?? ""}`}
        footer={
          <Button
            disabled={!reason.trim()}
            disabledReason="Give a reason"
            onClick={() =>
              api(`/attendance/${fix.id}`, { method: "PATCH", body: { status: fix.status, reason } }).then(
                () => (toast("Attendance corrected."), setFix(null), q.refetch()),
                (e) => toast(e.message, "danger"),
              )
            }
          >
            Save
          </Button>
        }
      >
        {fix ? (
          <div className="flex flex-col gap-3">
            <Field label="Status">
              {(f) => (
                <Select
                  id={f.id}
                  value={fix.status}
                  onChange={(e) => setFix({ ...fix, status: e.target.value })}
                  options={ATTENDANCE_STATUSES.map((s) => ({ value: s, label: words(s) }))}
                />
              )}
            </Field>
            <Field label="Reason" required>
              {(f) => <Textarea id={f.id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
