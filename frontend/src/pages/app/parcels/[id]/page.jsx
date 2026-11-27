import { customerChangeClosed } from "@saarvyn/shared";
import { Link } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { day, money, words } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { CreateTicket } from "@/components/domain/tickets.jsx";
import { WindowPicker } from "@/components/domain/window-picker.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Chip,
  DefinitionList,
  ErrorState,
  Id,
  PageSkeleton,
  Ph,
  StatusChip,
  Timeline,
  WindowBadge,
} from "@/components/ui/primitives.jsx";
/** Customer parcel (03 §8): timeline, choose or change the window (few left badges, never counts), combine, report a problem. */
export default function CustomerParcel({ params }) {
  const { id } = params;
  const p = useApi(`/parcels/${id}`);
  const t = useApi(`/parcels/${id}/timeline`);
  const canChoose = p.data && ["AWAITING_SLOT", "SCHEDULED", "ATTEMPT_FAILED"].includes(p.data.status);
  const opts = useApi(canChoose ? `/parcels/${p.data._id}/slot-options` : null);
  const mine = useApi("/me/parcels");
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState(false);
  useRealtime({}, ["/parcels"]);
  if (p.isLoading) return <PageSkeleton />;
  if (p.error || !p.data) return <ErrorState error={p.error} onRetry={() => p.refetch()} />;
  const x = p.data;
  const combineWith = (mine.data?.chooseWindow ?? []).filter(
    (o) => o._id !== x._id && o.earliestDate === x.earliestDate,
  );
  const choose = async (date, window) => {
    setBusy(true);
    try {
      await api(`/parcels/${x._id}/${x.status === "SCHEDULED" ? "reschedule" : "reservation"}`, {
        body: { date, window },
      });
      toast(`Booked for ${day(date)}. We will remind you the evening before.`);
      await Promise.all([p.refetch(), opts.refetch(), t.refetch()]);
    } catch (e) {
      toast(e.message, "danger");
      await opts.refetch();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <Link href="/app" className="flex items-center gap-1 caption-1 text-muted">
        <Ph.ArrowLeft size={16} /> My parcels
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="heading-5">{x.partnerName ?? "Parcel"}</h1>
        <StatusChip status={x.status} />
      </div>
      <Card>
        <DefinitionList
          items={[
            ["Parcel ID", <Id key="i" value={x.code} />],
            [
              "Seller tracking ID",
              <span key="t" className="mono-data">
                {x.partnerTrackingId}
              </span>,
            ],
            [
              "Delivery",
              x.deliveryDate ? (
                <span key="d" className="flex items-center gap-2">
                  {day(x.deliveryDate)} <WindowBadge window={x.window} />
                </span>
              ) : (
                "Not booked yet"
              ),
            ],
            [
              "Address",
              x.address ? `${x.address.line1}, ${x.address.locality ?? ""}, ${x.address.city} ${x.address.pin}` : "—",
            ],
            ["Payment", x.codAmountPaise ? `Pay ${money(x.codAmountPaise)} on delivery, cash or UPI` : "Prepaid"],
          ]}
        />
        {x.windowSource === "AUTO" && x.status === "SCHEDULED" ? (
          <p className="mt-2 caption-2 text-muted">
            We picked this window for you because you had not chosen one. You can still change it.
          </p>
        ) : null}
      </Card>
      {x.status === "OUT_FOR_DELIVERY" && x.otp ? (
        <Card title="Your delivery code">
          <p className="heading-2 font-mono tracking-widest">{x.otp}</p>
          <p className="caption-2 text-muted">Share it with the agent only when you have the parcel in hand.</p>
        </Card>
      ) : null}
      {canChoose ? (
        <Card title={x.status === "SCHEDULED" ? "Change your window" : "Choose your window"}>
          {customerChangeClosed(x) ? (
            <p className="body-6 text-muted">{customerChangeClosed(x)}</p>
          ) : opts.isLoading ? (
            <PageSkeleton rows={2} />
          ) : opts.error || !opts.data ? (
            <ErrorState error={opts.error} onRetry={() => opts.refetch()} />
          ) : (
            <WindowPicker
              days={opts.data.days}
              current={{ date: x.deliveryDate, window: x.window }}
              onConfirm={choose}
              busy={busy}
            />
          )}
        </Card>
      ) : null}
      {combineWith.length && x.status === "AWAITING_SLOT" ? (
        <Card title="Get them together">
          <p className="body-6">
            {combineWith.length} more parcel{combineWith.length > 1 ? "s are" : " is"} ready at the same time. One
            visit, one code.
          </p>
          <Button
            className="mt-3"
            variant="secondary"
            onClick={() =>
              api(`/parcels/${x._id}/combine`, { body: { withParcelIds: combineWith.map((o) => o._id) } }).then(
                () => {
                  toast("Combined. Choose one window for all of them.");
                  void mine.refetch();
                },
                (e) => toast(e.message, "danger"),
              )
            }
          >
            Deliver together
          </Button>
        </Card>
      ) : null}
      <Card title="History">
        {t.data ? (
          <Timeline items={t.data.events.filter((e) => e.to).map((e) => ({ at: e.at, title: words(e.to) }))} />
        ) : (
          <PageSkeleton rows={3} />
        )}
      </Card>
      <div className="flex flex-wrap gap-2">
        <Link
          href="/app/preferences"
          className="press inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 button-sm"
        >
          <Ph.DoorOpen size={16} /> Gate instructions and alternate recipients
        </Link>
        <Button variant="secondary" size="sm" icon={<Ph.Lifebuoy size={16} />} onClick={() => setTicket(true)}>
          Report a problem
        </Button>
        {x.onTime === false ? <Chip tone="warning">Delivered outside your window</Chip> : null}
      </div>
      <CreateTicket open={ticket} onOpenChange={setTicket} parcelId={x.code} />
    </div>
  );
}
