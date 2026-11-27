import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { Narrow } from "@/components/public/site.jsx";
import { Stars } from "@/components/domain/feedback.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import { Button, ErrorState, Field, PageSkeleton, Ph, Textarea } from "@/components/ui/primitives.jsx";

/** Public feedback page from the email link: five questions, 1 to 5 stars each, an optional comment. */
export default function FeedbackPage({ params }) {
  const { token } = params;
  const q = useApi(`/public/feedback/${token}`);
  const toast = useToast();
  const [ratings, setRatings] = useState({});
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !q.data)
    return (
      <Narrow title="Rate your delivery">
        <ErrorState error={q.error} />
      </Narrow>
    );
  const d = q.data;
  const complete = d.questions.every((x) => ratings[x.key]);
  if (done || d.submitted)
    return (
      <Narrow title="Thank you" description="Your ratings help us choose better routes and train our agents.">
        <div className="card flex items-center gap-3 p-6">
          <Ph.CheckCircle size={28} className="text-success" />
          <p className="body-5">Feedback for parcel {d.parcelCode} is in.</p>
        </div>
      </Narrow>
    );
  if (d.expired)
    return <Narrow title="This link has expired" description="Feedback can be given within 3 days of delivery." />;
  const submit = async () => {
    setBusy(true);
    try {
      await api(`/public/feedback/${token}`, {
        body: { ratings, ...(comment.trim() ? { comment: comment.trim() } : {}) },
      });
      setDone(true);
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Narrow
      title="Rate your delivery"
      description={`Parcel ${d.parcelCode}${d.agentFirstName ? `, delivered by ${d.agentFirstName}` : ""}. Five quick questions.`}
    >
      <div className="card flex flex-col gap-5 p-6">
        {d.questions.map((x, i) => (
          <div key={x.key} className="flex flex-col gap-2">
            <p className="title-4">
              {i + 1}. {x.label}
            </p>
            <Stars
              value={ratings[x.key] ?? 0}
              onChange={(n) => setRatings((r) => ({ ...r, [x.key]: n }))}
              label={x.label}
              size={30}
            />
          </div>
        ))}
        <Field label="Anything to add? (optional)">
          {(f) => (
            <Textarea id={f.id} rows={3} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />
          )}
        </Field>
        <Button size="lg" loading={busy} disabled={!complete} disabledReason="Rate all five questions" onClick={submit}>
          Send feedback
        </Button>
      </div>
    </Narrow>
  );
}
