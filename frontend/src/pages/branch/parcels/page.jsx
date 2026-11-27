import { ParcelsTable } from "@/components/domain/parcels.jsx";
import { PageHeader } from "@/components/ui/primitives.jsx";
export default function BranchParcels() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Parcels"
        description="Every parcel in your branch. Search by any code or the last 4 digits of the phone."
      />
      <ParcelsTable base="/branch/parcels" showBranch={false} />
    </div>
  );
}
