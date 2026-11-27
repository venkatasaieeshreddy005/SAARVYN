import { Link } from "@/lib/router.jsx";
import { useApi } from "@/lib/auth.jsx";
import { when, words } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { TicketsView } from "@/components/domain/tickets.jsx";
import { Card, Id, KpiTile, Skeleton } from "@/components/ui/primitives.jsx";
/** Support queue (03 §6): open tickets by priority and reply deadline, delayed parcels, failed deliveries today, OTP locks. */
export default function SupportQueue() {
  const q = useApi("/support/queue", { refetchInterval: 60_000 });
  useRealtime({}, ["/support/queue"]);
  const list = (items, empty) =>
    items.length ? (
      <ul className="flex flex-col gap-1">
        {items.slice(0, 8).map((i) => (
          <li key={i._id} className="flex items-center justify-between gap-2">
            <Link href={`/support/parcels/${i.code}`} className="underline">
              <Id value={i.code} />
            </Link>
            <span className="caption-5 text-muted">{i.sub}</span>
          </li>
        ))}
      </ul>
    ) : (
      <p className="body-6 text-muted">{empty}</p>
    );
  return (
    <div className="flex flex-col gap-6">
      {q.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : q.data ? (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <KpiTile label="Open tickets" value={q.data.tickets.length} />
            <KpiTile label="Delayed parcels" value={q.data.delayed.length} />
            <KpiTile label="Failed today" value={q.data.failedToday.length} />
            <KpiTile
              label="OTP locks"
              value={q.data.otpLocks.length}
              deltaTone={q.data.otpLocks.length ? "danger" : undefined}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card title="Delayed parcels">
              {list(
                q.data.delayed.map((d) => ({ ...d, sub: d.window })),
                "Nothing running late.",
              )}
            </Card>
            <Card title="Failed deliveries today">
              {list(
                q.data.failedToday.map((d) => ({ ...d, sub: words(d.lastFailureReason) })),
                "No failed deliveries yet today.",
              )}
            </Card>
            <Card title="OTP locks">
              {list(
                q.data.otpLocks.map((d) => ({ ...d, sub: when(d.at) })),
                "No locked codes.",
              )}
            </Card>
          </div>
        </>
      ) : null}
      <TicketsView
        title="Tickets"
        description="Sorted by reply deadline. Replies are due within 4 hours."
        base="/support"
      />
    </div>
  );
}
