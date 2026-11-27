import { slotLimitsBody } from "@saarvyn/shared";
import { useRouter } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { money, pct, when, words } from "@/lib/format.js";
import { MetricChart } from "@/components/domain/charts.jsx";
import { AuditTable } from "@/components/admin/audit-table.jsx";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { MapPanel } from "@/components/ui/map-panel.jsx";
import { ConfirmDialog, Tabs, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  DefinitionList,
  ErrorState,
  Field,
  Input,
  KpiTile,
  PageHeader,
  PageSkeleton,
  Ph,
  StatusChip,
} from "@/components/ui/primitives.jsx";
export default function BranchDetail({ params }) {
  const { id } = params;
  const q = useApi(`/branches/${id}`);
  const { can, me, viewAs } = useAuth();
  const router = useRouter();
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const b = q.data;
  const sa = me?.role === "SUPER_ADMIN";
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`${b.city} ${b.code}`}
        badge={<StatusChip status={b.status} />}
        description={`${b.state}${b.launchedAt ? ` · live since ${when(b.launchedAt)}` : ""}`}
        actions={
          can("branch.viewAs") && ["ACTIVE", "PAUSED"].includes(b.status) ? (
            <Button
              icon={<Ph.Eye size={16} />}
              onClick={async () => {
                await viewAs(b._id);
                router.push("/branch");
              }}
            >
              View as branch
            </Button>
          ) : null
        }
      />
      <Tabs
        tabs={[
          { value: "overview", label: "Overview", content: <Overview b={b} /> },
          { value: "people", label: "People", content: <People b={b} /> },
          { value: "area", label: "Service area", content: <ServiceArea id={b._id} /> },
          { value: "warehouses", label: "Warehouses", content: <Warehouses b={b} /> },
          { value: "settings", label: "Settings", content: <Settings b={b} onSaved={() => q.refetch()} /> },
          {
            value: "performance",
            label: "Performance",
            content: (
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <MetricChart metric="delivered" title="Delivered per day" params={`branchId=${b.code}`} kind="bar" />
                <MetricChart metric="onTimeRate" title="On time rate" params={`branchId=${b.code}`} percent />
                <MetricChart
                  metric="firstAttemptSuccess"
                  title="First attempt success"
                  params={`branchId=${b.code}`}
                  percent
                />
                <MetricChart
                  metric="failedAttemptRate"
                  title="Failed attempt rate"
                  params={`branchId=${b.code}`}
                  percent
                />
              </div>
            ),
          },
          ...(sa ? [{ value: "finance", label: "Finance", content: <Finance code={b.code} /> }] : []),
          { value: "audit", label: "Audit", content: <AuditTable branchId={b._id} /> },
        ]}
      />
    </div>
  );
}
function Overview({ b }) {
  const k = useApi(`/analytics/kpis?branchId=${b.code}`);
  const rank = useApi("/ai/branch-ranking");
  const r = rank.data?.ranking.find((x) => x.code === b.code);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <KpiTile label="Live parcels" value={b.live.parcels} />
        <KpiTile label="Live returns" value={b.live.returns} />
        <KpiTile label="Delivered, 30 days" value={k.data?.delivered?.toLocaleString("en-IN") ?? "—"} />
        <KpiTile label="On time" value={pct(k.data?.onTimeRate)} />
        <KpiTile label="Health score" value={r ? r.score.toFixed(1) : "—"} />
      </div>
      {r ? (
        <Card title="Health breakdown">
          <DefinitionList
            items={Object.entries(r.parts ?? {}).map(([kk, v]) => [
              words(kk.replace(/([A-Z])/g, "_$1")),
              typeof v === "number" ? v.toFixed(2) : String(v),
            ])}
          />
          <p className="mt-2 caption-2 text-muted">{r.drivers.join(" ")}</p>
        </Card>
      ) : null}
    </div>
  );
}
function People({ b }) {
  const q = useApi(`/employees?branchId=${b._id}`);
  return (
    <div className="flex flex-col gap-4">
      <Card title="Manager">
        {b.manager ? (
          <DefinitionList
            items={[
              ["Name", b.manager.name],
              ["Email", b.manager.email],
              ["Status", <StatusChip key="s" status={b.manager.status} />],
              ["Last sign in", when(b.manager.lastLoginAt)],
            ]}
          />
        ) : (
          <p className="body-6 text-warning">No manager. An admin acts as manager for this branch.</p>
        )}
      </Card>
      {q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <DataTable
          rows={q.data?.items ?? []}
          serverSearch={false}
          columns={[
            col("code", "Code", (e) => <span className="mono-data">{e.code}</span>),
            col("name", "Name"),
            col("role", "Role", (e) => words(e.role)),
            col("status", "Status", (e) => <StatusChip status={e.status} />),
            col("today", "Today", (e) => (e.today ? <StatusChip status={e.today} /> : "—")),
          ]}
          empty={{ title: "No employees", text: "Add agents and operators from the employees page." }}
        />
      )}
    </div>
  );
}
function ServiceArea({ id }) {
  const q = useApi(`/branches/${id}/pin-codes`);
  const { can } = useAuth();
  const toast = useToast();
  const [pin, setPin] = useState("");
  const [remove, setRemove] = useState(null);
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data.items;
  return (
    <div className="flex flex-col gap-4">
      {can("branch.edit") ? (
        <form
          className="flex items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const info = await api(`/pin-codes/${pin}`).catch((err) => (toast(err.message, "danger"), null));
            if (!info) return;
            if (info.served) return toast(`${pin} is already served by ${info.branch?.city}.`, "danger");
            await api(`/branches/${id}/pin-codes`, {
              body: { pins: [{ pin, locality: info.locality ?? `PIN ${pin}` }] },
            }).then(
              () => toast(`${pin} added.`),
              (err) => toast(err.message, "danger"),
            );
            setPin("");
            await q.refetch();
          }}
        >
          <Field label="Add a PIN code">
            {(f) => (
              <Input
                id={f.id}
                className="font-mono"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              />
            )}
          </Field>
          <Button type="submit" variant="secondary" disabled={pin.length !== 6} disabledReason="Enter 6 digits">
            Add
          </Button>
        </form>
      ) : null}
      <MapPanel
        points={items
          .filter((p) => p.centroid)
          .map((p) => ({
            id: p.pin,
            lat: p.centroid.lat,
            lng: p.centroid.lng,
            label: p.pin,
            sub: `${p.locality ?? ""} · ${p.liveParcels} live`,
            kind: "stop",
          }))}
        height={320}
        listTitle="Service area PIN codes"
      />
      <DataTable
        rows={items}
        rowKey={(p) => p.pin}
        serverSearch={false}
        columns={[
          col("pin", "PIN", (p) => <span className="mono-data">{p.pin}</span>),
          col("locality", "Locality"),
          col("liveParcels", "Live parcels"),
          col("remove", "", (p) =>
            can("branch.edit") ? (
              <Button size="sm" variant="ghost" onClick={() => setRemove(p)}>
                Remove
              </Button>
            ) : null,
          ),
        ]}
      />
      <ConfirmDialog
        open={!!remove}
        onOpenChange={(o) => !o && setRemove(null)}
        title={`Remove ${remove?.pin}`}
        consequence={
          remove?.liveParcels
            ? `${remove.liveParcels} live parcels in this PIN code will still be delivered, but no new manifests are accepted for it.`
            : "No live parcels are affected. New manifests for this PIN code will be rejected."
        }
        confirmLabel="Remove PIN code"
        onConfirm={async () => {
          await api(`/branches/${id}/pin-codes/${remove.pin}`, { method: "DELETE" }).then(
            () => toast("PIN code removed."),
            (err) => toast(err.message, "danger"),
          );
          await q.refetch();
        }}
      />
    </div>
  );
}
function Warehouses({ b }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {b.warehouses.map((w) => (
        <Card key={w._id} title={w.name} actions={<StatusChip status={w.status} />}>
          <DefinitionList
            items={[
              [
                "Code",
                <span key="c" className="mono-data">
                  {w.code}
                </span>,
              ],
              ["Address", w.address],
              ["Capacity", `${w.capacityUnits} units`],
              ["Dock hours", w.dockHours ? `${w.dockHours.open} to ${w.dockHours.close}` : "—"],
              ["Zones", String(w.zones?.length ?? 0)],
            ]}
          />
        </Card>
      ))}
      {!b.warehouses.length ? <p className="body-6 text-muted">No warehouse yet.</p> : null}
    </div>
  );
}
function Settings({ b, onSaved }) {
  const { can } = useAuth();
  const toast = useToast();
  const [lim, setLim] = useState(b.slotLimits ?? { bufferPctMin: 5, bufferPctMax: 30, capacityMultiplierMax: 1.5 });
  const s = b.slotSettings;
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <Card title="Slot settings">
        {s ? (
          <DefinitionList
            items={[
              ["Windows", s.windowsEnabled.join(", ")],
              ["Buffer", `${s.bufferPct}%`],
              ["Max stops, bike", String(s.maxStopsBike)],
              ["Max stops, van", String(s.maxStopsVan)],
              ["AI autonomy", words(s.autonomyMode)],
            ]}
          />
        ) : (
          <p className="body-6 text-muted">Not set.</p>
        )}
        <p className="mt-2 caption-2 text-muted">The branch manager edits these within the limits.</p>
      </Card>
      <Card title="Limits">
        <div className="flex flex-col gap-3">
          <Field label="Minimum buffer percent">
            {(f) => (
              <Input
                id={f.id}
                type="number"
                value={lim.bufferPctMin}
                disabled={!can("branch.slotSettings.limits")}
                onChange={(e) => setLim({ ...lim, bufferPctMin: Number(e.target.value) })}
              />
            )}
          </Field>
          <Field label="Maximum buffer percent">
            {(f) => (
              <Input
                id={f.id}
                type="number"
                value={lim.bufferPctMax}
                disabled={!can("branch.slotSettings.limits")}
                onChange={(e) => setLim({ ...lim, bufferPctMax: Number(e.target.value) })}
              />
            )}
          </Field>
          <Field label="Maximum capacity multiplier">
            {(f) => (
              <Input
                id={f.id}
                type="number"
                step="0.1"
                value={lim.capacityMultiplierMax}
                disabled={!can("branch.slotSettings.limits")}
                onChange={(e) => setLim({ ...lim, capacityMultiplierMax: Number(e.target.value) })}
              />
            )}
          </Field>
          {can("branch.slotSettings.limits") ? (
            <Button
              className="self-start"
              onClick={async () => {
                const p = slotLimitsBody.safeParse(lim);
                if (!p.success) return toast(p.error.issues[0].message, "danger");
                await api(`/branches/${b._id}/slot-limits`, { method: "PUT", body: p.data }).then(
                  () => (toast("Limits saved."), onSaved()),
                  (e) => toast(e.message, "danger"),
                );
              }}
            >
              Save limits
            </Button>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
function Finance({ code }) {
  const k = useApi(`/analytics/kpis?branchId=${code}`);
  if (k.isLoading) return <PageSkeleton rows={2} />;
  if (k.error || !k.data) return <ErrorState error={k.error} onRetry={() => k.refetch()} />;
  const d = k.data;
  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
      <KpiTile label="Revenue, 30 days" value={money(d.revenuePaise)} basis="ACTUAL" />
      <KpiTile label="Cost, 30 days" value={money(d.costPaise)} basis={d.basis} />
      <KpiTile label="Margin" value={money(d.marginPaise)} basis={d.basis} />
      <KpiTile label="SLA penalties" value={money(d.penaltiesPaise)} basis="ACTUAL" />
      <KpiTile label="Cost per delivery" value={money(d.costPerDeliveryPaise)} basis={d.basis} />
      <KpiTile label="Revenue per delivery" value={money(d.revenuePerDeliveryPaise)} basis="ACTUAL" />
    </div>
  );
}
