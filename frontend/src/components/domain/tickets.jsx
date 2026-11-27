import { TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUSES, createTicketBody } from "@saarvyn/shared";
import { Link } from "@/lib/router.jsx";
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
  cx,
} from "../ui/primitives.jsx";
/** Tickets queue and conversation (03 §6 support, §3 escalated tickets, §7 partner support, §8 customer help). */
export function TicketsView({ title, description, base, statusFilter, canCreate = true }) {
  const [open, setOpen] = useState(null);
  const [create, setCreate] = useState(false);
  const [key, setKey] = useState(0);
  const { can } = useAuth();
  useRealtime({}, ["/tickets"]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={title}
        description={description}
        actions={
          canCreate && can("ticket.create") ? (
            <Button icon={<Ph.Plus size={16} />} onClick={() => setCreate(true)}>
              New ticket
            </Button>
          ) : null
        }
      />
      <DataTable
        key={key}
        endpoint={`/tickets${statusFilter ? `?status=${statusFilter}` : ""}`}
        searchPlaceholder="Ticket ID, subject or parcel"
        filters={
          statusFilter
            ? undefined
            : [{ key: "status", label: "Status", options: TICKET_STATUSES.map((s) => ({ value: s, label: words(s) })) }]
        }
        onRowClick={(t) => setOpen(t._id)}
        columns={[
          col("code", "Ticket", (t) => <Id value={t.code} />),
          col("subject", "Subject", (t) => (
            <span className="flex flex-col">
              <span className="body-5">{t.subject}</span>
              {t.lastMessage ? <span className="caption-5 text-muted">{t.lastMessage.slice(0, 80)}</span> : null}
            </span>
          )),
          col("category", "Category", (t) => words(t.category)),
          col("priority", "Priority", (t) => (
            <Chip tone={t.priority === "URGENT" || t.priority === "HIGH" ? "danger" : "muted"}>
              {words(t.priority)}
            </Chip>
          )),
          col("status", "Status", (t) => <StatusChip status={t.status} />),
          col(
            "responseDueAt",
            "Reply due",
            (t) => <span className={cx("mono-data", t.overdue && "text-danger")}>{when(t.responseDueAt)}</span>,
            { sort: true },
          ),
        ]}
        empty={{ title: "No tickets", text: "Nothing waiting. New questions appear here as they come in." }}
      />
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title="Ticket" width="max-w-3xl">
        {open ? <TicketDetail id={open} base={base} onChanged={() => setKey((k) => k + 1)} /> : null}
      </Drawer>
      <CreateTicket open={create} onOpenChange={setCreate} onCreated={() => setKey((k) => k + 1)} />
    </div>
  );
}
export function TicketDetail({ id, base, onChanged }) {
  const q = useApi(`/tickets/${id}`);
  const { can, me } = useAuth();
  const toast = useToast();
  const [text, setText] = useState("");
  const [internal, setInternal] = useState(false);
  const [esc, setEsc] = useState(false);
  const [escTo, setEscTo] = useState("BRANCH_MANAGER");
  const [reason, setReason] = useState("");
  const [resolve, setResolve] = useState(false);
  const [outcome, setOutcome] = useState("");
  const [busy, setBusy] = useState(null);
  const [reveal, setReveal] = useState(null);
  const [revealAsk, setRevealAsk] = useState(false);
  const [revealWhy, setRevealWhy] = useState("");
  if (q.isLoading) return <PageSkeleton rows={5} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const t = q.data;
  const staff = can("ticket.handle");
  const open = !["RESOLVED", "CLOSED"].includes(t.status);
  const act = async (k, fn, ok) => {
    setBusy(k);
    try {
      await fn();
      toast(ok);
      await q.refetch();
      onChanged?.();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Id value={t.code} />
        <StatusChip status={t.status} />
        <Chip>{words(t.category)}</Chip>
        <Chip tone={t.priority === "URGENT" || t.priority === "HIGH" ? "danger" : "muted"}>{words(t.priority)}</Chip>
      </div>
      <h2 className="heading-6">{t.subject}</h2>
      {staff && (t.customer || t.parcel) ? (
        <Card>
          <DefinitionList
            items={[
              ...(t.customer
                ? [
                    ["Customer", `${t.customer.name} ${t.customer.code}`],
                    ["Phone", reveal?.phone ?? t.customer.phone],
                    ["Email", reveal?.email ?? t.customer.email],
                  ]
                : []),
              ...(t.parcel
                ? [
                    [
                      "Parcel",
                      <Link key="p" href={`${base}/parcels/${t.parcel.code}`} className="underline font-mono">
                        {t.parcel.code}
                      </Link>,
                    ],
                    ["Parcel status", <StatusChip key="s" status={t.parcel.status} />],
                  ]
                : []),
            ]}
          />
          {t.customer && can("support.revealContact") && !reveal ? (
            <Button
              size="sm"
              variant="ghost"
              className="mt-2"
              icon={<Ph.Eye size={14} />}
              onClick={() => setRevealAsk(true)}
            >
              Reveal contact
            </Button>
          ) : null}
        </Card>
      ) : null}
      <ol className="flex flex-col gap-3" aria-label="Conversation">
        {t.messages.map((m, i) => (
          <li
            key={i}
            className={cx(
              "flex flex-col gap-1 rounded-xl p-3",
              m.internal
                ? "border border-dashed border-warning"
                : m.byKind === "CUSTOMER" || m.byKind === "PARTNER"
                  ? "bg-surface-hover"
                  : "border border-border",
            )}
          >
            <span className="flex items-center gap-2 caption-3">
              {m.byName} <span className="text-muted">{words(m.byKind)}</span>{" "}
              {m.internal ? <Chip tone="warning">Internal note</Chip> : null}
              <span className="ml-auto caption-5 font-mono text-muted">{when(m.at)}</span>
            </span>
            <p className="whitespace-pre-wrap body-6">{m.text}</p>
          </li>
        ))}
      </ol>
      {open ? (
        <div className="flex flex-col gap-2">
          {staff && t.aiSuggestion?.reply ? (
            <Card>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <AiChip label="AI-24" /> <span className="title-4">Suggested reply</span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => setText(t.aiSuggestion.reply)}>
                  Use suggestion
                </Button>
              </div>
              <p className="whitespace-pre-wrap caption-2 text-muted">{t.aiSuggestion.reply}</p>
            </Card>
          ) : null}
          {staff ? (
            <Button
              size="sm"
              variant="ghost"
              className="self-start"
              icon={<Ph.Sparkle size={14} />}
              loading={busy === "ai"}
              onClick={() =>
                act("ai", () => api(`/tickets/${t._id}/ai-suggest`, { method: "POST" }), "New suggestion ready.")
              }
            >
              Refresh suggestion
            </Button>
          ) : null}
          <Field label={me?.role === "CUSTOMER" || me?.role === "PARTNER_USER" ? "Your message" : "Reply"}>
            {(f) => (
              <Textarea id={f.id} rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} />
            )}
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            {staff ? (
              <Checkbox
                label="Internal note, not sent to the customer"
                checked={internal}
                onChange={(e) => setInternal(e.target.checked)}
              />
            ) : null}
            <span className="flex-1" />
            <Button
              loading={busy === "send"}
              disabled={!text.trim()}
              disabledReason="Write a message"
              icon={<Ph.PaperPlaneRight size={16} />}
              onClick={() =>
                act(
                  "send",
                  () =>
                    api(`/tickets/${t._id}/messages`, { body: { text, internal } }).then(() => {
                      setText("");
                      setInternal(false);
                    }),
                  internal ? "Note added." : "Reply sent.",
                )
              }
            >
              {internal ? "Add note" : "Send"}
            </Button>
          </div>
          {staff ? (
            <div className="flex flex-wrap gap-2 border-t border-border pt-3">
              {me?.role === "SUPPORT_EXECUTIVE" ? (
                <Button size="sm" variant="secondary" onClick={() => setEsc(true)}>
                  Escalate
                </Button>
              ) : null}
              <Button size="sm" variant="secondary" onClick={() => setResolve(true)}>
                Resolve
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="body-6 text-muted">This ticket is {words(t.status).toLowerCase()}.</p>
      )}
      {t.timeline?.length ? (
        <Card title="Parcel timeline">
          <Timeline items={t.timeline.map((e) => ({ at: e.at, title: words(e.to ?? e.type) }))} />
        </Card>
      ) : null}
      <Dialog
        open={revealAsk}
        onOpenChange={setRevealAsk}
        title="Reveal full contact details"
        description="Only reveal when you need to call or email the customer. The reason is logged."
        footer={
          <Button
            disabled={!revealWhy.trim()}
            disabledReason="Give a reason"
            onClick={() =>
              api("/support/reveal-contact", {
                body: { customerId: t.customer.id, reason: revealWhy },
              }).then(
                (r) => {
                  setReveal(r);
                  setRevealAsk(false);
                },
                (e) => toast(e.message, "danger"),
              )
            }
          >
            Reveal
          </Button>
        }
      >
        <Field label="Reason" required>
          {(f) => <Textarea id={f.id} rows={2} value={revealWhy} onChange={(e) => setRevealWhy(e.target.value)} />}
        </Field>
      </Dialog>
      <Dialog
        open={esc}
        onOpenChange={setEsc}
        title="Escalate ticket"
        footer={
          <Button
            disabled={!reason.trim()}
            disabledReason="Give a reason"
            loading={busy === "esc"}
            onClick={() =>
              act("esc", () => api(`/tickets/${t._id}/escalate`, { body: { to: escTo, reason } }), "Escalated.").then(
                () => setEsc(false),
              )
            }
          >
            Escalate
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="To">
            {(f) => (
              <Select
                id={f.id}
                value={escTo}
                onChange={(e) => setEscTo(e.target.value)}
                options={[
                  { value: "BRANCH_MANAGER", label: "Branch manager" },
                  { value: "SUPER_ADMIN", label: "Super Admin" },
                ]}
              />
            )}
          </Field>
          <Field label="Reason" required>
            {(f) => <Textarea id={f.id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
        </div>
      </Dialog>
      <Dialog
        open={resolve}
        onOpenChange={setResolve}
        title="Resolve ticket"
        footer={
          <Button
            disabled={!outcome.trim() || !text.trim()}
            disabledReason="Choose an outcome and write the final reply"
            loading={busy === "res"}
            onClick={() =>
              act("res", () => api(`/tickets/${t._id}/resolve`, { body: { outcome, text } }), "Ticket resolved.").then(
                () => {
                  setResolve(false);
                  setText("");
                },
              )
            }
          >
            Resolve
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Outcome">
            {(f) => (
              <Select
                id={f.id}
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
                placeholder="Choose an outcome"
                options={["ANSWERED", "RESCHEDULED", "REDELIVERED", "REFUND_BY_SELLER", "COMPENSATED", "NO_ACTION"].map(
                  (o) => ({ value: o, label: words(o) }),
                )}
              />
            )}
          </Field>
          <Field label="Final reply to the customer">
            {(f) => <Textarea id={f.id} rows={3} value={text} onChange={(e) => setText(e.target.value)} />}
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
export function CreateTicket({ open, onOpenChange, onCreated, parcelId }) {
  const toast = useToast();
  const { me } = useAuth();
  const [v, setV] = useState({ subject: "", message: "", category: "", priority: "", parcelId: parcelId ?? "" });
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New ticket"
      footer={
        <Button
          loading={busy}
          onClick={async () => {
            const p = createTicketBody.safeParse({
              subject: v.subject,
              message: v.message,
              ...(v.category ? { category: v.category } : {}),
              ...(v.priority ? { priority: v.priority } : {}),
              ...(v.parcelId ? { parcelId: v.parcelId.trim() } : {}),
            });
            if (!p.success) return toast(p.error.issues[0].message, "danger");
            setBusy(true);
            try {
              const r = await api("/tickets", { body: p.data });
              toast(`Ticket ${r.code} created. We reply within one working day.`);
              setV({ subject: "", message: "", category: "", priority: "", parcelId: parcelId ?? "" });
              onOpenChange(false);
              onCreated?.();
            } catch (e) {
              toast(e.message, "danger");
            } finally {
              setBusy(false);
            }
          }}
        >
          Create ticket
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Subject" required>
          {(f) => (
            <Input
              id={f.id}
              value={v.subject}
              maxLength={120}
              onChange={(e) => setV({ ...v, subject: e.target.value })}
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
        <Field label="Category">
          {(f) => (
            <Select
              id={f.id}
              value={v.category}
              onChange={(e) => setV({ ...v, category: e.target.value })}
              placeholder="Let AI suggest"
              options={TICKET_CATEGORIES.map((c) => ({ value: c, label: words(c) }))}
            />
          )}
        </Field>
        {me?.role !== "CUSTOMER" ? (
          <Field label="Priority">
            {(f) => (
              <Select
                id={f.id}
                value={v.priority}
                onChange={(e) => setV({ ...v, priority: e.target.value })}
                placeholder="Let AI suggest"
                options={TICKET_PRIORITIES.map((c) => ({ value: c, label: words(c) }))}
              />
            )}
          </Field>
        ) : null}
        <Field label="Message" required>
          {(f) => (
            <Textarea id={f.id} rows={4} value={v.message} onChange={(e) => setV({ ...v, message: e.target.value })} />
          )}
        </Field>
      </div>
    </Dialog>
  );
}
