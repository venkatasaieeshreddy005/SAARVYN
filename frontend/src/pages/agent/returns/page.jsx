import { FAILURE_REASONS, FAILURE_REASON_LABEL, RETURN_CONDITIONS } from "@saarvyn/shared";
import { useSearchParams } from "@/lib/router.jsx";
import { Suspense, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { words } from "@/lib/format.js";
import { PhotoInput } from "@/components/domain/photo-input.jsx";
import { Drawer, useToast } from "@/components/ui/overlays.jsx";
import { OtpInput } from "@/components/ui/rich.jsx";
import { ScanBox } from "@/components/ui/scan-box.jsx";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  Id,
  PageSkeleton,
  Ph,
  Select,
  StatusChip,
  Textarea,
  WindowBadge,
  cx,
} from "@/components/ui/primitives.jsx";
function PickupFlow({ p, onDone }) {
  const toast = useToast();
  const [code, setCode] = useState("");
  const [verified, setVerified] = useState(p.codeVerified);
  const [scan, setScan] = useState(null);
  const [cond, setCond] = useState("GOOD");
  const [photos, setPhotos] = useState([]);
  const [fail, setFail] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn, ok) => {
    setBusy(true);
    try {
      await fn();
      toast(ok);
      return true;
    } catch (e) {
      toast(e.message, "danger");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="body-3">
        {p.customer.firstName} · {p.address ? `${p.address.line1}, ${p.address.locality ?? ""} ${p.address.pin}` : ""}
      </p>
      <p className="caption-2 text-muted">
        Reason: {p.reason}
        {p.exchange ? ". Exchange: hand over the new item after pickup." : ""}
      </p>
      <Card title="1 Verify the pickup code">
        {verified ? (
          <Chip tone="success">Code verified</Chip>
        ) : (
          <div className="flex flex-col gap-2">
            <OtpInput value={code} onChange={setCode} label="Pickup code" />
            <Button
              size="lg"
              loading={busy}
              disabled={code.length !== 6}
              disabledReason="Enter 6 digits"
              onClick={() =>
                run(() => api(`/agent/pickups/${p.id}/verify-code`, { body: { code } }), "Code verified.").then(
                  (ok) => ok && setVerified(true),
                )
              }
            >
              Verify code
            </Button>
          </div>
        )}
      </Card>
      {verified ? (
        <Card title="2 Scan and check the item">
          {scan ? (
            <p className="body-4">
              Scanned <span className="font-mono">{scan.code}</span>
            </p>
          ) : (
            <ScanBox onScan={(s) => setScan(s)} label="Scan the return label or type the return ID" />
          )}
          <div className="mt-3 grid grid-cols-3 gap-2">
            {RETURN_CONDITIONS.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={cond === c}
                onClick={() => setCond(c)}
                className={cx(
                  "press min-h-tap rounded-xl border caption-3",
                  cond === c ? "border-accent bg-surface-hover" : "border-border",
                )}
              >
                {words(c)}
              </button>
            ))}
          </div>
          {cond !== "GOOD" ? (
            <div className="mt-3">
              <PhotoInput keys={photos} onChange={setPhotos} label="Photo (required)" large />
            </div>
          ) : null}
          <Button
            size="lg"
            className="mt-3 w-full"
            loading={busy}
            disabled={!scan || (cond !== "GOOD" && !photos.length)}
            disabledReason={!scan ? "Scan the item" : "Add a photo"}
            onClick={() =>
              run(
                () =>
                  api(`/agent/pickups/${p.id}/complete`, {
                    body: { scanCode: scan.code, manual: scan.manual, condition: cond, photoKeys: photos },
                  }),
                "Pickup complete.",
              ).then((ok) => ok && onDone())
            }
          >
            Pickup complete
          </Button>
        </Card>
      ) : null}
      <Card title="Cannot pick up">
        <div className="flex flex-col gap-2">
          <Select
            aria-label="Reason"
            value={fail}
            onChange={(e) => setFail(e.target.value)}
            placeholder="Choose a reason"
            options={FAILURE_REASONS.filter((r) => !["OTP_NOT_AVAILABLE", "PARCEL_DAMAGED"].includes(r)).map((r) => ({
              value: r,
              label: FAILURE_REASON_LABEL[r],
            }))}
          />
          <Field label="Note">
            {(f) => <Textarea id={f.id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
          <Button
            variant="danger"
            size="lg"
            loading={busy}
            disabled={!fail}
            disabledReason="Choose a reason"
            onClick={() =>
              run(
                () => api(`/agent/pickups/${p.id}/fail`, { body: { reason: fail, ...(note ? { note } : {}) } }),
                "Recorded. The customer can pick a new window.",
              ).then((ok) => ok && onDone())
            }
          >
            Record failed pickup
          </Button>
        </div>
      </Card>
    </div>
  );
}
function Returns() {
  const q = useApi("/agent/pickups");
  const openId = useSearchParams().get("open");
  const [open, setOpen] = useState(openId);
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const sel = q.data.items.find((p) => p.id === open);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="heading-5">Return pickups</h1>
      {!q.data.items.length ? (
        <EmptyState
          icon={<Ph.ArrowUDownLeft size={32} />}
          title="No pickups today"
          text="Return pickups assigned to you appear here."
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {q.data.items.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => setOpen(p.id)}
                className="press flex min-h-tap w-full items-center gap-3 rounded-xl border border-border bg-surface p-3 text-left"
              >
                <span className="flex flex-1 flex-col gap-1">
                  <Id value={p.code} />
                  <span className="caption-2 text-muted">
                    {p.customer.firstName} · {p.address?.locality} {p.exchange ? "· exchange" : ""}
                  </span>
                </span>
                <WindowBadge window={p.window} showLabel={false} />
                <StatusChip status={p.status} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Drawer open={!!sel} onOpenChange={(o) => !o && setOpen(null)} title={sel?.code ?? "Pickup"}>
        {sel ? (
          <PickupFlow
            p={sel}
            onDone={() => {
              setOpen(null);
              void q.refetch();
            }}
          />
        ) : null}
      </Drawer>
    </div>
  );
}
export default function AgentReturns() {
  return (
    <Suspense fallback={<PageSkeleton rows={3} />}>
      <Returns />
    </Suspense>
  );
}
