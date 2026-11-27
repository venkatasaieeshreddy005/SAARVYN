import { FAILURE_REASONS, FAILURE_REASONS_NEED_PHOTO, FAILURE_REASON_LABEL, WAIT_TIMER_MINUTES } from "@saarvyn/shared";
import { Link } from "@/lib/router.jsx";
import { useRouter } from "@/lib/router.jsx";
import { useEffect, useState } from "react";
import { api } from "@/lib/api.js";
import { attemptRef, runOnline } from "@/lib/actions.js";
import { PhotoInput } from "@/components/domain/photo-input.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import { Button, Card, ErrorState, Field, PageSkeleton, Ph, Textarea, cx } from "@/components/ui/primitives.jsx";
import { useStop } from "../stop-data.js";
/** Cannot deliver (03 §5): reason, wait and call timer for customer unavailable, photo for damaged or no access. */
export default function FailPage({ params }) {
  const { id } = params;
  const { key, q } = useStop(id);
  const toast = useToast();
  const router = useRouter();
  const [reason, setReason] = useState(null);
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState([]);
  const [waitUntil, setWaitUntil] = useState(null);
  const [called, setCalled] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const s = q.data;
  useEffect(() => {
    if (s?.attempt?.waitStartedAt) setWaitUntil(Date.parse(s.attempt.waitStartedAt) + WAIT_TIMER_MINUTES * 60_000);
    if (s?.attempt?.callTappedAt) setCalled(true);
  }, [s]);
  useEffect(() => {
    if (!waitUntil) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [waitUntil]);
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !s) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const ref = attemptRef(key, s.attempt?.id);
  const path = s.attempt ? `/agent/attempts/${s.attempt.id}` : null;
  const left = waitUntil ? Math.max(0, waitUntil - now) : null;
  const needWait = reason === "CUSTOMER_UNAVAILABLE";
  const waitOk = !needWait || (left === 0 && called);
  const needPhoto = !!reason && FAILURE_REASONS_NEED_PHOTO.includes(reason);
  const ready = !!reason && waitOk && (!needPhoto || photos.length > 0) && (reason !== "OTHER" || note.trim());
  const submit = async () => {
    if (!reason || !ref) return;
    const body = { reason, ...(note ? { note } : {}), ...(photos.length ? { photoKeys: photos } : {}) };
    setBusy(true);
    try {
      await runOnline(() => api(`${path}/fail`, { body }));
      toast("Recorded. The customer gets a reschedule link.");
      router.push("/agent");
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  if (!ref)
    return (
      <Card>
        <p className="title-3">Mark arrived first.</p>
        <Link href={`/agent/stop/${key}`} className="mt-2 inline-block underline">
          Back to the stop
        </Link>
      </Card>
    );
  return (
    <div className="flex flex-col gap-4">
      <Link href={`/agent/stop/${key}`} className="flex items-center gap-1 caption-1 text-muted">
        <Ph.ArrowLeft size={16} /> Stop {s.seq}
      </Link>
      <h1 className="heading-5">Cannot deliver</h1>
      <fieldset className="flex flex-col gap-2">
        <legend className="body-5">Reason</legend>
        {FAILURE_REASONS.map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={reason === r}
            onClick={() => setReason(r)}
            className={cx(
              "press min-h-tap rounded-xl border px-4 text-left button-md",
              reason === r ? "border-danger bg-surface-hover" : "border-border",
            )}
          >
            {FAILURE_REASON_LABEL[r]}
          </button>
        ))}
      </fieldset>
      {needWait ? (
        <Card title="Wait and call">
          <p className="body-4">
            Before recording customer unavailable, call the customer and wait {WAIT_TIMER_MINUTES} minutes.
          </p>
          {left === null ? (
            <Button
              size="lg"
              className="mt-3 w-full"
              icon={<Ph.Timer size={20} />}
              disabled={!s.attempt}
              disabledReason="Waiting needs a synced arrival"
              onClick={() =>
                api(`${path}/wait`, { method: "POST" }).then(
                  (r) => setWaitUntil(Date.parse(r.waitUntil)),
                  (e) => toast(e.message, "danger"),
                )
              }
            >
              Start {WAIT_TIMER_MINUTES} minute wait
            </Button>
          ) : (
            <p className="mt-3 heading-3 font-mono" aria-live="polite">
              {left
                ? `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}`
                : "Wait complete"}
            </p>
          )}
          {!called ? (
            <Button
              size="lg"
              variant="secondary"
              className="mt-2 w-full"
              icon={<Ph.Phone size={20} />}
              disabled={!s.attempt}
              disabledReason="Calling needs a synced arrival"
              onClick={() =>
                api(`${path}/call`, { method: "POST" }).then(
                  (r) => {
                    setCalled(true);
                    window.location.href = `tel:${r.phone}`;
                  },
                  (e) => toast(e.message, "danger"),
                )
              }
            >
              Call customer
            </Button>
          ) : (
            <p className="mt-2 body-4 text-success">Call made.</p>
          )}
        </Card>
      ) : null}
      {needPhoto ? <PhotoInput keys={photos} onChange={setPhotos} label="Photo evidence (required)" large /> : null}
      <Field label={reason === "OTHER" ? "What happened (required)" : "Note"}>
        {(f) => <Textarea id={f.id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />}
      </Field>
      <Button
        size="lg"
        variant="danger"
        className="w-full"
        loading={busy}
        disabled={!ready}
        disabledReason={
          !reason
            ? "Choose a reason"
            : !waitOk
              ? "Call and wait first"
              : needPhoto
                ? "Add a photo"
                : "Describe what happened"
        }
        onClick={submit}
      >
        Record not delivered
      </Button>
    </div>
  );
}
