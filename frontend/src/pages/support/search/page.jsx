import { Link } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { Dialog, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Id,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  StatusChip,
  Textarea,
} from "@/components/ui/primitives.jsx";
/** Support search (03 §6): customers and parcels across branches; reveal contact details (logged). */
export default function SupportSearch() {
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const r = useApi(term.length >= 2 ? `/support/search?q=${encodeURIComponent(term)}` : null);
  const { can } = useAuth();
  const toast = useToast();
  const [reveal, setReveal] = useState(null);
  const [why, setWhy] = useState("");
  const [shown, setShown] = useState({});
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Search"
        description="Find customers by name, phone last 4 or email, and parcels by any code."
      />
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setTerm(q.trim());
        }}
      >
        <Field label="Search">
          {(f) => (
            <Input
              id={f.id}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Priya, 3210, SAR-HYD-2026-000123"
            />
          )}
        </Field>
        <Button
          type="submit"
          icon={<Ph.MagnifyingGlass size={16} />}
          disabled={q.trim().length < 2}
          disabledReason="Type at least 2 characters"
        >
          Search
        </Button>
      </form>
      {!term ? (
        <EmptyState
          icon={<Ph.MagnifyingGlass size={32} />}
          title="Search to begin"
          text="Results come from every branch you may see."
        />
      ) : r.isLoading ? (
        <PageSkeleton rows={4} />
      ) : r.error || !r.data ? (
        <ErrorState error={r.error} onRetry={() => r.refetch()} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title={`Customers (${r.data.customers.length})`}>
            <ul className="flex flex-col divide-y divide-border">
              {r.data.customers.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="flex flex-col">
                    <span className="body-5">
                      {c.name} <span className="caption-4 font-mono text-muted">{c.code}</span>
                    </span>
                    <span className="caption-5 font-mono text-muted">
                      {shown[c.id]?.phone ?? c.phone} · {shown[c.id]?.email ?? c.email}
                    </span>
                  </span>
                  {can("support.revealContact") && !shown[c.id] ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setReveal({ id: c.id, name: c.name });
                        setWhy("");
                      }}
                    >
                      Reveal contact
                    </Button>
                  ) : null}
                </li>
              ))}
              {!r.data.customers.length ? <li className="py-2 body-6 text-muted">No customers match.</li> : null}
            </ul>
          </Card>
          <Card title={`Parcels (${r.data.parcels.length})`}>
            <ul className="flex flex-col divide-y divide-border">
              {r.data.parcels.map((p) => (
                <li key={p._id} className="flex items-center justify-between gap-2 py-2">
                  <Link href={`/support/parcels/${p.code}`} className="underline">
                    <Id value={p.code} />
                  </Link>
                  <span className="caption-4 font-mono text-muted">{p.partnerTrackingId}</span>
                  <StatusChip status={p.status} />
                </li>
              ))}
              {!r.data.parcels.length ? <li className="py-2 body-6 text-muted">No parcels match.</li> : null}
            </ul>
          </Card>
        </div>
      )}
      <Dialog
        open={!!reveal}
        onOpenChange={(o) => !o && setReveal(null)}
        title={`Reveal contact for ${reveal?.name ?? ""}`}
        description="The reason is logged in the audit trail."
        footer={
          <Button
            disabled={!why.trim()}
            disabledReason="Give a reason"
            onClick={() =>
              api("/support/reveal-contact", {
                body: { customerId: reveal.id, reason: why },
              }).then(
                (x) => {
                  setShown({ ...shown, [reveal.id]: x });
                  setReveal(null);
                },
                (e) => toast(e.message, "danger"),
              )
            }
          >
            Reveal
          </Button>
        }
      >
        <Field label="Reason" required>
          {(f) => <Textarea id={f.id} rows={2} value={why} onChange={(e) => setWhy(e.target.value)} />}
        </Field>
      </Dialog>
    </div>
  );
}
