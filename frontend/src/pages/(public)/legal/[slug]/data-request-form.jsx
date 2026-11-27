import { DATA_REQUEST_TYPES } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { DATA_REQUEST_LABEL } from "@/components/domain/data-request-types.js";
import { OtpInput } from "@/components/ui/rich.jsx";
import { Button, Field, Input, Select, Textarea } from "@/components/ui/primitives.jsx";
/** Public DPDP rights form with identity check by email code (12 §5). */
export function DataRequestForm() {
  const [email, setEmail] = useState("");
  const [type, setType] = useState("ACCESS");
  const [notes, setNotes] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState("form");
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn) => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (step === "done")
    return (
      <div role="status" className="card p-6">
        <p className="title-3">Request received.</p>
        <p className="mt-2 body-6">{msg}</p>
      </div>
    );
  return (
    <section className="card flex flex-col gap-4 p-6" aria-label="Data request form">
      <Field label="Email" required>
        {(f) => (
          <Input
            id={f.id}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={step === "code"}
            autoComplete="email"
          />
        )}
      </Field>
      <Field label="Request">
        {(f) => (
          <Select
            id={f.id}
            value={type}
            onChange={(e) => setType(e.target.value)}
            options={DATA_REQUEST_TYPES.map((t) => ({ value: t, label: DATA_REQUEST_LABEL[t] }))}
            disabled={step === "code"}
          />
        )}
      </Field>
      <Field label="Details" description="For corrections, say what should change.">
        {(f) => (
          <Textarea
            id={f.id}
            aria-describedby={f.describedBy}
            rows={3}
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        )}
      </Field>
      {step === "code" ? (
        <div className="flex flex-col gap-2">
          <p className="body-5">Enter the 6 digit code we emailed to {email}.</p>
          <OtpInput value={code} onChange={setCode} label="Email code" />
        </div>
      ) : null}
      {msg && step === "code" ? <p className="caption-2 text-muted">{msg}</p> : null}
      {err ? (
        <p role="alert" className="body-6 text-danger">
          {err}
        </p>
      ) : null}
      {step === "form" ? (
        <Button
          loading={busy}
          disabled={!email.includes("@")}
          disabledReason="Enter your email"
          className="self-start"
          onClick={() =>
            run(async () => {
              const r = await api("/public/data-requests/code", {
                body: { email },
                idempotent: false,
              });
              setMsg(r.message);
              setStep("code");
            })
          }
        >
          Email me a code
        </Button>
      ) : (
        <Button
          loading={busy}
          disabled={code.length !== 6}
          disabledReason="Enter the 6 digit code"
          className="self-start"
          onClick={() =>
            run(async () => {
              const r = await api("/public/data-requests", {
                body: { email, type, notes, emailCode: code },
              });
              setMsg(
                `Reference ${r.code ?? ""}. We will reply within 30 days${r.dueAt ? `, by ${new Date(r.dueAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })}` : ""}.`,
              );
              setStep("done");
            })
          }
        >
          Submit request
        </Button>
      )}
    </section>
  );
}
