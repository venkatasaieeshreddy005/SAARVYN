import { createPartnerBody } from "@saarvyn/shared";
import { useRouter } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { pct } from "@/lib/format.js";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { Dialog, useToast } from "@/components/ui/overlays.jsx";
import { Button, Chip, Field, Input, PageHeader, Ph, StatusChip } from "@/components/ui/primitives.jsx";
export default function PartnersPage() {
  const q = useApi("/partners");
  const { can } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ code: "", name: "", contactName: "", contactEmail: "" });
  const [e, setE] = useState({});
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Partners"
        description="Marketplaces and sellers who send us parcels. In the demo every partner is simulated."
        actions={
          can("partner.manage") ? (
            <Button icon={<Ph.Plus size={16} />} onClick={() => setOpen(true)}>
              Add partner
            </Button>
          ) : null
        }
      />
      <DataTable
        rows={q.data?.items ?? []}
        serverSearch={false}
        onRowClick={(p) => router.push(`/admin/partners/${p.code}`)}
        columns={[
          col("code", "Code", (p) => <span className="mono-data">{p.code}</span>),
          col("name", "Name", (p) => (
            <span className="flex items-center gap-2">
              {p.name} {p.isSimulated ? <Chip tone="info">Simulated partner data</Chip> : null}
            </span>
          )),
          col("status", "Status", (p) => <StatusChip status={p.status} />),
          col("branchIds", "Branches", (p) => p.branchIds.length),
          col("parcelsMtd", "Parcels this month", (p) => p.parcelsMtd.toLocaleString("en-IN"), { sort: true }),
          col("onTimeRate", "On time", (p) => pct(p.onTimeRate)),
          col("webhookSuccess", "Webhook success", (p) => (
            <span className="flex items-center gap-2">
              {pct(p.webhookSuccess)} {p.deadWebhooks ? <Chip tone="danger">{p.deadWebhooks} dead</Chip> : null}
            </span>
          )),
        ]}
        empty={{ title: "No partners", text: "Add a partner to accept manifests." }}
      />
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Add partner"
        footer={
          <Button
            onClick={async () => {
              const p = createPartnerBody.safeParse({
                code: v.code,
                name: v.name,
                contact: { name: v.contactName, email: v.contactEmail },
                isSimulated: true,
                branchIds: [],
              });
              if (!p.success)
                return setE(
                  Object.fromEntries(p.error.issues.map((i) => [String(i.path[i.path.length - 1]), i.message])),
                );
              try {
                await api("/partners", { body: p.data });
                toast(`${v.name} added.`);
                setOpen(false);
                await q.refetch();
              } catch (err) {
                toast(err.message, "danger");
              }
            }}
          >
            Add partner
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Code" error={e.code} description="2 to 6 capital letters or digits.">
            {(f) => (
              <Input
                id={f.id}
                className="font-mono"
                value={v.code}
                onChange={(ev) => setV({ ...v, code: ev.target.value.toUpperCase() })}
              />
            )}
          </Field>
          <Field label="Name" error={e.name}>
            {(f) => <Input id={f.id} value={v.name} onChange={(ev) => setV({ ...v, name: ev.target.value })} />}
          </Field>
          <Field label="Contact name" error={e.name}>
            {(f) => (
              <Input id={f.id} value={v.contactName} onChange={(ev) => setV({ ...v, contactName: ev.target.value })} />
            )}
          </Field>
          <Field label="Contact email" error={e.email}>
            {(f) => (
              <Input
                id={f.id}
                type="email"
                value={v.contactEmail}
                onChange={(ev) => setV({ ...v, contactEmail: ev.target.value })}
              />
            )}
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
