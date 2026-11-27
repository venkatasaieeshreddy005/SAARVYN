import { CodReconciliation } from "@/components/domain/cod.jsx";
import { PageHeader } from "@/components/ui/primitives.jsx";
export default function BranchCod() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="COD reconciliation"
        description="Expected against deposited cash per agent, with UPI references. Reconciled every evening, remitted weekly."
      />
      <CodReconciliation />
    </div>
  );
}
