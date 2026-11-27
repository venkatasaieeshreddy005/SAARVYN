import { useState } from "react";
import { api } from "@/lib/api.js";
import { when, day } from "@/lib/format.js";
import { Button, Field, Input, StatusChip, Timeline, WindowBadge } from "../ui/primitives.jsx";
/** Public tracking (03 §1): code plus last 4 digits of phone or the email. Never shows the OTP. */
export function TrackForm({ compact, initialCode = "" }) {
  const [code, setCode] = useState(initialCode);
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [items, setItems] = useState(null);
  const [linkMsg, setLinkMsg] = useState(null);
  const body = () =>
    contact.includes("@")
      ? { code: code.trim(), email: contact.trim() }
      : { code: code.trim(), phoneLast4: contact.trim() };
  const submit = async (e) => {
    e.preventDefault();
    setErr(null);
    setLinkMsg(null);
    if (code.trim().length < 3) return setErr("Enter the parcel ID or the order ID.");
    if (!/^\d{4}$/.test(contact.trim()) && !contact.includes("@"))
      return setErr("Enter the last 4 digits of the phone number or the full email.");
    setBusy(true);
    try {
      const r = await api("/public/track", { body: body(), idempotent: false });
      setItems(r.items);
    } catch (e2) {
      setItems(null);
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4" aria-label="Track a parcel">
        <Field label="Parcel ID or order ID">
          {(f) => (
            <Input
              id={f.id}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="font-mono"
              placeholder="SAR-HYD-2026-000123"
              autoComplete="off"
            />
          )}
        </Field>
        <Field
          label="Last 4 digits of the phone number, or the email"
          description="We use this to check the parcel is yours."
        >
          {(f) => (
            <Input
              id={f.id}
              aria-describedby={f.describedBy}
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              inputMode={contact.includes("@") ? "email" : "numeric"}
              autoComplete="off"
            />
          )}
        </Field>
        {err ? (
          <p role="alert" className="body-6 text-danger">
            {err}
          </p>
        ) : null}
        <Button type="submit" loading={busy} className="self-start">
          Track parcel
        </Button>
      </form>
      {items?.map((it) => (
        <article key={it.code} className="card flex flex-col gap-4 p-6" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mono-data">{it.code}</span>
            <StatusChip status={it.status} />
            {it.partnerName ? <span className="caption-4 text-muted">from {it.partnerName}</span> : null}
          </div>
          {it.deliveryDate ? (
            <p className="body-5">
              Scheduled for {day(it.deliveryDate)} <WindowBadge window={it.window} />
            </p>
          ) : null}
          {it.attempts.length ? (
            <ul className="flex flex-col gap-1">
              {it.attempts.map((a, i) => (
                <li key={i} className="body-6">
                  Attempt {i + 1}:{" "}
                  {a.outcome === "DELIVERED"
                    ? "Delivered"
                    : `Not delivered${a.reason ? `, ${a.reason.toLowerCase()}` : ""}`}{" "}
                  {a.at ? <span className="text-muted">({when(a.at)})</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {!compact || it.timeline.length < 8 ? (
            <Timeline items={it.timeline.map((t) => ({ at: t.at, title: t.label }))} />
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={async () => {
                const r = await api("/public/track/send-link", {
                  body: body(),
                  idempotent: false,
                }).catch((e3) => ({ message: e3.message }));
                setLinkMsg(r.message);
              }}
            >
              Manage this delivery
            </Button>
            {linkMsg ? (
              <p role="status" className="caption-4 text-muted">
                {linkMsg}
              </p>
            ) : null}
          </div>
        </article>
      ))}
    </div>
  );
}
