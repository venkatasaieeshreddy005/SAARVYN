import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { istToday, money } from "@/lib/format.js";
import { DataTable, col } from "../ui/data-table.jsx";
import { Dialog, useToast } from "../ui/overlays.jsx";
import { Button, Chip, ErrorState, Field, Input, KpiTile, PageSkeleton, StatusChip } from "../ui/primitives.jsx";
/** COD reconciliation (03 §3 /branch/cod, §4 cash deposits): expected vs deposited cash per agent, UPI references, mismatches. */
export function CodReconciliation({ allowDeposit }) {
  const [date, setDate] = useState(istToday());
  const q = useApi(`/cod/reconciliation?date=${date}`);
  const { can } = useAuth();
  const toast = useToast();
  const [dep, setDep] = useState(null);
  const [counted, setCounted] = useState("");
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const t = q.data.totals;
  const mismatches = q.data.rows.filter((r) => r.status === "MISMATCH").length;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end gap-4">
        <Field label="Date">
          {(f) => (
            <Input id={f.id} type="date" max={istToday()} value={date} onChange={(e) => setDate(e.target.value)} />
          )}
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <KpiTile label="Cash collected" value={money(t.cash)} basis="ACTUAL" />
        <KpiTile label="UPI collected" value={money(t.upi)} basis="ACTUAL" />
        <KpiTile label="Cash deposited" value={money(t.deposited)} basis="ACTUAL" />
        <KpiTile label="Mismatches" value={mismatches} deltaTone={mismatches ? "danger" : "success"} />
      </div>
      <DataTable
        rows={q.data.rows}
        rowKey={(r) => r.agent.id}
        serverSearch={false}
        exportName={`cod-${date}`}
        columns={[
          col("agent", "Agent", (r) => `${r.agent.name} ${r.agent.code}`),
          col("expectedCashPaise", "Expected cash", (r) => (
            <span className="mono-data">{money(r.expectedCashPaise)}</span>
          )),
          col("depositedPaise", "Deposited", (r) => <span className="mono-data">{money(r.depositedPaise)}</span>),
          col("diff", "Difference", (r) => {
            const d = r.depositedPaise - r.expectedCashPaise;
            return (
              <span className={`mono-data ${d < 0 ? "text-danger" : d > 0 ? "text-warning" : ""}`}>{money(d)}</span>
            );
          }),
          col("upiPaise", "UPI", (r) => <span className="mono-data">{money(r.upiPaise)}</span>),
          col("upiRefs", "UPI references", (r) =>
            r.upiRefs.length ? (
              <span className="font-mono caption-4">
                {r.upiRefs.slice(0, 3).join(", ")}
                {r.upiRefs.length > 3 ? ` and ${r.upiRefs.length - 3} more` : ""}
              </span>
            ) : (
              "—"
            ),
          ),
          col("status", "Status", (r) => <StatusChip status={r.status === "NONE" ? "NO_COD" : r.status} />),
          ...(allowDeposit && can("cod.deposit")
            ? [
                col("act", "", (r) =>
                  r.expectedCashPaise > r.depositedPaise ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setDep(r);
                        setCounted(String((r.expectedCashPaise - r.depositedPaise) / 100));
                      }}
                    >
                      Record deposit
                    </Button>
                  ) : null,
                ),
              ]
            : []),
        ]}
        empty={{ title: "No COD today", text: "Cash and UPI collections appear here as agents deliver." }}
      />
      <p className="caption-2 text-muted">
        <Chip>ACTUAL</Chip> Cash is counted at the warehouse. A mismatch opens a cash incident automatically.
      </p>
      <Dialog
        open={!!dep}
        onOpenChange={(o) => !o && setDep(null)}
        title={`Cash deposit from ${dep?.agent.name ?? ""}`}
        description={
          dep ? `Expected ${money(dep.expectedCashPaise - dep.depositedPaise)} still to deposit.` : undefined
        }
        footer={
          <Button
            disabled={!counted}
            disabledReason="Enter the counted cash"
            onClick={() =>
              api("/cod/deposits", {
                body: { agentId: dep.agent.id, countedCashPaise: Math.round(Number(counted) * 100), date },
              }).then(
                (r) => {
                  toast(
                    r.status === "MISMATCH"
                      ? "Recorded. The amounts do not match, so an incident was opened."
                      : "Deposit recorded.",
                  );
                  setDep(null);
                  void q.refetch();
                },
                (e) => toast(e.message, "danger"),
              )
            }
          >
            Record deposit
          </Button>
        }
      >
        <Field label="Counted cash in rupees">
          {(f) => (
            <Input
              id={f.id}
              type="number"
              step="0.01"
              min={0}
              value={counted}
              onChange={(e) => setCounted(e.target.value)}
              className="font-mono"
            />
          )}
        </Field>
      </Dialog>
    </div>
  );
}
