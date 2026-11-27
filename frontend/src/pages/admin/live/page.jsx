import { useState } from "react";
import { useApi } from "@/lib/auth.jsx";
import { LiveOps } from "@/components/domain/live-ops.jsx";
import { ErrorState, PageHeader, PageSkeleton, Select } from "@/components/ui/primitives.jsx";

/** Live operations for any live branch, chosen at the top. */
export default function AdminLivePage() {
  const q = useApi("/branches");
  const live = (q.data?.items ?? []).filter((b) => b.status === "ACTIVE");
  const [branch, setBranch] = useState("");
  const current = branch || live[0]?.code || "";
  return (
    <div className="flex flex-col gap-2">
      <PageHeader
        title="Live operations"
        description="Pick a branch to see its agents, routes and parcels right now."
        actions={
          live.length ? (
            <Select
              aria-label="Branch"
              value={current}
              onChange={(e) => setBranch(e.target.value)}
              options={live.map((b) => ({ value: b.code, label: `${b.city} (${b.code})` }))}
            />
          ) : null
        }
      />
      {q.isLoading ? (
        <PageSkeleton />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : current ? (
        <LiveOps key={current} branchId={current} />
      ) : (
        <p className="body-6 text-muted">No live branches yet.</p>
      )}
    </div>
  );
}
