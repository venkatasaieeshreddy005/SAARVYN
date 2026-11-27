import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { when } from "@/lib/format.js";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Chip,
  ErrorState,
  Field,
  Input,
  PageHeader,
  PageSkeleton,
  StatusChip,
} from "@/components/ui/primitives.jsx";
/** Partner team (03 §7): partner users; a partner admin can invite. */
export default function PartnerTeam() {
  const { me } = useAuth();
  const q = useApi(me?.user.partnerId ? `/partners/${me.user.partnerId}` : null);
  const toast = useToast();
  const [v, setV] = useState({ name: "", email: "" });
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Team" description="People in your company who can use this portal." />
      <Card>
        <ul className="flex flex-col divide-y divide-border">
          {q.data.users.map((u) => (
            <li key={u._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="body-6">
                {u.name} <span className="text-muted">{u.email}</span> {u.partnerAdmin ? <Chip>Admin</Chip> : null}
              </span>
              <span className="flex items-center gap-2">
                <StatusChip status={u.status} /> <span className="caption-5 text-muted">{when(u.lastLoginAt)}</span>
              </span>
            </li>
          ))}
        </ul>
      </Card>
      {me?.user.partnerAdmin ? (
        <Card title="Invite a colleague">
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void api(`/partners/${me.user.partnerId}/users/invite`, { body: v }).then(
                () => {
                  toast(`Invite sent to ${v.email}.`);
                  setV({ name: "", email: "" });
                  void q.refetch();
                },
                (x) => toast(x.message, "danger"),
              );
            }}
          >
            <Field label="Name">
              {(f) => <Input id={f.id} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}
            </Field>
            <Field label="Work email">
              {(f) => (
                <Input id={f.id} type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />
              )}
            </Field>
            <Button
              type="submit"
              disabled={!v.name.trim() || !v.email.includes("@")}
              disabledReason="Enter a name and email"
            >
              Send invite
            </Button>
          </form>
        </Card>
      ) : (
        <p className="caption-2 text-muted">Ask your partner admin to invite new colleagues.</p>
      )}
    </div>
  );
}
