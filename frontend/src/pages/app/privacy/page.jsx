import { DATA_REQUEST_TYPES } from "@saarvyn/shared";
import { useState } from "react";
import { api, openFile } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { day, when, words } from "@/lib/format.js";
import { DATA_REQUEST_LABEL } from "@/components/domain/data-request-types.js";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  ErrorState,
  Field,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
  StatusChip,
  Textarea,
} from "@/components/ui/primitives.jsx";
/** My data (03 §8, 12 §4): download my data, request correction or deletion, consent history. */
export default function MyData() {
  const q = useApi("/me/data-requests");
  const toast = useToast();
  const [type, setType] = useState("CORRECTION");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="My data"
        description="Your rights under the Digital Personal Data Protection Act. We reply within 30 days."
      />
      <Card title="Download my data">
        <p className="body-6">A JSON file with your profile, addresses, preferences, parcels and support messages.</p>
        <Button
          className="mt-3"
          icon={<Ph.DownloadSimple size={16} />}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            await api("/me/data-export", { method: "POST" }).then(
              (r) =>
                r.downloadUrl
                  ? openFile(r.downloadUrl.replace("/api/v1", ""), "saarvyn-my-data.json")
                  : toast("Your export is being prepared. We will email you."),
              (e) => toast(e.message, "danger"),
            );
            setBusy(false);
            void q.refetch();
          }}
        >
          Download my data
        </Button>
      </Card>
      <Card title="Make a request">
        <div className="flex flex-col gap-3">
          <Field label="Request">
            {(f) => (
              <Select
                id={f.id}
                value={type}
                onChange={(e) => setType(e.target.value)}
                options={DATA_REQUEST_TYPES.filter((t) => t !== "ACCESS").map((t) => ({
                  value: t,
                  label: DATA_REQUEST_LABEL[t],
                }))}
              />
            )}
          </Field>
          <Field
            label="Details"
            description={type === "ERASURE" ? "Erasure runs once all your parcels are closed." : undefined}
          >
            {(f) => (
              <Textarea
                id={f.id}
                aria-describedby={f.describedBy}
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            )}
          </Field>
          <Button
            className="self-start"
            onClick={() =>
              api("/me/data-requests", { body: { type, notes } }).then(
                () => {
                  toast("Request received. We emailed you a confirmation.");
                  setNotes("");
                  void q.refetch();
                },
                (e) => toast(e.message, "danger"),
              )
            }
          >
            Send request
          </Button>
        </div>
      </Card>
      <Card title="My requests">
        <ul className="flex flex-col divide-y divide-border">
          {q.data.items.map((r) => (
            <li key={r._id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="mono-data">{r.code}</span>
              <span className="body-6">{DATA_REQUEST_LABEL[r.type]}</span>
              <StatusChip status={r.status} />
              <span className="caption-5 text-muted">Due {day(r.dueAt.slice(0, 10))}</span>
            </li>
          ))}
          {!q.data.items.length ? <li className="py-2 body-6 text-muted">No requests yet.</li> : null}
        </ul>
      </Card>
      <Card title="Consent history">
        <ul className="flex flex-col gap-1">
          {q.data.consents.map((c, i) => (
            <li key={i} className="body-6">
              {words(c.type)} {c.version}: {c.granted ? "given" : "withdrawn"} on {when(c.at)}
            </li>
          ))}
          {!q.data.consents.length ? (
            <li className="body-6 text-muted">You gave consent to the privacy notice when you first signed in.</li>
          ) : null}
        </ul>
      </Card>
    </div>
  );
}
