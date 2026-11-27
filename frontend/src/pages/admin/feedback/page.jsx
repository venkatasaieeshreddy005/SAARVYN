import { FeedbackDashboard } from "@/components/domain/feedback.jsx";
import { PageHeader } from "@/components/ui/primitives.jsx";

/** Customer feedback: five star ratings after each delivery, by question, agent and day. */
export default function FeedbackPage() {
  return (
    <div className="flex flex-col gap-2">
      <PageHeader
        title="Customer feedback"
        description="After each delivery customers rate five questions with stars. The link works for 3 days."
      />
      <FeedbackDashboard admin />
    </div>
  );
}
