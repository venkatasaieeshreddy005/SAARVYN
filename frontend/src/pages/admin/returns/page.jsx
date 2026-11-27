import { ReturnsTable } from "@/components/domain/returns.jsx";
import { PageHeader } from "@/components/ui/primitives.jsx";
export default function AdminReturns() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Returns" description="Return pickups and exchanges across all branches." />
      <ReturnsTable />
    </div>
  );
}
