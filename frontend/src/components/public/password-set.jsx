import { zPassword } from "@saarvyn/shared";
import { useRouter } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useAuth } from "@/lib/auth.jsx";
import { Button, Field, PasswordInput, Ph, cx } from "../ui/primitives.jsx";
/** Simple strength estimate: length, character classes and repetition. 0 to 4. */
export function strength(pw) {
  if (!pw) return 0;
  let s = 0;
  if (pw.length >= 10) s++;
  if (pw.length >= 14) s++;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (classes >= 3) s++;
  if (classes === 4 && !/(.)\1{2,}/.test(pw)) s++;
  return Math.min(4, s);
}
const LABELS = ["Too short", "Weak", "Fair", "Good", "Strong"];
/** Invite accept and password reset (03 §1): strength meter and rules list. */
export function PasswordSet({ token, mode }) {
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const { acceptSession } = useAuth();
  const router = useRouter();
  const s = strength(pw);
  const rules = [
    ["At least 10 characters", pw.length >= 10],
    ["Not a common password", pw.length > 0 && zPassword.safeParse(pw).success],
    ["Both entries match", pw.length > 0 && pw === confirm],
  ];
  const submit = async (e) => {
    e.preventDefault();
    setErr(null);
    const parsed = zPassword.safeParse(pw);
    if (!parsed.success) return setErr(parsed.error.issues[0].message);
    if (pw !== confirm) return setErr("The two passwords do not match.");
    setBusy(true);
    try {
      if (mode === "invite") {
        const r = await api("/auth/invite/accept", {
          body: { token, password: pw },
          idempotent: false,
        });
        await acceptSession(r);
        router.replace(r.user.home);
      } else {
        await api("/auth/password/reset", { body: { token, password: pw }, idempotent: false });
        setDone(true);
      }
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <div role="status" className="card flex flex-col gap-3 p-6">
        <p className="title-3">Password updated.</p>
        <p className="body-6 text-muted">All your other sessions were signed out.</p>
        <Button onClick={() => router.push("/login")} className="self-start">
          Sign in
        </Button>
      </div>
    );
  return (
    <form onSubmit={submit} noValidate className="card flex flex-col gap-4 p-6">
      <Field label="New password" required>
        {(f) => (
          <PasswordInput id={f.id} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
        )}
      </Field>
      <div aria-live="polite">
        <div className="flex gap-1" aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className={cx(
                "h-1 flex-1 rounded-full",
                i < s ? (s <= 1 ? "bg-danger" : s === 2 ? "bg-warning" : "bg-success") : "bg-surface-hover",
              )}
            />
          ))}
        </div>
        <p className="mt-1 caption-4 text-muted">Strength: {LABELS[s]}</p>
      </div>
      <Field label="Confirm password" required>
        {(f) => (
          <PasswordInput
            id={f.id}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
          />
        )}
      </Field>
      <ul className="flex flex-col gap-1">
        {rules.map(([t, ok]) => (
          <li key={t} className={cx("flex items-center gap-2 caption-2", ok ? "text-success" : "text-muted")}>
            {ok ? <Ph.CheckCircle size={16} /> : <Ph.Circle size={16} />}
            {t}
          </li>
        ))}
      </ul>
      {err ? (
        <p role="alert" className="body-6 text-danger">
          {err}
        </p>
      ) : null}
      <Button type="submit" loading={busy}>
        {mode === "invite" ? "Set password and sign in" : "Update password"}
      </Button>
    </form>
  );
}
