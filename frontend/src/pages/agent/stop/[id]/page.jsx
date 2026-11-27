import { Link } from "@/lib/router.jsx";
import { useCallback, useState } from "react";
import { api } from "@/lib/api.js";
import { runOnline } from "@/lib/actions.js";
import { StopSummary, navUrl } from "@/components/agent/stop-card.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import { Button, Card, Chip, ErrorState, Id, PageSkeleton, Ph } from "@/components/ui/primitives.jsx";
import { useStop } from "./stop-data.js";
/** Stop (03 §5): customer, masked phone, address, gate instructions, parcels, COD due; Navigate, Call, Arrived, Deliver, Cannot deliver. */
export default function StopPage({ params }) {
  const { id } = params;
  const { routeId, seq, key, q } = useStop(id);
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  const [phone, setPhone] = useState(null);
  const s = q.data;
  const arrived = !!s?.attempt || s?.status === "ARRIVED";
  const arrive = useCallback(async () => {
    setBusy("arrive");
    try {
      await runOnline(() => api(`/agent/stops/${routeId}/${seq}/arrive`, { body: {} }));
      toast("Arrived. The customer has just been emailed the delivery code.");
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  }, [routeId, seq, q, toast]);
  const call = useCallback(async () => {
    if (!s?.attempt) return toast("Mark arrived first. The number is shown only at an active stop.", "info");
    try {
      const r = await api(`/agent/attempts/${s.attempt.id}/call`, { method: "POST" });
      setPhone(r.phone);
      window.location.href = `tel:${r.phone}`;
    } catch (e) {
      toast(e.message, "danger");
    }
  }, [s, toast]);
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !s) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const done = ["DONE", "FAILED"].includes(s.status);
  return (
    <div className="flex flex-col gap-4">
      <Link href="/agent/route" className="flex items-center gap-1 caption-1 text-muted">
        <Ph.ArrowLeft size={16} /> Route
      </Link>
      <Card>
        <StopSummary s={s} />
      </Card>
      <Card title="Parcels">
        <ul className="flex flex-col gap-2">
          {s.parcels.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2">
              <Id value={p.code} />
              <Chip>Class {p.class}</Chip>
              {s.attempt?.scannedParcelIds.includes(p.id) ? <Chip tone="success">Scanned</Chip> : null}
            </li>
          ))}
          {s.returns.map((r) => (
            <li key={r.id} className="flex items-center gap-2">
              <Id value={r.code} /> <Chip tone="info">Pickup</Chip>
              <Link href={`/agent/returns?open=${r.id}`} className="caption-1 underline">
                Open pickup
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      <div className="grid grid-cols-2 gap-2">
        {s.location ? (
          <a
            href={navUrl(s.location)}
            target="_blank"
            rel="noopener noreferrer"
            className="press flex min-h-tap items-center justify-center gap-2 rounded-lg border border-border button-md"
          >
            <Ph.NavigationArrow size={20} /> Navigate
          </a>
        ) : null}
        <Button size="lg" variant="secondary" onClick={call} icon={<Ph.Phone size={20} />}>
          {phone ?? "Call customer"}
        </Button>
      </div>
      {s.customer?.phone ? (
        <p className="caption-2 text-muted">
          Customer number {s.customer.phone}. The full number is shown once you call, and the call is logged.
        </p>
      ) : null}
      {done ? (
        <Chip tone={s.status === "DONE" ? "success" : "danger"}>
          {s.status === "DONE" ? "Delivered" : "Not delivered"}
        </Chip>
      ) : !arrived ? (
        <Button
          size="lg"
          className="w-full"
          loading={busy === "arrive"}
          onClick={arrive}
          icon={<Ph.MapPinLine size={20} />}
        >
          Arrived
        </Button>
      ) : (
        <div className="grid grid-cols-1 gap-2">
          {s.parcels.length ? (
            <Link
              href={`/agent/stop/${key}/deliver`}
              className="press flex min-h-tap items-center justify-center gap-2 rounded-lg bg-accent button-lg text-accent-contrast"
            >
              <Ph.CheckCircle size={20} /> Deliver
            </Link>
          ) : null}
          <Link
            href={`/agent/stop/${key}/fail`}
            className="press flex min-h-tap items-center justify-center gap-2 rounded-lg border border-danger button-lg text-danger"
          >
            <Ph.XCircle size={20} /> Cannot deliver
          </Link>
        </div>
      )}
    </div>
  );
}
