import { contactBody } from "@saarvyn/shared";
import { useState } from "react";
import { ApiError, api } from "@/lib/api.js";
import { Button, Checkbox, Field, Input, Ph, Textarea } from "@/components/ui/primitives.jsx";
export function ContactForm() {
  const [v, setV] = useState({ name: "", email: "", company: "", message: "", consent: false });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [fail, setFail] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setFail(null);
    const parsed = contactBody.safeParse({ ...v, consent: v.consent || undefined });
    if (!parsed.success)
      return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
    setErrors({});
    setBusy(true);
    try {
      const r = await api("/public/contact", { body: parsed.data });
      setDone(r.message ?? `Thanks, ${v.name.split(" ")[0]}. We will reply to ${v.email} within one working day.`);
    } catch (err) {
      if (err instanceof ApiError)
        setErrors(Object.fromEntries(Object.entries(err.fieldErrors()).map(([k, m]) => [k, m[0]])));
      setFail(err.message);
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <div role="status" className="card flex items-start gap-3 p-6">
        <Ph.CheckCircle size={24} className="text-success" />
        <p className="body-3">{done}</p>
      </div>
    );
  return (
    <form onSubmit={submit} noValidate className="card flex flex-col gap-4 p-6" aria-label="Contact form">
      {Object.keys(errors).length ? (
        <div role="alert" className="rounded-lg border border-danger p-3 body-6 text-danger">
          Fix the highlighted fields: {Object.keys(errors).join(", ")}.
        </div>
      ) : null}
      <Field label="Name" error={errors.name} required>
        {(f) => (
          <Input
            id={f.id}
            aria-describedby={f.describedBy}
            aria-invalid={f.invalid}
            value={v.name}
            onChange={(e) => setV({ ...v, name: e.target.value })}
            autoComplete="name"
          />
        )}
      </Field>
      <Field label="Work email" error={errors.email} required>
        {(f) => (
          <Input
            id={f.id}
            type="email"
            aria-describedby={f.describedBy}
            aria-invalid={f.invalid}
            value={v.email}
            onChange={(e) => setV({ ...v, email: e.target.value })}
            autoComplete="email"
          />
        )}
      </Field>
      <Field label="Company" error={errors.company}>
        {(f) => (
          <Input
            id={f.id}
            value={v.company}
            onChange={(e) => setV({ ...v, company: e.target.value })}
            autoComplete="organization"
          />
        )}
      </Field>
      <Field label="Message" error={errors.message} required>
        {(f) => (
          <Textarea
            id={f.id}
            aria-describedby={f.describedBy}
            aria-invalid={f.invalid}
            rows={5}
            value={v.message}
            onChange={(e) => setV({ ...v, message: e.target.value })}
          />
        )}
      </Field>
      <div>
        <Checkbox
          label={
            <>
              I agree that SAARVYN may use these details to reply to me, as described in the{" "}
              <a href="/legal/privacy" className="underline">
                privacy notice
              </a>
              .
            </>
          }
          checked={v.consent}
          onChange={(e) => setV({ ...v, consent: e.target.checked })}
        />
        {errors.consent ? <p className="mt-1 caption-4 text-danger">{errors.consent}</p> : null}
      </div>
      {fail ? (
        <p role="alert" className="body-6 text-danger">
          {fail}
        </p>
      ) : null}
      <Button type="submit" loading={busy} className="self-start">
        Send message
      </Button>
    </form>
  );
}
