import { Link } from "@/lib/router.jsx";
import { useApi } from "@/lib/auth.jsx";
import { useRealtime } from "@/lib/socket.js";
import { CustomerParcelCard } from "@/components/domain/customer-parcel-card.jsx";
import { EmptyState, ErrorState, Id, PageHeader, PageSkeleton, Ph, StatusChip } from "@/components/ui/primitives.jsx";
/** My parcels (03 §8): grouped cards, action needed first. */
export default function MyParcels() {
  const q = useApi("/me/parcels");
  useRealtime({}, ["/me/parcels"]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const groups = [
    ["Choose a window", d.chooseWindow],
    ["Out for delivery", d.outForDelivery],
    ["Scheduled", d.scheduled],
    ["Delivered in the last 30 days", d.delivered],
  ];
  const any = groups.some(([, g]) => g.length) || d.returns.length;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="My parcels" description="Everything coming to you through SAARVYN." />
      {d.prioritySlotCredit ? (
        <p className="body-5 text-success">We missed a window for you, so your next delivery gets priority.</p>
      ) : null}
      {!any ? (
        <EmptyState
          icon={<Ph.Package size={32} />}
          title="No parcels yet"
          text="When a seller ships with SAARVYN, your parcels appear here and we email you to choose a window."
        />
      ) : null}
      {groups.map(([title, items]) =>
        items.length ? (
          <section key={title} className="flex flex-col gap-3" aria-label={title}>
            <h2 className="heading-6">{title}</h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {items.map((p) => (
                <CustomerParcelCard key={p._id} p={p} />
              ))}
            </div>
          </section>
        ) : null,
      )}
      {d.returns.length ? (
        <section className="flex flex-col gap-3" aria-label="Returns">
          <h2 className="heading-6">Returns</h2>
          <ul className="flex flex-col gap-2">
            {d.returns.map((r) => (
              <li key={r._id}>
                <Link
                  href={`/app/returns/${r._id}`}
                  className="card press flex items-center justify-between gap-2 p-4 hover:bg-surface-hover"
                >
                  <Id value={r.code} />
                  <span className="body-6">{r.reason}</span>
                  <StatusChip status={r.status} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
