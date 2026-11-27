import { Link } from "@/lib/router.jsx";
import { useRouter } from "@/lib/router.jsx";
import { useState } from "react";
import { ApiError, api } from "@/lib/api.js";
import { money } from "@/lib/format.js";
import { attemptRef, runOnline } from "@/lib/actions.js";
import { PhotoInput } from "@/components/domain/photo-input.jsx";
import { OtpInput } from "@/components/ui/rich.jsx";
import { ScanBox, feedback } from "@/components/ui/scan-box.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Chip,
  ErrorState,
  Field,
  Id,
  Input,
  PageSkeleton,
  Ph,
  Select,
  cx,
} from "@/components/ui/primitives.jsx";
import { useStop } from "../stop-data.js";
/** Deliver (03 §5): 1 scan every parcel, 2 COD if due (cash or simulated UPI), 3 OTP from the customer, receiver, optional photo. */
export default function DeliverPage({ params }) {
  const { id } = params;
  const { key, q } = useStop(id);
  const toast = useToast();
  const router = useRouter();
  const [scanned, setScanned] = useState(new Set());
  const [recent, setRecent] = useState([]);
  const [codDone, setCodDone] = useState(false);
  const [mode, setMode] = useState("CASH");
  const [upiRef, setUpiRef] = useState("");
  const [otp, setOtp] = useState("");
  const [receiver, setReceiver] = useState("CUSTOMER");
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  const [otpErr, setOtpErr] = useState(null);
  const [locked, setLocked] = useState(false);
  const [done, setDone] = useState(null);
  const s = q.data;
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !s) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const ref = attemptRef(key, s.attempt?.id);
  if (!ref)
    return (
      <Card>
        <p className="title-3">Mark arrived first.</p>
        <Link href={`/agent/stop/${key}`} className="mt-2 inline-block underline">
          Back to the stop
        </Link>
      </Card>
    );
  const already = new Set([...(s.attempt?.scannedParcelIds ?? []), ...scanned]);
  const allScanned = s.parcels.every((p) => already.has(p.id));
  const codNeeded = s.codDuePaise > 0 && !codDone;
  const step = !allScanned ? 1 : codNeeded ? 2 : 3;
  const path = s.attempt ? `/agent/attempts/${s.attempt.id}` : null;
  const onScan = async (sc) => {
    const body = { code: sc.code, manual: sc.manual, ...(sc.manualReason ? { manualReason: sc.manualReason } : {}) };
    const local = s.parcels.find((p) => p.code === sc.code.toUpperCase());
    try {
      const r = await runOnline(() => api(`${path}/scan`, { body }));
      const hit = r ? s.parcels.find((p) => p.code === r.parcel) : local;
      if (!hit) throw new Error("That code is not for this stop.");
      setScanned((x) => new Set(x).add(hit.id));
      feedback(true);
      setRecent((x) => [{ code: hit.code, ok: true, text: "Scanned" }, ...x]);
    } catch (e) {
      feedback(false);
      setRecent((x) => [{ code: sc.code, ok: false, text: e.message }, ...x]);
    }
  };
  const collect = async () => {
    const body = { mode, amountPaise: s.codDuePaise, ...(mode === "UPI_SIMULATED" ? { upiRef } : {}) };
    setBusy(true);
    try {
      await runOnline(() => api(`${path}/cod`, { body }));
      setCodDone(true);
      toast(`${mode === "CASH" ? "Cash" : "UPI"} ${money(s.codDuePaise)} recorded.`);
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  const verify = async () => {
    const alt = s.customer?.alternateRecipients.find((a) => a.name === receiver);
    const body = {
      otp,
      receiver: alt
        ? { type: "ALTERNATE", name: alt.name }
        : { type: "CUSTOMER", name: s.customer?.firstName ?? "Customer" },
      ...(photos.length ? { photoKeys: photos } : {}),
    };
    setBusy(true);
    setOtpErr(null);
    try {
      const r = await runOnline(() => api(`${path}/verify-otp`, { body }));
      feedback(true);
      setDone({ at: r?.deliveredAt ?? new Date().toISOString(), queued: !r });
    } catch (e) {
      feedback(false);
      if (e instanceof ApiError && e.code === "OTP_LOCKED") setLocked(true);
      setOtpErr(e.message);
      setOtp("");
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <div role="status" className="flex flex-col items-center gap-4 rounded-2xl border border-success p-8 text-center">
        <Ph.CheckCircle size={64} className="text-success" />
        <p className="heading-4">{done.queued ? "Delivered, waiting for sync" : "Delivered"}</p>
        <p className="mono-data">
          {new Date(done.at).toLocaleTimeString("en-IN", {
            timeZone: "Asia/Kolkata",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })}
        </p>
        <Button size="lg" className="w-full" onClick={() => router.push("/agent")}>
          Next stop
        </Button>
      </div>
    );
  return (
    <div className="flex flex-col gap-4">
      <Link href={`/agent/stop/${key}`} className="flex items-center gap-1 caption-1 text-muted">
        <Ph.ArrowLeft size={16} /> Stop {s.seq}
      </Link>
      <ol className="grid grid-cols-3 gap-2" aria-label="Steps">
        {["Scan", "Payment", "OTP"].map((l, i) => (
          <li
            key={l}
            aria-current={step === i + 1 ? "step" : undefined}
            className={cx(
              "rounded-lg border p-2 text-center caption-3",
              step === i + 1
                ? "border-accent"
                : step > i + 1
                  ? "border-success text-success"
                  : "border-border text-muted",
            )}
          >
            {i + 1} {l}
          </li>
        ))}
      </ol>
      <Card title={`Scan ${s.parcels.length} parcel${s.parcels.length > 1 ? "s" : ""}`}>
        <ul className="mb-3 flex flex-col gap-1">
          {s.parcels.map((p) => (
            <li key={p.id} className="flex items-center gap-2">
              {already.has(p.id) ? (
                <Ph.CheckCircle size={20} className="text-success" />
              ) : (
                <Ph.Circle size={20} className="text-muted" />
              )}
              <Id value={p.code} />
            </li>
          ))}
        </ul>
        {!allScanned ? <ScanBox onScan={onScan} recent={recent} /> : null}
      </Card>
      {step >= 2 && s.codDuePaise > 0 ? (
        <Card title={`Collect ${money(s.codDuePaise)}`}>
          {codDone ? (
            <Chip tone="success">Payment recorded</Chip>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-2">
                {["CASH", "UPI_SIMULATED"].map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => setMode(m)}
                    className={cx(
                      "press min-h-tap rounded-xl border button-md",
                      mode === m ? "border-accent bg-surface-hover" : "border-border",
                    )}
                  >
                    {m === "CASH" ? "Cash" : "UPI"}
                  </button>
                ))}
              </div>
              {mode === "UPI_SIMULATED" ? (
                <>
                  <div
                    className="flex flex-col items-center gap-2 rounded-xl border border-border p-4"
                    aria-label="Simulated UPI QR code"
                  >
                    <Ph.QrCode size={120} />
                    <span className="caption-4 text-muted">Simulated UPI. No real payment is taken.</span>
                  </div>
                  <Field label="UPI reference">
                    {(f) => (
                      <Input
                        id={f.id}
                        className="font-mono"
                        value={upiRef}
                        onChange={(e) => setUpiRef(e.target.value)}
                      />
                    )}
                  </Field>
                </>
              ) : (
                <p className="body-4">Count {money(s.codDuePaise)} in cash before you continue.</p>
              )}
              <Button
                size="lg"
                loading={busy}
                disabled={mode === "UPI_SIMULATED" && !upiRef.trim()}
                disabledReason="Enter the UPI reference"
                onClick={collect}
              >
                Payment received
              </Button>
            </div>
          )}
        </Card>
      ) : null}
      {step === 3 ? (
        <Card title="Ask the customer for the code">
          <p className="mb-3 body-6 text-muted">The code was emailed to the customer when you tapped Arrived.</p>
          {locked ? (
            <div role="alert" className="flex flex-col gap-2">
              <p className="title-3 text-danger">The code is locked. Call support for a new one.</p>
              <Link href={`/agent/stop/${key}/fail`} className="underline">
                Record as not delivered
              </Link>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <OtpInput value={otp} onChange={setOtp} invalid={!!otpErr} label="Delivery code" />
              {otpErr ? (
                <p role="alert" className="body-4 text-danger">
                  {otpErr}
                </p>
              ) : null}
              <Field label="Received by">
                {(f) => (
                  <Select
                    id={f.id}
                    value={receiver}
                    onChange={(e) => setReceiver(e.target.value)}
                    options={[
                      { value: "CUSTOMER", label: s.customer?.firstName ?? "Customer" },
                      ...(s.customer?.alternateRecipients ?? []).map((a) => ({
                        value: a.name,
                        label: `${a.name} (${a.relation})`,
                      })),
                    ]}
                  />
                )}
              </Field>
              <PhotoInput keys={photos} onChange={setPhotos} label="Photo (optional)" large />
              <Button
                size="lg"
                loading={busy}
                disabled={otp.length !== 6}
                disabledReason="Enter all 6 digits"
                onClick={verify}
              >
                Confirm delivery
              </Button>
            </div>
          )}
        </Card>
      ) : null}
    </div>
  );
}
