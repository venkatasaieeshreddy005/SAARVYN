import { useState } from "react";
import { openFile } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { addDays, istToday, money, when, words } from "@/lib/format.js";
import {
  Button,
  Card,
  ErrorState,
  Field,
  Input,
  KpiTile,
  PageHeader,
  PageSkeleton,
  Ph,
  StatusChip,
} from "@/components/ui/primitives.jsx";
/** Reconciliation (03 §7): handovers, delivered, COD collected and remitted, invoices, penalties credited, export. */
export default function PartnerReconciliation() {
  const [from, setFrom] = useState(addDays(istToday(), -29));
  const [to, setTo] = useState(istToday());
  const q = useApi(`/finance/reconciliation?from=${from}&to=${to}`);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Reconciliation"
        description="Everything we received from you and what happened to it."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <Field label="From">
              {(f) => <Input id={f.id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
            </Field>
            <Field label="To">
              {(f) => <Input id={f.id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}
            </Field>
            <Button
              variant="secondary"
              icon={<Ph.DownloadSimple size={16} />}
              onClick={() => openFile(`/finance/ledger.csv?from=${from}&to=${to}`, `saarvyn-ledger-${from}-${to}.csv`)}
            >
              Export ledger
            </Button>
          </div>
        }
      />
      {q.isLoading ? (
        <PageSkeleton />
      ) : q.error || !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
            <KpiTile label="Delivered" value={q.data.delivered} basis="ACTUAL" />
            {q.data.codCollected.map((c) => (
              <KpiTile
                key={c._id}
                label={`${c._id === "CASH" ? "Cash" : "UPI"} collected`}
                value={money(c.t)}
                hint={`${c.n} parcels`}
                basis="ACTUAL"
              />
            ))}
            <KpiTile label="Returned to you" value={q.data.rtoHandedOver} />
            <KpiTile
              label="SLA credits"
              value={money(q.data.penaltiesCreditedPaise)}
              hint={`${q.data.penaltiesCount} missed windows`}
              basis="ACTUAL"
            />
          </div>
          <Card title="Manifests and handovers">
            <ul className="flex flex-col divide-y divide-border">
              {q.data.manifests.map((m) => (
                <li key={m._id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="mono-data">{m.code}</span>
                  <span className="caption-4 text-muted">{when(m.submittedAt)}</span>
                  <span className="body-6">
                    {m.receivedCount} of {m.expectedCount} received{m.missingCount ? `, ${m.missingCount} missing` : ""}
                    {m.unexpectedCount ? `, ${m.unexpectedCount} unexpected` : ""}
                  </span>
                  <StatusChip status={m.status} />
                </li>
              ))}
              {!q.data.manifests.length ? (
                <li className="py-2 body-6 text-muted">No manifests in this period.</li>
              ) : null}
            </ul>
          </Card>
          <Card title="Invoices">
            <ul className="flex flex-col divide-y divide-border">
              {q.data.invoices.map((i) => (
                <li key={i._id} className="flex items-center justify-between gap-2 py-2">
                  <span className="mono-data">{i.code}</span>
                  <span>{i.month}</span>
                  <span className="mono-data">{money(i.totalPaise)}</span>
                  <StatusChip status={i.status} />
                  <Button size="sm" variant="ghost" onClick={() => openFile(`/finance/invoices/${i._id}/pdf`)}>
                    PDF
                  </Button>
                </li>
              ))}
              {!q.data.invoices.length ? (
                <li className="py-2 body-6 text-muted">No invoices yet. They are issued monthly.</li>
              ) : null}
            </ul>
          </Card>
          <p className="caption-2 text-muted">
            COD is remitted weekly. {words("ACTUAL")} figures come from the ledger.
          </p>
        </>
      )}
    </div>
  );
}
