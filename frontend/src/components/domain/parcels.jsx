import {
  INCIDENT_TYPES,
  INCIDENT_TYPE_LABEL,
  PARCEL_CLASSES,
  PARCEL_STATUSES,
  PARCEL_STATUS_LABEL,
  WINDOW_IDS,
  WINDOWS,
} from "@saarvyn/shared";
import { Link } from "@/lib/router.jsx";
import { useRouter } from "@/lib/router.jsx";
import { useState } from "react";
import { api, openFile } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { day, money, when, words } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { DataTable, col } from "../ui/data-table.jsx";
import { ConfirmDialog, Dialog, Drawer, Tabs, useToast } from "../ui/overlays.jsx";
import { AIDecisionCard } from "../ui/rich.jsx";
import {
  Button,
  Card,
  Chip,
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
  WindowBadge,
} from "../ui/primitives.jsx";
import { WindowPicker } from "./window-picker.jsx";
/** Parcel search table (admin, branch, support, partner). Row click opens the detail drawer; full page link inside. */
export function ParcelsTable({ base, showBranch = true, exportable = true, extraFilters }) {
  const [open, setOpen] = useState(null);
  useRealtime({}, ["/parcels"]);
  return (
    <>
      <DataTable
        endpoint={`/parcels${extraFilters ? `?${extraFilters}` : ""}`}
        searchPlaceholder="Parcel ID, tracking ID, order ID, phone last 4"
        exportName="parcels"
        exportEndpoint={exportable ? "/parcels/export.csv" : undefined}
        filters={[
          {
            key: "status",
            label: "Status",
            options: PARCEL_STATUSES.map((s) => ({ value: s, label: PARCEL_STATUS_LABEL[s] })),
          },
          {
            key: "window",
            label: "Window",
            options: WINDOW_IDS.map((w) => ({ value: w, label: `${w} ${WINDOWS[w].label}` })),
          },
          ...(showBranch
            ? [
                {
                  key: "branchId",
                  label: "Branch",
                  options: [
                    { value: "HYD-001", label: "Hyderabad" },
                    { value: "BLR-001", label: "Bengaluru" },
                  ],
                },
              ]
            : []),
        ]}
        onRowClick={(r) => setOpen(r.code)}
        columns={[
          col("code", "Parcel ID", (r) => <Id value={r.code} />, { sort: true }),
          col("partnerTrackingId", "Tracking ID", (r) => <span className="mono-data">{r.partnerTrackingId}</span>),
          col("status", "Status", (r) => <StatusChip status={r.status} />, { sort: true }),
          col(
            "deliveryDate",
            "Delivery",
            (r) =>
              r.deliveryDate ? (
                <span className="flex items-center gap-2">
                  {day(r.deliveryDate)} <WindowBadge window={r.window} showLabel={false} />
                </span>
              ) : (
                "—"
              ),
            { sort: true },
          ),
          col("pin", "PIN", (r) => <span className="mono-data">{r.pin}</span>),
          col("class", "Class"),
          col("codAmountPaise", "COD", (r) =>
            r.codAmountPaise ? <span className="mono-data">{money(r.codAmountPaise)}</span> : "—",
          ),
          col("attemptCount", "Attempts"),
        ]}
        empty={{
          title: "No parcels match",
          text: "Change the search or filters. Parcels appear here when a partner sends a manifest.",
        }}
      />
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open ?? "Parcel"} width="max-w-3xl">
        {open ? <ParcelDetail id={open} fullHref={`${base}/${open}`} compact /> : null}
      </Drawer>
    </>
  );
}
const holderText = (h) => (h ? `${words(h.kind)}${h.name ? ` ${h.name}` : ""}` : "—");
/** Parcel detail (03 §2): header, timeline, custody chain, slots, assignments, attempts, incidents, AI decisions, actions. */
export function ParcelDetail({ id, fullHref, compact }) {
  const p = useApi(`/parcels/${encodeURIComponent(id)}`);
  const t = useApi(`/parcels/${encodeURIComponent(id)}/timeline`);
  useRealtime({}, [`/parcels/${encodeURIComponent(id)}`]);
  if (p.isLoading) return <PageSkeleton />;
  if (p.error || !p.data) return <ErrorState error={p.error} onRetry={() => p.refetch()} />;
  const x = p.data;
  const refetch = () => {
    void p.refetch();
    void t.refetch();
  };
  return (
    <div className="flex flex-col gap-6">
      {!compact ? (
        <PageHeader
          title={x.code}
          badge={<StatusChip status={x.status} />}
          description={`${x.partner?.name ?? ""} · ${x.branch?.city ?? ""}`}
          actions={<ParcelActions parcel={x} onDone={refetch} />}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <StatusChip status={x.status} />
            {x.partner ? <span className="caption-4 text-muted">{x.partner.name}</span> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <ParcelActions parcel={x} onDone={refetch} />
            {fullHref ? (
              <Link
                href={fullHref}
                className="press inline-flex h-8 items-center gap-1 rounded-lg border border-border px-3 button-sm hover:bg-surface-hover"
              >
                Open full page <Ph.ArrowRight size={14} />
              </Link>
            ) : null}
          </div>
        </div>
      )}
      <Card>
        <DefinitionList
          items={[
            [
              "Tracking ID",
              <span key="t" className="mono-data">
                {x.partnerTrackingId}
              </span>,
            ],
            [
              "Order ID",
              <span key="o" className="mono-data">
                {x.partnerOrderId}
              </span>,
            ],
            [
              "Delivery",
              x.deliveryDate ? (
                <span key="d" className="flex items-center gap-2">
                  {day(x.deliveryDate)} <WindowBadge window={x.window} />{" "}
                  {x.windowSource ? <Chip>{words(x.windowSource)}</Chip> : null}
                </span>
              ) : (
                "Not scheduled"
              ),
            ],
            ["Promised by", day(x.promisedBy)],
            [
              "Class and weight",
              `${x.class} · ${(x.weightGrams / 1000).toFixed(1)} kg${x.fragile ? " · Fragile" : ""}`,
            ],
            ["COD", x.codAmountPaise ? money(x.codAmountPaise) : "Prepaid"],
            ["Declared value", money(x.declaredValuePaise)],
            [
              "Address",
              x.address
                ? `${x.address.line1}${x.address.line2 ? `, ${x.address.line2}` : ""}, ${x.address.locality ?? ""}, ${x.address.city} ${x.address.pin}`
                : x.pin,
            ],
            [
              "Customer",
              x.customer?.name ? `${x.customer.name}${x.customer.phone ? ` · ${x.customer.phone}` : ""}` : "—",
            ],
            ["Agent", x.agent ? x.agent.firstName : "—"],
            ["Attempts", `${x.attemptCount} · rescheduled ${x.rescheduleCount}`],
            [
              "OTP",
              x.otpState
                ? `${x.otpState.locked ? "Locked" : "Active"} · ${x.otpState.tries} wrong tries · issued ${x.otpState.issuedCount ?? 1}`
                : "Not issued",
            ],
            ...(x.zone
              ? [
                  [
                    "Zone",
                    <span key="z" className="mono-data">
                      {x.zone}
                    </span>,
                  ],
                ]
              : []),
            ...(x.gateInstructions ? [["Gate instructions", x.gateInstructions]] : []),
            ...(x.flags?.length ? [["Flags", x.flags.map((f) => words(f)).join(", ")]] : []),
          ]}
        />
      </Card>
      {t.isLoading ? (
        <PageSkeleton rows={4} />
      ) : t.error || !t.data ? (
        <ErrorState error={t.error} onRetry={() => t.refetch()} />
      ) : (
        <Tabs
          tabs={[
            {
              value: "timeline",
              label: "Timeline",
              content: (
                <Timeline
                  items={t.data.events.map((e) => ({
                    at: e.at,
                    title: e.to ? (PARCEL_STATUS_LABEL[e.to] ?? words(e.to)) : words(e.type.split(".").pop()),
                    text: [e.actor?.name, e.data?.reason ? String(e.data.reason) : null].filter(Boolean).join(" · "),
                  }))}
                />
              ),
            },
            {
              value: "custody",
              label: "Custody",
              content: t.data.custody.length ? (
                <Timeline
                  items={t.data.custody.map((c) => ({
                    at: c.at,
                    title: words(c.kind),
                    text: `${holderText(c.fromHolder)} → ${holderText(c.toHolder)}${c.manual ? " · typed code" : ""}${c.pendingConfirmation ? " · awaiting confirmation" : ""}`,
                    tone: c.pendingConfirmation ? "warning" : undefined,
                  }))}
                />
              ) : (
                <p className="body-6 text-muted">No handovers yet.</p>
              ),
            },
            {
              value: "slots",
              label: "Slots",
              content: (
                <ul className="flex flex-col gap-2">
                  {t.data.reservations.map((r) => (
                    <li key={r._id} className="flex flex-wrap items-center gap-2 body-6">
                      {day(r.date)} <WindowBadge window={r.window} /> <StatusChip status={r.status} />{" "}
                      <Chip>{words(r.source)}</Chip> <span className="caption-5 text-muted">{when(r.createdAt)}</span>
                    </li>
                  ))}
                  {!t.data.reservations.length ? <li className="body-6 text-muted">No reservations.</li> : null}
                </ul>
              ),
            },
            {
              value: "assignments",
              label: "Assignments",
              content: (
                <ul className="flex flex-col gap-2">
                  {t.data.assignments.map((a) => (
                    <li key={a._id} className="flex flex-wrap items-center gap-2 body-6">
                      {a.agent ?? "Agent"} · {day(a.date)} <WindowBadge window={a.window} showLabel={false} />{" "}
                      {a.stopSeq ? `stop ${a.stopSeq}` : ""} <StatusChip status={a.status} />{" "}
                      <Chip tone={a.source === "AI" ? "ai" : "muted"}>{words(a.source)}</Chip>
                    </li>
                  ))}
                  {!t.data.assignments.length ? <li className="body-6 text-muted">Not assigned yet.</li> : null}
                </ul>
              ),
            },
            {
              value: "attempts",
              label: "Attempts",
              content: (
                <ul className="flex flex-col gap-2">
                  {t.data.attempts.map((a, i) => (
                    <li key={a._id} className="card flex flex-col gap-1 p-3">
                      <span className="title-4">
                        Attempt {i + 1}: {a.outcome ? words(a.outcome) : "In progress"}
                        {a.failureReason ? `, ${words(a.failureReason)}` : ""}
                      </span>
                      <span className="caption-5 text-muted">
                        {when(a.finishedAt ?? a.startedAt)} · OTP {a.otpVerified ? "verified" : "not verified"}
                        {a.scanManual ? " · typed code" : ""}
                        {a.codMode ? ` · ${a.codMode}` : ""}
                      </span>
                      {Array.isArray(a.photoKeys) && a.photoKeys.length ? (
                        <div className="flex flex-wrap gap-2">
                          {a.photoKeys.map((k, n) => (
                            <Button
                              key={k}
                              variant="ghost"
                              size="sm"
                              onClick={() => openFile(`/uploads/file?key=${encodeURIComponent(k)}`)}
                            >
                              View proof photo {n + 1}
                            </Button>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  ))}
                  {!t.data.attempts.length ? <li className="body-6 text-muted">No delivery attempts yet.</li> : null}
                </ul>
              ),
            },
            {
              value: "incidents",
              label: "Incidents",
              badge: t.data.incidents.length ? <Chip tone="warning">{t.data.incidents.length}</Chip> : undefined,
              content: (
                <ul className="flex flex-col gap-2">
                  {t.data.incidents.map((n) => (
                    <li key={n._id} className="flex flex-wrap items-center gap-2 body-6">
                      <Id value={n.code} /> {INCIDENT_TYPE_LABEL[n.type] ?? n.type} <StatusChip status={n.severity} />{" "}
                      <StatusChip status={n.status} />
                    </li>
                  ))}
                  {!t.data.incidents.length ? <li className="body-6 text-muted">No incidents.</li> : null}
                </ul>
              ),
            },
            {
              value: "ai",
              label: "AI decisions",
              content: (
                <div className="flex flex-col gap-2">
                  {t.data.decisions.map((d) => (
                    <AIDecisionCard key={d._id ?? d.code} d={d} onUndone={refetch} />
                  ))}
                  {!t.data.decisions.length ? (
                    <p className="body-6 text-muted">No AI decisions touched this parcel.</p>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
const CLOSED = ["DELIVERED", "RTO_HANDED_OVER", "CANCELLED", "LOST"];
/** Actions allowed for the role: correct, hold or release, reissue OTP, reschedule on behalf, mark lost, cancel. */
export function ParcelActions({ parcel, onDone }) {
  const { can, me } = useAuth();
  const bm = me?.role === "BRANCH_MANAGER";
  const toast = useToast();
  const [dlg, setDlg] = useState(null);
  const [reason, setReason] = useState("");
  const [incType, setIncType] = useState("");
  const [weight, setWeight] = useState("");
  const [cls, setCls] = useState("");
  const closed = CLOSED.includes(parcel.status);
  const run = async (fn, ok) => {
    try {
      await fn();
      toast(ok);
      setDlg(null);
      setReason("");
      onDone();
    } catch (e) {
      toast(e.message, "danger");
    }
  };
  const path = `/parcels/${parcel._id}`;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {can("parcel.correct") && !closed ? (
          <Button size="sm" variant="secondary" onClick={() => setDlg("correct")}>
            Correct
          </Button>
        ) : null}
        {can("parcel.hold") && !closed && parcel.status !== "HELD" ? (
          <Button size="sm" variant="secondary" onClick={() => setDlg("hold")}>
            Hold
          </Button>
        ) : null}
        {can("parcel.hold") && parcel.status === "HELD" ? (
          <Button size="sm" variant="secondary" onClick={() => setDlg("release")}>
            Release
          </Button>
        ) : null}
        {can("otp.reissue") && parcel.status === "OUT_FOR_DELIVERY" ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              run(() => api(`${path}/otp/reissue`, { method: "POST" }), "A new code was emailed to the customer.")
            }
          >
            Reissue OTP
          </Button>
        ) : null}
        {can("reschedule") && ["AWAITING_SLOT", "SCHEDULED", "ATTEMPT_FAILED"].includes(parcel.status) ? (
          <Button size="sm" variant="secondary" onClick={() => setDlg("reschedule")}>
            Reschedule
          </Button>
        ) : null}
        {can("parcel.markLost") && !closed ? (
          <Button size="sm" variant="danger" onClick={() => setDlg("lost")}>
            {bm ? "Report lost" : "Mark lost"}
          </Button>
        ) : null}
        {can("parcel.cancel") && !closed ? (
          <Button size="sm" variant="ghost" onClick={() => setDlg("cancel")}>
            Cancel parcel
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" icon={<Ph.Printer size={14} />} onClick={() => openFile(`${path}/label.pdf`)}>
          Label
        </Button>
      </div>
      <Dialog
        open={dlg === "correct"}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Correct parcel details"
        description="Corrections are audited. The partner is told by webhook."
        footer={
          <Button
            disabled={!reason.trim()}
            disabledReason="Give a reason"
            onClick={() =>
              run(
                () =>
                  api(`${path}/correction`, {
                    method: "PATCH",
                    body: {
                      reason,
                      ...(weight ? { weightGrams: Number(weight) } : {}),
                      ...(cls ? { class: cls } : {}),
                    },
                  }),
                "Parcel corrected.",
              )
            }
          >
            Save correction
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Weight in grams">
            {(f) => (
              <Input
                id={f.id}
                inputMode="numeric"
                value={weight}
                onChange={(e) => setWeight(e.target.value.replace(/\D/g, ""))}
                placeholder={String(parcel.weightGrams)}
              />
            )}
          </Field>
          <Field label="Class">
            {(f) => (
              <Select
                id={f.id}
                value={cls}
                onChange={(e) => setCls(e.target.value)}
                placeholder={`Keep ${parcel.class}`}
                options={PARCEL_CLASSES.map((c) => ({ value: c, label: c }))}
              />
            )}
          </Field>
          <Field label="Reason" required>
            {(f) => <Textarea id={f.id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
        </div>
      </Dialog>
      <Dialog
        open={dlg === "hold"}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Hold this parcel"
        description="A held parcel is removed from planning and dispatch until released."
        footer={
          <Button
            disabled={!reason.trim()}
            disabledReason="Give a reason"
            onClick={() =>
              run(
                () => api(`${path}/hold`, { body: { reason, ...(incType ? { incidentType: incType } : {}) } }),
                "Parcel held.",
              )
            }
          >
            Hold parcel
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Reason" required>
            {(f) => <Textarea id={f.id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
          <Field label="Open an incident">
            {(f) => (
              <Select
                id={f.id}
                value={incType}
                onChange={(e) => setIncType(e.target.value)}
                placeholder="No incident"
                options={INCIDENT_TYPES.map((i) => ({ value: i, label: INCIDENT_TYPE_LABEL[i] }))}
              />
            )}
          </Field>
        </div>
      </Dialog>
      <ConfirmDialog
        open={dlg === "release"}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Release this parcel"
        consequence="It returns to the status it had before the hold and is planned again."
        confirmLabel="Release"
        danger={false}
        onConfirm={() => run(() => api(`${path}/release`, { method: "POST" }), "Parcel released.")}
      />
      <ConfirmDialog
        open={dlg === "lost"}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Mark parcel as lost"
        consequence="This closes the parcel, notifies the partner and records a liability entry. It cannot be undone."
        confirmLabel="Mark lost"
        onConfirm={() => run(() => api(`${path}/declare-lost`, { body: { reason } }), "Parcel marked lost.")}
      >
        <Field label="Reason" required>
          {(f) => <Textarea id={f.id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </ConfirmDialog>
      <ConfirmDialog
        open={dlg === "cancel"}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Cancel parcel"
        consequence="The parcel leaves planning and the partner is told. Use this only when the partner asked."
        confirmLabel="Cancel parcel"
        onConfirm={() => run(() => api(`${path}/cancel`, { body: { reason } }), "Parcel cancelled.")}
      >
        <Field label="Reason" required>
          {(f) => <Textarea id={f.id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </ConfirmDialog>
      <Dialog
        open={dlg === "reschedule"}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Reschedule on behalf of the customer"
        wide
      >
        {dlg === "reschedule" ? (
          <RescheduleOnBehalf
            parcel={parcel}
            onDone={() => run(async () => undefined, "Window updated. The customer was emailed.")}
          />
        ) : null}
      </Dialog>
    </>
  );
}
function RescheduleOnBehalf({ parcel, onDone }) {
  const opts = useApi(`/parcels/${parcel._id}/slot-options`);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  if (opts.isLoading) return <PageSkeleton rows={3} />;
  if (opts.error || !opts.data) return <ErrorState error={opts.error} onRetry={() => opts.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <Field label="Reason, as told by the customer" required>
        {(f) => <Input id={f.id} value={reason} onChange={(e) => setReason(e.target.value)} />}
      </Field>
      <WindowPicker
        days={opts.data.days}
        current={{ date: parcel.deliveryDate, window: parcel.window }}
        busy={busy}
        confirmLabel="Save window"
        onConfirm={async (date, window) => {
          if (!reason.trim()) return setErr("Give the reason first.");
          setBusy(true);
          setErr(null);
          try {
            await api(`/parcels/${parcel._id}/${parcel.status === "AWAITING_SLOT" ? "reservation" : "reschedule"}`, {
              body: { date, window, reason },
            });
            onDone();
          } catch (e) {
            setErr(e.message);
          } finally {
            setBusy(false);
          }
        }}
      />
      {err ? (
        <p role="alert" className="body-6 text-danger">
          {err}
        </p>
      ) : null}
    </div>
  );
}
export function ParcelPage({ id }) {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-4">
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        icon={<Ph.ArrowLeft size={16} />}
        onClick={() => router.back()}
      >
        Back
      </Button>
      <ParcelDetail id={decodeURIComponent(id)} />
    </div>
  );
}
