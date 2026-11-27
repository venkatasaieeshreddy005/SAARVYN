import { CodReconciliation } from "@/components/domain/cod.jsx";
import { PageHeader } from "@/components/ui/primitives.jsx";
export default function WarehouseCod() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Cash deposits"
        description="Agents hand over cash at the end of the day. Count it and record the amount."
      />
      <CodReconciliation allowDeposit />
    </div>
  );
}
