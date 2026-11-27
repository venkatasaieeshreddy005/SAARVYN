import { RETURN_STATUSES, RETURN_STATUS_LABEL } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { day, when } from "@/lib/format.js";
import { DataTable, col } from "../ui/data-table.jsx";
import { ConfirmDialog, Drawer, useToast } from "../ui/overlays.jsx";
import {
  Button,
  DefinitionList,
  ErrorState,
  Field,
  Id,
  PageSkeleton,
  StatusChip,
  Textarea,
  Timeline,
  WindowBadge,
} from "../ui/primitives.jsx";
/** Returns table with detail drawer (03 §2 same pattern as parcels). */
export function ReturnsTable() {
  const [open, setOpen] = useState(null);
  return (
    <>
      <DataTable
        endpoint="/returns"
        searchPlaceholder="Return ID or parcel ID"
        filters={[
          {
            key: "status",
            label: "Status",
            options: RETURN_STATUSES.map((s) => ({ value: s, label: RETURN_STATUS_LABEL[s] })),
          },
        ]}
        onRowClick={(r) => setOpen(r.code)}
        columns={[
          col("code", "Return", (r) => <Id value={r.code} />),
          col("originalParcel", "Original parcel", (r) => (
            <span className="mono-data">{r.originalParcel?.code ?? "—"}</span>
          )),
          col("status", "Status", (r) => <StatusChip status={r.status} />),
          col("reason", "Reason"),
          col("pickupDate", "Pickup", (r) =>
            r.pickupDate ? (
              <span className="flex items-center gap-2">
                {day(r.pickupDate)} <WindowBadge window={r.window} showLabel={false} />
              </span>
            ) : (
              "—"
            ),
          ),
          col("exchangeParcel", "Exchange", (r) =>
            r.exchangeParcel ? <span className="mono-data">{r.exchangeParcel.code}</span> : "—",
          ),
          col("createdAt", "Created", (r) => when(r.createdAt)),
        ]}
        empty={{ title: "No returns", text: "Returns appear here when a partner creates one by API or in the portal." }}
      />
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open ?? "Return"} width="max-w-2xl">
        {open ? <ReturnDetail id={open} /> : null}
      </Drawer>
    </>
  );
}
export function ReturnDetail({ id }) {
  const q = useApi(`/returns/${encodeURIComponent(id)}`);
  const { can } = useAuth();
  const toast = useToast();
  const [cancel, setCancel] = useState(false);
  const [reason, setReason] = useState("");
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <StatusChip status={r.status} />
        {r.partnerReturnId ? <span className="caption-4 font-mono text-muted">{r.partnerReturnId}</span> : null}
      </div>
      <DefinitionList
        items={[
          ["Original parcel", r.originalParcel?.code ?? "—"],
          ["Reason", r.reason],
          ["PIN", r.pin],
          ["Pickup", r.pickupDate ? `${day(r.pickupDate)} ${r.window ?? ""}` : "Not scheduled"],
          ["Pickup code", r.pickupCodeVerified ? "Verified" : "Not verified"],
          ["Attempts", String(r.attemptCount)],
          ["Exchange parcel", r.exchangeParcel?.code ?? "—"],
        ]}
      />
      <Timeline
        items={r.events.map((e) => ({
          at: e.at,
          title: e.to ? (RETURN_STATUS_LABEL[e.to] ?? e.to) : e.type,
          text: e.actor?.name,
        }))}
      />
      {can("return.create") && ["REQUESTED", "AWAITING_SLOT", "SCHEDULED"].includes(r.status) ? (
        <Button variant="ghost" className="self-start" onClick={() => setCancel(true)}>
          Cancel return
        </Button>
      ) : null}
      <ConfirmDialog
        open={cancel}
        onOpenChange={setCancel}
        title="Cancel this return"
        consequence="The pickup is removed and the partner is told."
        confirmLabel="Cancel return"
        onConfirm={async () => {
          try {
            await api(`/returns/${r._id}/cancel`, { body: { reason } });
            toast("Return cancelled.");
            await q.refetch();
          } catch (e) {
            toast(e.message, "danger");
          }
        }}
      >
        <Field label="Reason" required>
          {(f) => <Textarea id={f.id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </ConfirmDialog>
    </div>
  );
}
