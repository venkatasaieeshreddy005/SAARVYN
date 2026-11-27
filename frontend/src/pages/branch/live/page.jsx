import { LiveOps } from "@/components/domain/live-ops.jsx";
import { PageHeader } from "@/components/ui/primitives.jsx";

/** Live operations for the manager's own branch. */
export default function BranchLivePage() {
  return (
    <div className="flex flex-col gap-2">
      <PageHeader
        title="Live operations"
        description="Where every agent is, what is delivered and what is left today. Updates by itself."
      />
      <LiveOps />
    </div>
  );
}
