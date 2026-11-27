import { Narrow } from "@/components/public/site.jsx";
import { TrackForm } from "@/components/public/track-form.jsx";

export default function TrackPage({ searchParams }) {
  const { code } = searchParams;
  return (
    <Narrow
      title="Track a parcel"
      description="Enter the parcel ID or the order ID from the seller, plus the last 4 digits of your phone number."
    >
      <div className="card p-6">
        <TrackForm initialCode={code ?? ""} />
      </div>
    </Narrow>
  );
}
