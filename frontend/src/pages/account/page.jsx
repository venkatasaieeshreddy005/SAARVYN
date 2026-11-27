import { ROLE_LABEL, zPassword } from "@saarvyn/shared";
import { useRouter, useSearchParams } from "@/lib/router.jsx";
import { Suspense, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { when } from "@/lib/format.js";
import { Tabs, useToast } from "@/components/ui/overlays.jsx";
import { Button, Card, Chip, DefinitionList, Field, PageHeader, PasswordInput } from "@/components/ui/primitives.jsx";
function Account() {
  const { me, reload } = useAuth();
  const sp = useSearchParams();
  const required = sp.get("required") === "1" || !!me?.user.mustChangePassword;
  const sessions = useApi("/auth/sessions");
  const toast = useToast();
  const router = useRouter();
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [err, setErr] = useState(null);
  if (!me) return null;
  const change = async () => {
    setErr(null);
    const p = zPassword.safeParse(pw.next);
    if (!p.success) return setErr(p.error.issues[0].message);
    if (pw.next !== pw.confirm) return setErr("The new passwords do not match.");
    try {
      await api("/auth/password/change", {
        body: { currentPassword: pw.current, newPassword: pw.next },
        idempotent: false,
      });
      toast("Password changed. Other devices were signed out.");
      setPw({ current: "", next: "", confirm: "" });
      const m = await reload();
      if (required && m) router.replace(m.user.home);
    } catch (e) {
      setErr(e.message);
    }
  };
  const pwForm = (
    <Card title={required ? "Set a new password to continue" : "Change password"}>
      <div className="flex max-w-md flex-col gap-3">
        <Field label="Current password">
          {(f) => (
            <PasswordInput
              id={f.id}
              autoComplete="current-password"
              value={pw.current}
              onChange={(e) => setPw({ ...pw, current: e.target.value })}
            />
          )}
        </Field>
        <Field
          label="New password"
          description="At least 10 characters, not a common password, not containing your username."
        >
          {(f) => (
            <PasswordInput
              id={f.id}
              aria-describedby={f.describedBy}
              autoComplete="new-password"
              value={pw.next}
              onChange={(e) => setPw({ ...pw, next: e.target.value })}
            />
          )}
        </Field>
        <Field label="Confirm new password">
          {(f) => (
            <PasswordInput
              id={f.id}
              autoComplete="new-password"
              value={pw.confirm}
              onChange={(e) => setPw({ ...pw, confirm: e.target.value })}
            />
          )}
        </Field>
        {err ? (
          <p role="alert" className="body-6 text-danger">
            {err}
          </p>
        ) : null}
        <Button className="self-start" onClick={change}>
          Change password
        </Button>
      </div>
    </Card>
  );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Profile and sessions" />
      {required ? (
        pwForm
      ) : (
        <Tabs
          defaultValue={sp.get("tab") ?? "profile"}
          tabs={[
            {
              value: "profile",
              label: "Profile",
              content: (
                <div className="flex flex-col gap-4">
                  <Card>
                    <DefinitionList
                      items={[
                        ["Name", me.user.name],
                        ["Username", me.user.username],
                        ["Role", ROLE_LABEL[me.role]],
                        ...(me.user.branchCity ? [["Branch", me.user.branchCity]] : []),
                        ...(me.user.partnerName ? [["Partner", me.user.partnerName]] : []),
                      ]}
                    />
                  </Card>
                </div>
              ),
            },
            { value: "password", label: "Password", content: pwForm },
            {
              value: "sessions",
              label: "Sessions",
              content: (
                <Card
                  actions={
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        api("/auth/sessions/revoke-others", { method: "POST" }).then(
                          () => {
                            toast("Other devices signed out.");
                            void sessions.refetch();
                          },
                          (e) => toast(e.message, "danger"),
                        )
                      }
                    >
                      Sign out other devices
                    </Button>
                  }
                >
                  <ul className="flex flex-col divide-y divide-border">
                    {(sessions.data?.items ?? []).map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span className="body-6">{s.userAgent?.slice(0, 80) ?? "Unknown device"}</span>
                        <span className="flex items-center gap-2 caption-5 text-muted">
                          {s.current ? <Chip tone="success">This device</Chip> : null} Last used{" "}
                          {when(s.lastUsedAt ?? s.createdAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
export default function AccountPage() {
  return (
    <Suspense fallback={null}>
      <Account />
    </Suspense>
  );
}
