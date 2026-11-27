import { ParcelPage } from "@/components/domain/parcels.jsx";
export default function SupportParcel({ params }) {
  return <ParcelPage id={params.id} />;
}
