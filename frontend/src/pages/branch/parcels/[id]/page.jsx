import { ParcelPage } from "@/components/domain/parcels.jsx";
export default function BranchParcel({ params }) {
  return <ParcelPage id={params.id} />;
}
