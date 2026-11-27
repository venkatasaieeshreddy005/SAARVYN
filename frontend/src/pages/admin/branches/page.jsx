import { BRANCH_STATUSES } from "@saarvyn/shared";
import { useRouter } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { words } from "@/lib/format.js";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { ConfirmDialog, useReauth, useToast } from "@/components/ui/overlays.jsx";
import { Button, ErrorState, PageHeader, PageSkeleton, Ph, StatusChip } from "@/components/ui/primitives.jsx";
export default function BranchesPage() {
  const q = useApi("/branches");
  const { can, viewAs } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const { withReauth, reauthDialog } = useReauth();
  const [confirm, setConfirm] = useState(null);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const act = async (b, action) => {
    try {
      await withReauth(() => api(`/branches/${b.id}/${action}`, { method: "POST" }));
      toast(`${b.city} ${action === "pause" ? "paused" : action === "resume" ? "resumed" : "deactivated"}.`);
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Branches"
        description="Live, planned and paused branches. Launch a planned city with the six step wizard."
        actions={
          can("branch.create") ? (
            <Button icon={<Ph.RocketLaunch size={16} />} onClick={() => router.push("/admin/branches/new")}>
              Launch branch
            </Button>
          ) : null
        }
      />
      <DataTable
        rows={q.data.items}
        serverSearch={false}
        filters={[
          { key: "status", label: "Status", options: BRANCH_STATUSES.map((s) => ({ value: s, label: words(s) })) },
        ]}
        onRowClick={(b) =>
          router.push(
            b.status === "PLANNED" || b.status === "DRAFT"
              ? `/admin/branches/${b.id}/launch`
              : `/admin/branches/${b.id}`,
          )
        }
        exportName="branches"
        columns={[
          col("code", "Code", (b) => <span className="mono-data">{b.code}</span>, { sort: true }),
          col("city", "City", undefined, { sort: true }),
          col("status", "Status", (b) => <StatusChip status={b.status} />),
          col(
            "manager",
            "Manager",
            (b) =>
              b.manager ?? (b.status === "ACTIVE" ? <span className="text-warning">You act as manager</span> : "—"),
          ),
          col("agents", "Agents"),
          col("pinCount", "PIN codes"),
          col("parcelsToday", "Parcels today", undefined, { sort: true }),
          col("health", "Health", (b) => (b.health ? <span className="mono-data">{b.health.toFixed(1)}</span> : "—"), {
            sort: true,
          }),
          col("actions", "Actions", (b) => (
            <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
              {can("branch.viewAs") && ["ACTIVE", "PAUSED"].includes(b.status) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await viewAs(b.id);
                    router.push("/branch");
                  }}
                >
                  View as
                </Button>
              ) : null}
              {can("branch.pause") && b.status === "ACTIVE" ? (
                <Button size="sm" variant="ghost" onClick={() => setConfirm({ b, action: "pause" })}>
                  Pause
                </Button>
              ) : null}
              {can("branch.pause") && b.status === "PAUSED" ? (
                <Button size="sm" variant="ghost" onClick={() => setConfirm({ b, action: "resume" })}>
                  Resume
                </Button>
              ) : null}
              {can("branch.deactivate") && ["ACTIVE", "PAUSED"].includes(b.status) ? (
                <Button size="sm" variant="ghost" onClick={() => setConfirm({ b, action: "deactivate" })}>
                  Deactivate
                </Button>
              ) : null}
            </div>
          )),
        ]}
        empty={{ title: "No branches yet", text: "Launch your first branch to start taking manifests." }}
      />
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm ? `${words(confirm.action)} ${confirm.b.city}` : ""}
        consequence={
          confirm?.action === "pause"
            ? "New manifests for this branch are rejected and no new windows open. Parcels already scheduled are still delivered."
            : confirm?.action === "resume"
              ? "The branch accepts manifests and opens windows again."
              : "Deactivation is blocked while live parcels or returns exist. Staff lose access and the service area is freed."
        }
        confirmLabel={confirm ? words(confirm.action) : ""}
        danger={confirm?.action !== "resume"}
        onConfirm={() => confirm && act(confirm.b, confirm.action)}
      />
      {reauthDialog}
    </div>
  );
}
