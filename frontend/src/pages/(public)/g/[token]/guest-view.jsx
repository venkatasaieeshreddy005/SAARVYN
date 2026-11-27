import { customerChangeClosed } from "@saarvyn/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { day } from "@/lib/format.js";
import { WindowPicker } from "@/components/domain/window-picker.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Checkbox,
  Chip,
  ErrorState,
  Field,
  Input,
  Mono,
  PageSkeleton,
  StatusChip,
  Textarea,
  Timeline,
  WindowBadge,
  Ph,
} from "@/components/ui/primitives.jsx";
/** Guest parcel page (03 §1 /g/:token): choose or change window, gate instructions, alternate recipient, OTP, combine, claim. */
export function GuestView({ token, returnId }) {
  const path = `/guest/${encodeURIComponent(token)}${returnId ? `?return=${returnId}` : ""}`;
  const q = useQuery({ queryKey: [path], queryFn: () => api(path), retry: false });
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [gate, setGate] = useState(null);
  const [alt, setAlt] = useState({ name: "", relation: "" });
  const [claimMsg, setClaimMsg] = useState(null);
  if (q.isLoading) return <PageSkeleton rows={5} />;
  if (q.error)
    return q.error.status === 401 || q.error.status === 403 || q.error.status === 404 ? (
      <Card>
        <p className="title-3">This link has expired or was replaced.</p>
        <p className="mt-2 body-6 text-muted">Use tracking to get a new link sent to the email on file.</p>
        <a href="/track" className="mt-4 inline-block underline">
          Track a parcel
        </a>
      </Card>
    ) : (
      <ErrorState error={q.error} onRetry={() => q.refetch()} />
    );
  const d = q.data;
  const p = d.parcel;
  const needConsent = !d.consented;
  const reserve = async (date, window, rid) => {
    if (needConsent && !consent) {
      toast("Accept the privacy notice to continue.", "info");
      return;
    }
    setBusy(true);
    try {
      await api(`/guest/${encodeURIComponent(token)}/reservation`, {
        body: { date, window, ...(rid ? { returnId: rid } : {}) },
      });
      toast(rid ? "Pickup window confirmed." : "Window confirmed. We will email you a reminder.");
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
      await q.refetch();
    } finally {
      setBusy(false);
    }
  };
  const savePrefs = async (body) => {
    setBusy(true);
    try {
      const r = await api(`/guest/${encodeURIComponent(token)}/preferences`, {
        body: { ...body, ...(needConsent && consent ? { consent: true } : {}) },
      });
      toast(r.combined ? "Your parcels will come together." : "Saved.");
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <Mono>{p.code}</Mono>
          <StatusChip status={p.status} />
          {d.partnerName ? <span className="caption-4 text-muted">from {d.partnerName}</span> : null}
        </div>
        {p.address ? (
          <p className="mt-2 body-6 text-muted">
            {p.address.line1}, {p.address.locality ? `${p.address.locality}, ` : ""}
            {p.address.city} {p.address.pin}
          </p>
        ) : null}
        {p.deliveryDate ? (
          <p className="mt-2 body-5">
            Delivery on {day(p.deliveryDate)} <WindowBadge window={p.window} />
          </p>
        ) : null}
        {d.autoAssignedNote ? <p className="mt-2 caption-2 text-muted">{d.autoAssignedNote}</p> : null}
      </Card>

      {d.otp ? (
        <Card title="Your delivery code">
          <p className="body-6 text-muted">Share this code with the agent only when you have the parcel in hand.</p>
          <p
            className="mt-3 heading-2 font-mono tracking-widest"
            aria-label={`Delivery code ${d.otp.split("").join(" ")}`}
          >
            {d.otp}
          </p>
          {d.eta ? (
            <p className="mt-2 body-6">
              {d.eta.eta
                ? `Expected around ${new Date(d.eta.eta).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}`
                : `${d.eta.stopsAway ?? "Some"} stops before yours`}
              {p.agent ? `. Agent ${p.agent.firstName}.` : ""}
            </p>
          ) : null}
        </Card>
      ) : null}

      {needConsent && (d.options || d.return) ? (
        <Checkbox
          label={
            <>
              I have read the{" "}
              <a href="/legal/privacy" className="underline">
                privacy notice
              </a>{" "}
              and agree to SAARVYN using my details to deliver this parcel.
            </>
          }
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />
      ) : null}

      {d.options ? (
        <Card title={p.status === "SCHEDULED" ? "Change your window" : "Choose your delivery window"}>
          {customerChangeClosed(p) ? (
            <p className="body-6 text-muted">{customerChangeClosed(p)}</p>
          ) : (
            <WindowPicker
              days={d.options.days}
              current={{ date: p.deliveryDate, window: p.window }}
              onConfirm={(date, w) => reserve(date, w)}
              busy={busy}
            />
          )}
        </Card>
      ) : null}

      {d.return?.options ? (
        <Card title={`Pickup window for return ${d.return.code}`}>
          <WindowPicker
            days={d.return.options.days}
            onConfirm={(date, w) => reserve(date, w, d.return._id)}
            busy={busy}
            confirmLabel="Confirm pickup window"
          />
        </Card>
      ) : null}

      {d.combineCandidates.length ? (
        <Card title="Get your parcels together">
          <p className="body-6">
            You have {d.combineCandidates.length} more parcel{d.combineCandidates.length > 1 ? "s" : ""} arriving at the
            same time: <Mono>{d.combineCandidates.join(", ")}</Mono>
          </p>
          <Button className="mt-3" variant="secondary" loading={busy} onClick={() => savePrefs({ combine: true })}>
            Deliver them together
          </Button>
        </Card>
      ) : null}

      {!["DELIVERED", "CANCELLED", "LOST", "RTO_HANDED_OVER"].includes(p.status) ? (
        <Card title="Delivery instructions">
          <div className="flex flex-col gap-4">
            <Field label="Gate or building instructions">
              {(f) => (
                <Textarea
                  id={f.id}
                  rows={2}
                  maxLength={300}
                  value={gate ?? d.preferences.gateInstructions ?? ""}
                  onChange={(e) => setGate(e.target.value)}
                />
              )}
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Alternate recipient name">
                {(f) => <Input id={f.id} value={alt.name} onChange={(e) => setAlt({ ...alt, name: e.target.value })} />}
              </Field>
              <Field label="Relation">
                {(f) => (
                  <Input
                    id={f.id}
                    value={alt.relation}
                    onChange={(e) => setAlt({ ...alt, relation: e.target.value })}
                    placeholder="Neighbour, security"
                  />
                )}
              </Field>
            </div>
            {d.preferences.alternateRecipients.length ? (
              <p className="caption-4 text-muted">
                Saved: {d.preferences.alternateRecipients.map((a) => `${a.name} (${a.relation})`).join(", ")}
              </p>
            ) : null}
            <Button
              variant="secondary"
              className="self-start"
              loading={busy}
              onClick={() =>
                savePrefs({
                  ...(gate !== null ? { gateInstructions: gate } : {}),
                  ...(alt.name && alt.relation ? { alternateRecipient: alt } : {}),
                })
              }
            >
              Save instructions
            </Button>
          </div>
        </Card>
      ) : null}

      <Card title="History">
        <Timeline
          items={d.timeline.events.filter((e) => e.to).map((e) => ({ at: e.at, title: e.label ?? e.to ?? e.type }))}
        />
      </Card>

      {!d.claimed ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="body-5">Create an account to see all your parcels in one place.</p>
            <Button
              variant="secondary"
              icon={<Ph.UserPlus size={16} />}
              onClick={async () => {
                const r = await api(`/guest/${encodeURIComponent(token)}/claim`, {
                  body: {},
                }).catch((e) => ({ message: e.message }));
                setClaimMsg(r.message);
              }}
            >
              Create an account
            </Button>
          </div>
          {claimMsg ? (
            <p role="status" className="mt-2 caption-2 text-muted">
              {claimMsg}
            </p>
          ) : null}
        </Card>
      ) : (
        <Chip tone="success">Account active. Sign in to see all your parcels.</Chip>
      )}
    </div>
  );
}
