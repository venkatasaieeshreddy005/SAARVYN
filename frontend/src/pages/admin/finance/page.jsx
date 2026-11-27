import { LEDGER_KINDS } from "@saarvyn/shared";
import { useState } from "react";
import { api, openFile } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { istToday, money, pct, words } from "@/lib/format.js";
import { MetricChart } from "@/components/domain/charts.jsx";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { Dialog, Tabs, useReauth, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Chip,
  ErrorState,
  Field,
  Input,
  KpiTile,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
  StatusChip,
} from "@/components/ui/primitives.jsx";
export default function FinancePage() {
  const today = istToday();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const q = useApi(`/finance/summary?from=${from}&to=${to}`);
  const { can } = useAuth();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Finance"
        description="Every figure is marked ACTUAL or ESTIMATE. Costs are accrued daily from salaries, incentives and warehouse fixed costs."
        actions={
          <div className="flex items-end gap-2">
            <Field label="From">
              {(f) => <Input id={f.id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
            </Field>
            <Field label="To">
              {(f) => <Input id={f.id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}
            </Field>
          </div>
        }
      />
      {q.isLoading ? (
        <PageSkeleton />
      ) : q.error || !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            <KpiTile label="Revenue" value={money(q.data.total.revenuePaise)} basis="ACTUAL" />
            <KpiTile label="Cost" value={money(q.data.total.costPaise)} basis={q.data.total.basis} />
            <KpiTile
              label="Margin"
              value={money(q.data.total.marginPaise)}
              basis={q.data.total.basis}
              deltaTone={q.data.total.marginPaise < 0 ? "danger" : "success"}
            />
            <KpiTile label="SLA penalties" value={money(q.data.total.penaltiesPaise)} basis="ACTUAL" />
            <KpiTile
              label="Cost per delivery"
              value={money(q.data.total.costPerDeliveryPaise)}
              basis={q.data.total.basis}
            />
            <KpiTile label="Delivered" value={q.data.total.delivered.toLocaleString("en-IN")} basis="ACTUAL" />
          </div>
          <Tabs
            tabs={[
              {
                value: "branch",
                label: "By branch",
                content: (
                  <DataTable
                    rows={q.data.byBranch}
                    rowKey={(r) => r.branch}
                    serverSearch={false}
                    exportName="finance-by-branch"
                    columns={[
                      col("city", "Branch", (r) => `${r.city} ${r.branch}`),
                      col("delivered", "Delivered", (r) => r.delivered.toLocaleString("en-IN")),
                      col("onTimeRate", "On time", (r) => pct(r.onTimeRate)),
                      col("revenuePaise", "Revenue", (r) => money(r.revenuePaise)),
                      col("costPaise", "Cost", (r) => money(r.costPaise)),
                      col("marginPaise", "Margin", (r) => (
                        <span className={r.marginPaise < 0 ? "text-danger" : "text-success"}>
                          {money(r.marginPaise)}
                        </span>
                      )),
                      col("costPerDeliveryPaise", "Cost per delivery", (r) => money(r.costPerDeliveryPaise)),
                      col("basis", "Basis", (r) => <Chip>{r.basis}</Chip>),
                    ]}
                  />
                ),
              },
              {
                value: "partner",
                label: "By partner",
                content: (
                  <DataTable
                    rows={q.data.byPartner}
                    rowKey={(r) => r.partner}
                    serverSearch={false}
                    columns={[
                      col("name", "Partner"),
                      col("revenuePaise", "Revenue", (r) => money(r.revenuePaise)),
                      col("penaltiesPaise", "SLA penalties", (r) => money(r.penaltiesPaise)),
                    ]}
                  />
                ),
              },
              {
                value: "kinds",
                label: "By type",
                content: (
                  <ul className="flex max-w-xl flex-col divide-y divide-border">
                    {Object.entries(q.data.total.byKind ?? {}).map(([k, v]) => (
                      <li key={k} className="flex justify-between py-2 body-6">
                        <span>{words(k)}</span>
                        <span className={`mono-data ${v < 0 ? "text-danger" : ""}`}>{money(v)}</span>
                      </li>
                    ))}
                  </ul>
                ),
              },
              {
                value: "trend",
                label: "Trend",
                content: (
                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    <MetricChart metric="revenuePaise" title="Revenue per day" money kind="bar" />
                    <MetricChart metric="costPaise" title="Cost per day" money kind="bar" />
                    <MetricChart metric="marginPaise" title="Margin per day" money />
                  </div>
                ),
              },
              { value: "invoices", label: "Invoices", content: <Invoices /> },
              {
                value: "ledger",
                label: "Ledger",
                content: <LedgerExplorer canAdjust={can("finance.adjust")} canExport={can("ledger.export")} />,
              },
            ]}
          />
        </>
      )}
    </div>
  );
}
function Invoices() {
  const q = useApi("/finance/invoices");
  const toast = useToast();
  const { withReauth, reauthDialog } = useReauth();
  const lastMonth = (() => {
    const d = new Date(`${istToday().slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 1);
    return d.toISOString().slice(0, 7);
  })();
  const [month, setMonth] = useState(lastMonth);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end gap-2">
        <Field label="Month">
          {(f) => <Input id={f.id} type="month" value={month} onChange={(e) => setMonth(e.target.value)} />}
        </Field>
        <Button
          icon={<Ph.FilePlus size={16} />}
          onClick={() =>
            withReauth(() => api("/finance/invoices/generate", { body: { month } })).then(
              (r) => (toast(`Generated ${(r.items ?? []).length || "the"} invoices for ${month}.`), q.refetch()),
              (e) => toast(e.message, "danger"),
            )
          }
        >
          Generate invoices
        </Button>
      </div>
      <DataTable
        rows={q.data?.items ?? []}
        serverSearch={false}
        columns={[
          col("code", "Invoice", (i) => <span className="mono-data">{i.code}</span>),
          col("partnerName", "Partner", (i) => i.partnerName ?? "—"),
          col("month", "Month"),
          col("totalPaise", "Total", (i) => money(i.totalPaise)),
          col("status", "Status", (i) => <StatusChip status={i.status} />),
          col("actions", "", (i) => (
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => openFile(`/finance/invoices/${i._id}/pdf`)}>
                PDF
              </Button>
              {i.status === "DRAFT" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    api(`/finance/invoices/${i._id}`, { method: "PATCH", body: { status: "SENT" } }).then(
                      () => q.refetch(),
                      (e) => toast(e.message, "danger"),
                    )
                  }
                >
                  Mark sent
                </Button>
              ) : null}
              {i.status === "SENT" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    api(`/finance/invoices/${i._id}`, { method: "PATCH", body: { status: "PAID" } }).then(
                      () => q.refetch(),
                      (e) => toast(e.message, "danger"),
                    )
                  }
                >
                  Mark paid
                </Button>
              ) : null}
            </div>
          )),
        ]}
        empty={{ title: "No invoices yet", text: "Generate monthly invoices per partner from the ledger." }}
      />
      {reauthDialog}
    </div>
  );
}
function LedgerExplorer({ canAdjust, canExport }) {
  const [kind, setKind] = useState("");
  const [adj, setAdj] = useState(false);
  const [v, setV] = useState({ branchId: "HYD-001", amount: "", date: istToday(), reason: "" });
  const toast = useToast();
  const { withReauth, reauthDialog } = useReauth();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 body-5">
          Kind
          <Select
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            placeholder="All kinds"
            options={LEDGER_KINDS.map((k) => ({ value: k, label: words(k) }))}
          />
        </label>
        {canExport ? (
          <Button
            variant="secondary"
            icon={<Ph.DownloadSimple size={16} />}
            onClick={() => openFile(`/finance/ledger.csv${kind ? `?kind=${kind}` : ""}`, "ledger.csv")}
          >
            Export CSV
          </Button>
        ) : null}
        {canAdjust ? (
          <Button variant="secondary" onClick={() => setAdj(true)}>
            Add adjustment
          </Button>
        ) : null}
      </div>
      <DataTable
        endpoint={`/finance/ledger${kind ? `?kind=${kind}` : ""}`}
        serverSearch={false}
        columns={[
          col("date", "Date", (l) => <span className="mono-data">{l.date}</span>, { sort: true }),
          col("kind", "Kind", (l) => words(l.kind)),
          col(
            "amountPaise",
            "Amount",
            (l) => (
              <span className={`mono-data ${l.amountPaise < 0 ? "text-danger" : ""}`}>{money(l.amountPaise)}</span>
            ),
            { sort: true },
          ),
          col("basis", "Basis", (l) => <Chip>{l.basis}</Chip>),
          col("refType", "Reference", (l) => l.refType ?? "—"),
        ]}
      />
      <Dialog
        open={adj}
        onOpenChange={setAdj}
        title="Add a ledger adjustment"
        description="Adjustments are audited and need a reason."
        footer={
          <Button
            disabled={!v.amount || !v.reason.trim()}
            disabledReason="Enter an amount and reason"
            onClick={() =>
              withReauth(() =>
                api("/finance/adjustments", {
                  body: {
                    branchId: v.branchId,
                    amountPaise: Math.round(Number(v.amount) * 100),
                    date: v.date,
                    reason: v.reason,
                  },
                }),
              ).then(
                () => (toast("Adjustment recorded."), setAdj(false)),
                (e) => toast(e.message, "danger"),
              )
            }
          >
            Record adjustment
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Branch">
            {(f) => (
              <Select
                id={f.id}
                value={v.branchId}
                onChange={(e) => setV({ ...v, branchId: e.target.value })}
                options={[
                  { value: "HYD-001", label: "Hyderabad" },
                  { value: "BLR-001", label: "Bengaluru" },
                ]}
              />
            )}
          </Field>
          <Field label="Amount in rupees" description="Negative for a cost.">
            {(f) => (
              <Input
                id={f.id}
                type="number"
                step="0.01"
                value={v.amount}
                onChange={(e) => setV({ ...v, amount: e.target.value })}
              />
            )}
          </Field>
          <Field label="Date">
            {(f) => (
              <Input id={f.id} type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />
            )}
          </Field>
          <Field label="Reason">
            {(f) => <Input id={f.id} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />}
          </Field>
        </div>
      </Dialog>
      {reauthDialog}
    </div>
  );
}
