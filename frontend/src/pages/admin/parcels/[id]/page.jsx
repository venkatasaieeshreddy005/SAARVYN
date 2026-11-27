import { ParcelPage } from "@/components/domain/parcels.jsx";
export default function AdminParcel({ params }) {
  return <ParcelPage id={params.id} />;
}
