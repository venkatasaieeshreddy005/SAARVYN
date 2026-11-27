import { DATA_REQUEST_STATUSES } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { day, when, words } from "@/lib/format.js";
import { DATA_REQUEST_LABEL } from "@/components/domain/data-request-types.js";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { ConfirmDialog, Drawer, useReauth, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Chip,
  DefinitionList,
  Field,
  PageHeader,
  Select,
  StatusChip,
  Textarea,
} from "@/components/ui/primitives.jsx";
export default function DataRequestsPage() {
  const [open, setOpen] = useState(null);
  const [status, setStatus] = useState("");
  const [notes, setNotes] = useState("");
  const [erase, setErase] = useState(false);
  const [key, setKey] = useState(0);
  const toast = useToast();
  const { withReauth, reauthDialog } = useReauth();
  const overdue = (d) => !d.resolvedAt && Date.parse(d.dueAt) < Date.now();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Data requests"
        description="Requests under the Digital Personal Data Protection Act. Each is due within 30 days."
      />
      <DataTable
        key={key}
        endpoint="/data-requests"
        filters={[
          {
            key: "status",
            label: "Status",
            options: DATA_REQUEST_STATUSES.map((s) => ({ value: s, label: words(s) })),
          },
        ]}
        onRowClick={(d) => {
          setOpen(d);
          setStatus(d.status);
          setNotes(d.notes ?? "");
        }}
        columns={[
          col("code", "Request", (d) => <span className="mono-data">{d.code}</span>),
          col("type", "Type", (d) => DATA_REQUEST_LABEL[d.type] ?? d.type),
          col("status", "Status", (d) => <StatusChip status={d.status} />),
          col(
            "dueAt",
            "Due",
            (d) => (
              <span className={overdue(d) ? "text-danger" : ""}>
                {day(d.dueAt.slice(0, 10))}
                {overdue(d) ? " · overdue" : ""}
              </span>
            ),
            { sort: true },
          ),
          col("createdAt", "Received", (d) => when(d.createdAt)),
        ]}
        empty={{ title: "No data requests", text: "Requests from customers and the public form appear here." }}
      />
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open?.code ?? "Request"}>
        {open ? (
          <div className="flex flex-col gap-4">
            <DefinitionList
              items={[
                ["Type", DATA_REQUEST_LABEL[open.type]],
                ["Email", open.email ?? "—"],
                ["Customer", open.customerId ? "Linked account" : "No account found"],
                ["Due", day(open.dueAt.slice(0, 10))],
                ["Received", when(open.createdAt)],
              ]}
            />
            {overdue(open) ? <Chip tone="danger">Overdue</Chip> : null}
            <Field label="Status">
              {(f) => (
                <Select
                  id={f.id}
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  options={DATA_REQUEST_STATUSES.map((s) => ({ value: s, label: words(s) }))}
                />
              )}
            </Field>
            <Field label="Notes">
              {(f) => <Textarea id={f.id} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />}
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() =>
                  api(`/data-requests/${open._id}`, { method: "PATCH", body: { status, notes } }).then(
                    () => (toast("Request updated."), setKey((k) => k + 1), setOpen(null)),
                    (e) => toast(e.message, "danger"),
                  )
                }
              >
                Save
              </Button>
              {open.type === "ERASURE" && open.customerId && !open.resolvedAt ? (
                <Button variant="danger" onClick={() => setErase(true)}>
                  Erase customer data
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </Drawer>
      <ConfirmDialog
        open={erase}
        onOpenChange={setErase}
        title="Erase this customer's personal data"
        consequence="Name becomes Deleted customer, email and phone are replaced with hashed tombstones and addresses are removed except the PIN code. Parcels and ledger keep non personal facts. This cannot be undone. It is blocked while any parcel is still open."
        confirmLabel="Erase data"
        onConfirm={() =>
          withReauth(() => api(`/data-requests/${open._id}/erase`, { method: "POST" })).then(
            () => (toast("Personal data erased."), setKey((k) => k + 1), setOpen(null)),
            (e) => toast(e.message, "danger"),
          )
        }
      />
      {reauthDialog}
    </div>
  );
}
