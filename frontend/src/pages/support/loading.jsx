import { PageSkeleton } from "@/components/ui/primitives.jsx";
/** Shown at once while the next page loads, so every click gives instant feedback. */
export default function Loading() {
  return <PageSkeleton />;
}
