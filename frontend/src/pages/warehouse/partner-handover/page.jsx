import { useState } from "react";
import { openFile } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import { ScanBox, feedback } from "@/components/ui/scan-box.jsx";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  cx,
} from "@/components/ui/primitives.jsx";
/** Partner handover (03 §4): batch RTO and return parcels by partner, scan each, handover sheet PDF, representative name. */
export default function PartnerHandover() {
  const q = useApi("/warehouse/partner-handover");
  const toast = useToast();
  const [sel, setSel] = useState(null);
  const [scanned, setScanned] = useState(new Set());
  const [rep, setRep] = useState("");
  const [recent, setRecent] = useState([]);
  const [busy, setBusy] = useState(false);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const g = q.data.partners.find((p) => p.id === sel);
  const codes = g
    ? [
        ...g.rto.map((r) => ({ code: r.code, alt: r.partnerTrackingId, kind: "RTO" })),
        ...g.returns.map((r) => ({ code: r.code, alt: r.partnerReturnId ?? "", kind: "Return" })),
      ]
    : [];
  const onScan = (s) => {
    const hit = codes.find((c) => c.code === s.code.toUpperCase() || c.alt === s.code);
    if (!hit) {
      feedback(false);
      setRecent((r) => [{ code: s.code, ok: false, text: `Not in the ${g?.name ?? ""} batch` }, ...r].slice(0, 12));
      return;
    }
    feedback(true);
    setScanned((x) => new Set(x).add(hit.code));
    setRecent((r) => [{ code: hit.code, ok: true, text: `${hit.kind} added` }, ...r].slice(0, 12));
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Partner handover"
        description="Give returned and RTO parcels back to the partner. Scan each one, then generate the signed handover sheet."
      />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {q.data.partners.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={sel === p.id}
            onClick={() => {
              setSel(p.id);
              setScanned(new Set());
              setRecent([]);
            }}
            className={cx(
              "press flex min-h-tap flex-col gap-1 rounded-xl border p-4 text-left",
              sel === p.id ? "border-accent bg-surface-hover" : "border-border bg-surface",
            )}
          >
            <span className="title-3">{p.name}</span>
            <span className="body-6">
              {p.rto.length} RTO · {p.returns.length} returns
            </span>
            <Chip tone="info">Simulated partner data</Chip>
          </button>
        ))}
      </div>
      {!g ? (
        <EmptyState
          icon={<Ph.Handshake size={32} />}
          title="Choose a partner"
          text="Pick the partner whose representative is at the dock."
        />
      ) : !codes.length ? (
        <EmptyState title="Nothing to hand over" text={`No RTO or return parcels are waiting for ${g.name}.`} />
      ) : (
        <>
          <Card>
            <p className="heading-3 font-mono" aria-live="polite">
              {scanned.size} of {codes.length}
            </p>
            <div className="mt-3">
              <ScanBox onScan={onScan} recent={recent} requireReason={false} />
            </div>
          </Card>
          <Card title="Batch">
            <ul className="flex flex-col divide-y divide-border">
              {codes.map((c) => (
                <li key={c.code} className="flex items-center gap-3 py-2">
                  {scanned.has(c.code) ? (
                    <Ph.CheckCircle size={20} className="text-success" />
                  ) : (
                    <Ph.Circle size={20} className="text-muted" />
                  )}
                  <span className="mono-data">{c.code}</span>
                  <span className="caption-4 font-mono text-muted">{c.alt}</span>
                  <Chip>{c.kind}</Chip>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <Field label="Partner representative name" required>
                {(f) => <Input id={f.id} value={rep} onChange={(e) => setRep(e.target.value)} />}
              </Field>
              <Button
                size="lg"
                loading={busy}
                disabled={!scanned.size || !rep.trim()}
                disabledReason="Scan parcels and enter the representative name"
                icon={<Ph.FilePdf size={20} />}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await openFile(
                      "/warehouse/partner-handover",
                      `handover-${g.code}-${new Date().toISOString().slice(0, 10)}.pdf`,
                      { body: { partnerId: g.id, codes: [...scanned], representativeName: rep } },
                    );
                    toast(`Handed over ${scanned.size} to ${rep}.`);
                    setScanned(new Set());
                    setRep("");
                    await q.refetch();
                  } catch (e) {
                    toast(e.message, "danger");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Hand over and download sheet
              </Button>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
