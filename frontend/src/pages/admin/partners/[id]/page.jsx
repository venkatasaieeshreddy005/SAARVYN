import { partnerSlaBody } from "@saarvyn/shared";
import { useState } from "react";
import { api, openFile } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { money, when } from "@/lib/format.js";
import { PartnerIntegration } from "@/components/domain/partner-integration.jsx";
import { Tabs, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Chip,
  DefinitionList,
  ErrorState,
  Field,
  Input,
  PageHeader,
  PageSkeleton,
  StatusChip,
} from "@/components/ui/primitives.jsx";
export default function PartnerDetail({ params }) {
  const { id } = params;
  const q = useApi(`/partners/${id}`);
  const { can } = useAuth();
  const toast = useToast();
  const [sla, setSla] = useState(null);
  const [inv, setInv] = useState({ name: "", email: "" });
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data;
  const s = sla ?? p.sla;
  const manage = can("partner.manage");
  const run = (fn, ok) =>
    fn().then(
      () => (toast(ok), q.refetch()),
      (e) => toast(e.message, "danger"),
    );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={p.name}
        badge={<StatusChip status={p.status} />}
        description={p.isSimulated ? "Simulated partner data. No partnership exists." : undefined}
        actions={
          manage ? (
            <Button
              variant="secondary"
              onClick={() =>
                run(
                  () =>
                    api(`/partners/${p._id}`, {
                      method: "PATCH",
                      body: { status: p.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" },
                    }),
                  p.status === "ACTIVE" ? "Partner suspended." : "Partner reactivated.",
                )
              }
            >
              {p.status === "ACTIVE" ? "Suspend" : "Reactivate"}
            </Button>
          ) : null
        }
      />
      <Tabs
        tabs={[
          {
            value: "profile",
            label: "Profile",
            content: (
              <Card>
                <DefinitionList
                  items={[
                    [
                      "Code",
                      <span key="c" className="mono-data">
                        {p.code}
                      </span>,
                    ],
                    ["Contact", `${p.contact.name}, ${p.contact.email}`],
                    ["Branches", p.branches.map((b) => b.city).join(", ") || "None"],
                  ]}
                />
              </Card>
            ),
          },
          {
            value: "users",
            label: "Users",
            content: (
              <div className="flex flex-col gap-4">
                <ul className="flex flex-col divide-y divide-border">
                  {p.users.map((u) => (
                    <li key={u._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span className="flex items-center gap-2 body-6">
                        {u.name} <span className="text-muted">{u.email}</span>{" "}
                        {u.partnerAdmin ? <Chip>Admin</Chip> : null}
                      </span>
                      <span className="flex items-center gap-2">
                        <StatusChip status={u.status} />
                        <span className="caption-5 text-muted">{when(u.lastLoginAt)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                {can("partner.users.invite") ? (
                  <form
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(
                        () => api(`/partners/${p._id}/users/invite`, { body: inv }),
                        `Invite sent to ${inv.email}.`,
                      ).then(() => setInv({ name: "", email: "" }));
                    }}
                  >
                    <Field label="Name">
                      {(f) => (
                        <Input id={f.id} value={inv.name} onChange={(e) => setInv({ ...inv, name: e.target.value })} />
                      )}
                    </Field>
                    <Field label="Email">
                      {(f) => (
                        <Input
                          id={f.id}
                          type="email"
                          value={inv.email}
                          onChange={(e) => setInv({ ...inv, email: e.target.value })}
                        />
                      )}
                    </Field>
                    <Button
                      type="submit"
                      variant="secondary"
                      disabled={!inv.name || !inv.email.includes("@")}
                      disabledReason="Enter a name and email"
                    >
                      Invite partner user
                    </Button>
                  </form>
                ) : null}
              </div>
            ),
          },
          { value: "integration", label: "API and webhook", content: <PartnerIntegration partnerId={p._id} /> },
          {
            value: "sla",
            label: "SLA",
            content: (
              <Card>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                  <Field label="Grace days">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="number"
                        value={s.graceDays}
                        disabled={!manage}
                        onChange={(e) => setSla({ ...s, graceDays: Number(e.target.value) })}
                      />
                    )}
                  </Field>
                  <Field label="Max attempts">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="number"
                        value={s.maxAttempts}
                        disabled={!manage}
                        onChange={(e) => setSla({ ...s, maxAttempts: Number(e.target.value) })}
                      />
                    )}
                  </Field>
                  <Field label="Return window days">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="number"
                        value={s.returnWindowDays}
                        disabled={!manage}
                        onChange={(e) => setSla({ ...s, returnWindowDays: Number(e.target.value) })}
                      />
                    )}
                  </Field>
                  <Field label="Penalty in rupees">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="number"
                        value={s.penaltyPaise / 100}
                        disabled={!manage}
                        onChange={(e) => setSla({ ...s, penaltyPaise: Math.round(Number(e.target.value) * 100) })}
                      />
                    )}
                  </Field>
                </div>
                {manage ? (
                  <Button
                    className="mt-4"
                    onClick={() => {
                      const v = partnerSlaBody.safeParse(s);
                      if (!v.success) return toast(v.error.issues[0].message, "danger");
                      void run(
                        () => api(`/partners/${p._id}`, { method: "PATCH", body: { sla: v.data } }),
                        "SLA saved.",
                      );
                    }}
                  >
                    Save SLA
                  </Button>
                ) : null}
              </Card>
            ),
          },
          {
            value: "invoices",
            label: "Invoices",
            content: (
              <ul className="flex flex-col divide-y divide-border">
                {p.invoices.map((i) => (
                  <li key={i._id} className="flex items-center justify-between gap-2 py-2">
                    <span className="mono-data">{i.code}</span>
                    <span className="body-6">{i.month}</span>
                    <span className="mono-data">{money(i.totalPaise)}</span>
                    <StatusChip status={i.status} />
                    <Button size="sm" variant="ghost" onClick={() => openFile(`/finance/invoices/${i._id}/pdf`)}>
                      PDF
                    </Button>
                  </li>
                ))}
                {!p.invoices.length ? (
                  <li className="py-2 body-6 text-muted">No invoices yet. Generate them from Finance.</li>
                ) : null}
              </ul>
            ),
          },
        ]}
      />
    </div>
  );
}
