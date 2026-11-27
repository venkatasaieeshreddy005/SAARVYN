import { Narrow } from "@/components/public/site.jsx";
import { GuestView } from "./guest-view.jsx";

export default function GuestPage({ params, searchParams }) {
  const { token } = params;
  const { return: returnId } = searchParams;
  return (
    <Narrow title="Your delivery">
      <GuestView token={token} returnId={returnId} />
    </Narrow>
  );
}
