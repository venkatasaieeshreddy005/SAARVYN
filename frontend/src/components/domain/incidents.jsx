import { INCIDENT_STATUSES, INCIDENT_TYPES, INCIDENT_TYPE_LABEL, SEVERITIES } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { when, words } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { DataTable, col } from "../ui/data-table.jsx";
import { Dialog, Drawer, useToast } from "../ui/overlays.jsx";
import {
  AiChip,
  Button,
  Card,
  Checkbox,
  DefinitionList,
  ErrorState,
  Field,
  Id,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
  StatusChip,
  Textarea,
  Timeline,
} from "../ui/primitives.jsx";
/** Incidents queue (03 §2, §3): type, severity, branch, age, owner; detail with notes, linked parcel, resolve with outcome. */
export function IncidentsView({
  title = "Incidents",
  description = "Exceptions that need a person. The oldest high severity items come first.",
}) {
  const { can } = useAuth();
  const [open, setOpen] = useState(null);
  const [create, setCreate] = useState(false);
  useRealtime({}, ["/incidents"]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={title}
        description={description}
        actions={
          can("incident.create") ? (
            <Button icon={<Ph.Plus size={16} />} onClick={() => setCreate(true)}>
              Report incident
            </Button>
          ) : null
        }
      />
      <DataTable
        endpoint="/incidents"
        searchPlaceholder="Incident ID or parcel ID"
        filters={[
          { key: "status", label: "Status", options: INCIDENT_STATUSES.map((s) => ({ value: s, label: words(s) })) },
          { key: "severity", label: "Severity", options: SEVERITIES.map((s) => ({ value: s, label: words(s) })) },
          {
            key: "type",
            label: "Type",
            options: INCIDENT_TYPES.map((t) => ({ value: t, label: INCIDENT_TYPE_LABEL[t] })),
          },
        ]}
        onRowClick={(r) => setOpen(r._id)}
        columns={[
          col("code", "Incident", (r) => <Id value={r.code} />),
          col("type", "Type", (r) => INCIDENT_TYPE_LABEL[r.type] ?? words(r.type)),
          col("severity", "Severity", (r) => <StatusChip status={r.severity} />, { sort: true }),
          col("status", "Status", (r) => <StatusChip status={r.status} />),
          col("ageHours", "Age", (r) => <span className="mono-data">{r.ageHours ?? 0} h</span>),
          col("ownerName", "Owner", (r) => r.ownerName ?? "Unassigned"),
          col("aiRecommendation", "AI suggests", (r) =>
            r.aiRecommendation ? <span className="caption-5">{r.aiRecommendation.text.slice(0, 60)}</span> : "—",
          ),
        ]}
        empty={{ title: "No incidents", text: "Nothing needs attention. New exceptions appear here as they happen." }}
      />
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title="Incident" width="max-w-2xl">
        {open ? <IncidentDetail id={open} /> : null}
      </Drawer>
      <CreateIncident open={create} onOpenChange={setCreate} />
    </div>
  );
}
function IncidentDetail({ id }) {
  const q = useApi(`/incidents/${id}`);
  const { can, me } = useAuth();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [code, setCode] = useState("");
  const [text, setText] = useState("");
  const [release, setRelease] = useState(true);
  const [busy, setBusy] = useState(false);
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const x = q.data;
  const act = async (fn, ok) => {
    setBusy(true);
    try {
      await fn();
      toast(ok);
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  const open = !["RESOLVED", "CLOSED"].includes(x.status);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Id value={x.code} />
        <StatusChip status={x.severity} />
        <StatusChip status={x.status} />
      </div>
      <DefinitionList
        items={[
          ["Type", INCIDENT_TYPE_LABEL[x.type] ?? x.type],
          ["Parcel", x.parcelCode ?? (x.parcelId ? "Linked" : "—")],
          ["Hold applied", x.holdApplied ? "Yes" : "No"],
          ["Due", when(x.dueAt)],
          ["Opened", when(x.createdAt)],
          ["Owner", x.ownerName ?? "Unassigned"],
        ]}
      />
      {x.aiRecommendation ? (
        <Card>
          <div className="flex items-center gap-2">
            <AiChip />
            <span className="title-4">Recommended action</span>
          </div>
          <p className="mt-2 body-6">{x.aiRecommendation.text}</p>
        </Card>
      ) : null}
      <section>
        <h3 className="title-4 mb-2">Notes</h3>
        <Timeline items={x.notes.map((n) => ({ at: n.at, title: n.byName, text: n.text }))} />
      </section>
      {open && can("incident.resolve") ? (
        <>
          <div className="flex flex-col gap-2">
            <Field label="Add a note">
              {(f) => (
                <Textarea id={f.id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              )}
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={!note.trim()}
                disabledReason="Write a note first"
                loading={busy}
                onClick={() =>
                  act(
                    () => api(`/incidents/${id}`, { method: "PATCH", body: { note } }).then(() => setNote("")),
                    "Note added.",
                  )
                }
              >
                Add note
              </Button>
              {me ? (
                <Button
                  size="sm"
                  variant="ghost"
                  loading={busy}
                  onClick={() =>
                    act(
                      () =>
                        api(`/incidents/${id}`, {
                          method: "PATCH",
                          body: { ownerUserId: me.user.id, status: "IN_PROGRESS" },
                        }),
                      "You own this incident.",
                    )
                  }
                >
                  Take ownership
                </Button>
              ) : null}
            </div>
          </div>
          <Card title="Resolve">
            <div className="flex flex-col gap-3">
              <Field label="Outcome">
                {(f) => (
                  <Select
                    id={f.id}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="Choose an outcome"
                    options={(x.resolutions ?? ["RESOLVED", "NO_ACTION_NEEDED"]).map((r) => ({
                      value: r,
                      label: words(r),
                    }))}
                  />
                )}
              </Field>
              <Field label="What was done">
                {(f) => <Textarea id={f.id} rows={2} value={text} onChange={(e) => setText(e.target.value)} />}
              </Field>
              {x.holdApplied ? (
                <Checkbox
                  label="Release the held parcel"
                  checked={release}
                  onChange={(e) => setRelease(e.target.checked)}
                />
              ) : null}
              <Button
                className="self-start"
                loading={busy}
                disabled={!code || !text.trim()}
                disabledReason="Choose an outcome and describe what was done"
                onClick={() =>
                  act(
                    () => api(`/incidents/${id}/resolve`, { body: { code, text, release: x.holdApplied && release } }),
                    "Incident resolved.",
                  )
                }
              >
                Resolve incident
              </Button>
            </div>
          </Card>
        </>
      ) : x.resolution ? (
        <Card title="Resolution">
          <p className="body-6">
            {words(x.resolution.code)}: {x.resolution.text}
          </p>
        </Card>
      ) : null}
    </div>
  );
}
export function CreateIncident({ open, onOpenChange, parcelId, types = INCIDENT_TYPES }) {
  const toast = useToast();
  const [v, setV] = useState({
    type: "",
    severity: "MEDIUM",
    parcelId: parcelId ?? "",
    note: "",
    hold: false,
  });
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Report an incident"
      footer={
        <Button
          loading={busy}
          disabled={!v.type || !v.note.trim()}
          disabledReason="Choose a type and describe what happened"
          onClick={async () => {
            setBusy(true);
            try {
              const r = await api("/incidents", {
                body: {
                  type: v.type,
                  severity: v.severity,
                  note: v.note,
                  hold: v.hold,
                  ...(v.parcelId ? { parcelId: v.parcelId.trim() } : {}),
                },
              });
              toast(`Incident ${r.code} opened.`);
              onOpenChange(false);
              setV({ type: "", severity: "MEDIUM", parcelId: parcelId ?? "", note: "", hold: false });
            } catch (e) {
              toast(e.message, "danger");
            } finally {
              setBusy(false);
            }
          }}
        >
          Report
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Type" required>
          {(f) => (
            <Select
              id={f.id}
              value={v.type}
              onChange={(e) => setV({ ...v, type: e.target.value })}
              placeholder="Choose a type"
              options={types.map((t) => ({ value: t, label: INCIDENT_TYPE_LABEL[t] }))}
            />
          )}
        </Field>
        <Field label="Severity">
          {(f) => (
            <Select
              id={f.id}
              value={v.severity}
              onChange={(e) => setV({ ...v, severity: e.target.value })}
              options={SEVERITIES.map((s) => ({ value: s, label: words(s) }))}
            />
          )}
        </Field>
        <Field label="Parcel ID">
          {(f) => (
            <Input
              id={f.id}
              className="font-mono"
              value={v.parcelId}
              onChange={(e) => setV({ ...v, parcelId: e.target.value })}
              placeholder="Optional"
            />
          )}
        </Field>
        <Field label="What happened" required>
          {(f) => <Textarea id={f.id} rows={3} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />}
        </Field>
        {v.parcelId ? (
          <Checkbox
            label="Hold the parcel until resolved"
            checked={v.hold}
            onChange={(e) => setV({ ...v, hold: e.target.checked })}
          />
        ) : null}
      </div>
    </Dialog>
  );
}
