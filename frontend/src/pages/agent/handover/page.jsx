import { useRouter } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { money } from "@/lib/format.js";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Id,
  PageSkeleton,
  Ph,
  WindowBadge,
} from "@/components/ui/primitives.jsx";
/** Accept handover (03 §5): parcels the warehouse scanned to the agent; accept all or flag one as missing. */
export default function AgentHandover() {
  const q = useApi("/agent/handover");
  const [missing, setMissing] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const router = useRouter();
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data.items;
  if (!items.length)
    return (
      <EmptyState
        icon={<Ph.HandArrowDown size={32} />}
        title="Nothing to accept"
        text="Parcels appear here once the warehouse scans them to you."
      />
    );
  const accept = items.filter((i) => !missing.has(i.id));
  return (
    <div className="flex flex-col gap-4">
      <h1 className="heading-5">Accept {accept.length} parcels</h1>
      <p className="body-4 text-muted">Check each parcel is in your bag. Tap one that is missing.</p>
      <Card padded={false}>
        <ul className="flex flex-col">
          {items.map((i) => (
            <li key={i.id} className="border-t border-border first:border-t-0">
              <button
                type="button"
                aria-pressed={missing.has(i.id)}
                onClick={() =>
                  setMissing((m) => {
                    const n = new Set(m);
                    if (n.has(i.id)) n.delete(i.id);
                    else n.add(i.id);
                    return n;
                  })
                }
                className="flex min-h-tap w-full flex-wrap items-center gap-2 px-4 py-3 text-left"
              >
                {missing.has(i.id) ? (
                  <Ph.XCircle size={24} className="text-danger" />
                ) : (
                  <Ph.CheckCircle size={24} className="text-success" />
                )}
                <Id value={i.code} />
                <WindowBadge window={i.window} showLabel={false} />
                {i.fragile ? <Chip tone="warning">Fragile</Chip> : null}
                {i.codAmountPaise ? <Chip>COD {money(i.codAmountPaise)}</Chip> : null}
                {missing.has(i.id) ? <Chip tone="danger">Missing</Chip> : null}
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <Button
        size="lg"
        className="w-full"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await api("/agent/handover/accept", {
              body: { parcelIds: accept.map((i) => i.id), missing: [...missing] },
            });
            toast(`Accepted ${accept.length} parcels.${missing.size ? ` ${missing.size} reported missing.` : ""}`);
            router.push("/agent");
          } catch (e) {
            toast(e.message, "danger");
          } finally {
            setBusy(false);
          }
        }}
      >
        Accept {accept.length} parcels
      </Button>
    </div>
  );
}
