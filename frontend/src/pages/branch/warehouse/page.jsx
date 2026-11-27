import { WarehouseOverview } from "@/components/domain/warehouse-overview.jsx";
import { PageHeader } from "@/components/ui/primitives.jsx";
export default function BranchWarehouse() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Warehouse" description="Inventory, dwell time and capacity for your hub." />
      <WarehouseOverview />
    </div>
  );
}
