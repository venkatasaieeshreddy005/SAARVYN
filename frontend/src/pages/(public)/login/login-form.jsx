import { useRouter, useSearchParams } from "@/lib/router.jsx";
import { useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api.js";
import { useAuth } from "@/lib/auth.jsx";
import { Dialog, Tabs } from "@/components/ui/overlays.jsx";
import { Button, Field, Input, PasswordInput, Ph } from "@/components/ui/primitives.jsx";
export function LoginForm() {
  const { login, me, loading } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(null);
  const [email, setEmail] = useState("");
  const [magicMsg, setMagicMsg] = useState(null);
  const [forgot, setForgot] = useState(false);
  const [forgotId, setForgotId] = useState("");
  const [forgotMsg, setForgotMsg] = useState(null);
  const go = (u) => {
    const target = next && next.startsWith(u.home) ? next : u.home;
    router.replace(u.mustChangePassword ? "/account?tab=password&required=1" : target);
  };
  useEffect(() => {
    if (!loading && me) go(me.user);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, me]);
  const submit = async (e) => {
    e.preventDefault();
    setErr(null);
    if (!identifier.trim() || !password) return setErr("Enter your username or email and your password.");
    setBusy("login");
    try {
      go(await login(identifier.trim(), password));
    } catch (e2) {
      setErr(e2 instanceof ApiError && e2.code === "ACCOUNT_LOCKED" ? e2.message : e2.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <Tabs
        tabs={[
          {
            value: "password",
            label: "Password",
            content: (
              <form
                onSubmit={submit}
                noValidate
                className="card flex flex-col gap-4 p-6"
                aria-label="Sign in with password"
              >
                <Field label="Username or email" required>
                  {(f) => (
                    <Input
                      id={f.id}
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                    />
                  )}
                </Field>
                <Field label="Password" required>
                  {(f) => (
                    <PasswordInput
                      id={f.id}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                    />
                  )}
                </Field>
                {err ? (
                  <p role="alert" className="body-6 text-danger">
                    {err}
                  </p>
                ) : null}
                <Button type="submit" loading={busy === "login"}>
                  Sign in
                </Button>
                <button
                  type="button"
                  className="self-start caption-1 text-muted underline"
                  onClick={() => setForgot(true)}
                >
                  Forgot password
                </button>
              </form>
            ),
          },
          {
            value: "magic",
            label: "Email link",
            content: (
              <form
                className="card flex flex-col gap-4 p-6"
                aria-label="Email me a sign in link"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy("magic");
                  const r = await api("/auth/magic-link", {
                    body: { email },
                    idempotent: false,
                  }).catch((e2) => ({ message: e2.message }));
                  setMagicMsg(r.message);
                  setBusy(null);
                }}
              >
                <p className="body-6 text-muted">
                  For customers. We email a link that signs you in once and expires in 15 minutes.
                </p>
                <Field label="Email" required>
                  {(f) => (
                    <Input
                      id={f.id}
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoComplete="email"
                    />
                  )}
                </Field>
                <Button
                  type="submit"
                  loading={busy === "magic"}
                  disabled={!email.includes("@")}
                  disabledReason="Enter your email first"
                >
                  Email me a sign in link
                </Button>
                {magicMsg ? (
                  <p role="status" className="body-6">
                    {magicMsg}
                  </p>
                ) : null}
              </form>
            ),
          },
        ]}
      />
      <Dialog
        open={forgot}
        onOpenChange={(o) => {
          setForgot(o);
          setForgotMsg(null);
        }}
        title="Reset your password"
        description="Enter your username or email. If an account exists we will email a reset link."
        footer={
          <Button
            loading={busy === "forgot"}
            onClick={async () => {
              setBusy("forgot");
              const r = await api("/auth/password/forgot", {
                body: { identifier: forgotId },
                idempotent: false,
              }).catch((e2) => ({ message: e2.message }));
              setForgotMsg(r?.message ?? "If an account exists, a reset link is on its way.");
              setBusy(null);
            }}
            disabled={forgotId.trim().length < 2}
            disabledReason="Enter your username or email"
          >
            Send reset link
          </Button>
        }
      >
        <Field label="Username or email">
          {(f) => <Input id={f.id} value={forgotId} onChange={(e) => setForgotId(e.target.value)} />}
        </Field>
        {forgotMsg ? (
          <p role="status" className="mt-3 body-6">
            <Ph.EnvelopeSimple size={16} className="mr-1 inline" />
            {forgotMsg}
          </p>
        ) : null}
      </Dialog>
    </div>
  );
}
