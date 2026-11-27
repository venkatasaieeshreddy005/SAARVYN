import { ParcelsTable } from "@/components/domain/parcels.jsx";
import { PageHeader } from "@/components/ui/primitives.jsx";
export default function PartnerShipments() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Shipments"
        description="Search by your tracking ID, your order ID or the SAARVYN ID. Cancel is possible until the parcel is out for delivery."
      />
      <ParcelsTable base="/partner/shipments" />
    </div>
  );
}
