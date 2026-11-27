import { ParcelsTable } from "@/components/domain/parcels.jsx";
import { PageHeader } from "@/components/ui/primitives.jsx";
export default function AdminParcels() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Parcels"
        description="Search any of the three codes, customer name or the last 4 digits of the phone, across all branches."
      />
      <ParcelsTable base="/admin/parcels" />
    </div>
  );
}
