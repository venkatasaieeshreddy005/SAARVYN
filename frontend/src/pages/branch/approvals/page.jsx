import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { money, when } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { Dialog, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Id,
  PageHeader,
  PageSkeleton,
  Ph,
  Textarea,
} from "@/components/ui/primitives.jsx";

/**
 * Parcel approvals (manager): parcels the warehouse entered by hand. Approved parcels are received, enter the next plan
 * and the customer is asked to choose a window. Rejected parcels are cancelled.
 */
export default function ApprovalsPage() {
  const toast = useToast();
  const q = useApi("/parcels/approvals");
  const [sel, setSel] = useState(new Set());
  const [reject, setReject] = useState(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(null);
  useRealtime({}, ["/parcels/approvals"]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data.items;
  const decide = async (ids, decision, why) => {
    setBusy(decision);
    try {
      const r = await api("/parcels/approvals", {
        body: { parcelIds: ids, decision, ...(why ? { reason: why } : {}) },
      });
      toast(
        decision === "APPROVE"
          ? `${r.done} parcel${r.done === 1 ? "" : "s"} approved. Customers will be asked to choose a window.`
          : `${r.done} parcel${r.done === 1 ? "" : "s"} rejected.`,
      );
      setSel(new Set());
      setReject(null);
      setReason("");
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Parcel approvals"
        description="Parcels the warehouse entered by hand. Approve them to receive them into planning; the customer is then asked to choose a delivery window."
        actions={
          items.length ? (
            <Button
              icon={<Ph.CheckCircle size={16} />}
              loading={busy === "APPROVE"}
              onClick={() =>
                decide(
                  items.map((x) => x.id),
                  "APPROVE",
                )
              }
            >
              Approve all {items.length}
            </Button>
          ) : null
        }
      />
      {!items.length ? (
        <EmptyState
          icon={<Ph.CheckCircle size={32} />}
          title="Nothing to approve"
          text="New parcels entered at the warehouse appear here."
        />
      ) : (
        <Card
          padded={false}
          title={`${items.length} waiting`}
          actions={
            sel.size ? (
              <>
                <Button size="sm" loading={busy === "APPROVE"} onClick={() => decide([...sel], "APPROVE")}>
                  Approve {sel.size}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setReject([...sel])}>
                  Reject {sel.size}
                </Button>
              </>
            ) : null
          }
        >
          <div className="overflow-auto">
            <table className="w-full min-w-[52rem] text-left">
              <thead className="caption-3 text-muted">
                <tr>
                  <th className="px-4 py-2">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={sel.size === items.length}
                      onChange={(e) => setSel(e.target.checked ? new Set(items.map((x) => x.id)) : new Set())}
                    />
                  </th>
                  <th className="px-4 py-2">Parcel</th>
                  <th className="px-4 py-2">Customer and address</th>
                  <th className="px-4 py-2">Size and payment</th>
                  <th className="px-4 py-2">Entered by</th>
                  <th className="px-4 py-2 text-right">Decision</th>
                </tr>
              </thead>
              <tbody>
                {items.map((x) => (
                  <tr key={x.id} className="border-t border-border body-6">
                    <td className="px-4 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Select ${x.code}`}
                        checked={sel.has(x.id)}
                        onChange={() =>
                          setSel((s) => {
                            const n = new Set(s);
                            if (n.has(x.id)) n.delete(x.id);
                            else n.add(x.id);
                            return n;
                          })
                        }
                      />
                    </td>
                    <td className="px-4 py-2">
                      <Id value={x.code} />
                      <span className="caption-5 block text-muted">{x.partner}</span>
                    </td>
                    <td className="px-4 py-2">
                      {x.customer}
                      <span className="caption-5 block text-muted">{x.address}</span>
                    </td>
                    <td className="px-4 py-2">
                      Class {x.class}
                      <span className="caption-5 block text-muted">
                        {x.codAmountPaise ? `COD ${money(x.codAmountPaise)}` : "Prepaid"}
                      </span>
                    </td>
                    <td className="px-4 py-2">
                      {x.enteredBy}
                      <span className="caption-5 block text-muted">{when(x.at)}</span>
                    </td>
                    <td className="px-4 py-2 text-right">
                      <span className="inline-flex gap-2">
                        <Button size="sm" variant="soft" onClick={() => decide([x.id], "APPROVE")}>
                          Approve
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setReject([x.id])}>
                          Reject
                        </Button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <Dialog
        open={!!reject}
        onOpenChange={(o) => !o && setReject(null)}
        title={reject ? `Reject ${reject.length} parcel${reject.length === 1 ? "" : "s"}?` : ""}
        description="Rejected parcels are cancelled. Say why, so the warehouse can correct and enter them again."
        footer={
          <Button
            variant="danger"
            loading={busy === "REJECT"}
            disabled={!reason.trim()}
            disabledReason="Give a reason"
            onClick={() => decide(reject, "REJECT", reason.trim())}
          >
            Reject
          </Button>
        }
      >
        <Field label="Reason" required>
          {(f) => <Textarea id={f.id} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </Dialog>
    </div>
  );
}
