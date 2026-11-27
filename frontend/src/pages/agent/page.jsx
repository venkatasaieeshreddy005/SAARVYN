import { LOCATION_CONSENT_VERSION } from "@saarvyn/shared";
import { Link } from "@/lib/router.jsx";
import { useRouter } from "@/lib/router.jsx";
import { useCallback, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { money } from "@/lib/format.js";
import { runOnline } from "@/lib/actions.js";
import { useRealtime } from "@/lib/socket.js";
import { StopSummary, navUrl, t } from "@/components/agent/stop-card.jsx";
import { Dialog, useToast } from "@/components/ui/overlays.jsx";
import { OtpInput } from "@/components/ui/rich.jsx";
import { Button, Card, Chip, ErrorState, PageSkeleton, Ph, Progress } from "@/components/ui/primitives.jsx";
function getPosition() {
  return new Promise((ok, no) => {
    if (!("geolocation" in navigator)) return no(new Error("This device has no location service."));
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy) }),
      () => no(new Error("Location permission was denied. Allow location to start your shift.")),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  });
}
/** Agent Today (03 §5): shift card, workload, cash in hand, next stop with Navigate, Call and Arrived. */
export default function AgentToday() {
  const q = useApi("/agent/today", { refetchInterval: 60_000 });
  const toast = useToast();
  const router = useRouter();
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(null);
  const [code, setCode] = useState("");
  const [confirmEnd, setConfirmEnd] = useState(false);
  useRealtime({}, ["/agent"]);
  const s = q.data?.nextStop ?? null;
  const arrive = useCallback(async () => {
    if (!s) return;
    setBusy("arrive");
    try {
      const loc = await getPosition().catch(() => undefined);
      await runOnline(() =>
        api(`/agent/stops/${s.routeId}/${s.seq}/arrive`, {
          body: { ...(loc ? { location: { lat: loc.lat, lng: loc.lng } } : {}) },
        }),
      );
      toast("Arrived. The customer has just been emailed the delivery code.");
      router.push(`/agent/stop/${s.routeId}-${s.seq}`);
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  }, [s, router, toast]);
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const needConsent = !d.agent.consent?.granted || d.agent.consent.version !== d.agent.consentVersion;
  const start = async () => {
    setBusy("start");
    try {
      const loc = await getPosition();
      const r = await api("/agent/shift/start", {
        body: {
          location: { lat: loc.lat, lng: loc.lng },
          consentVersion: d.agent.consentVersion ?? LOCATION_CONSENT_VERSION,
          ...(loc.accuracyM ? { accuracyM: loc.accuracyM } : {}),
          code,
        },
      });
      const n = r.day?.handedOver ?? 0;
      toast(
        `${r.status === "LATE" ? "Shift started (late)." : "Shift started."} ${n ? `${n} parcels handed over. ` : ""}Your route is ready.`,
      );
      setConsent(false);
      setCode("");
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  const left = d.workload.stops - d.workload.done;
  const requestCode = async () => {
    setBusy("request");
    try {
      const r = await api("/agent/shift/request-code", { method: "POST" });
      toast(
        r.alreadyRequested
          ? "Already asked. The warehouse operator has been told."
          : "The warehouse operator has been asked to send your start code.",
      );
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  const endShift = async () => {
    setBusy("end");
    try {
      const r = await api("/agent/shift/end", { method: "POST" });
      toast(
        r.movedToNewDay
          ? `Shift ended. ${r.movedToNewDay} parcel${r.movedToNewDay === 1 ? "" : "s"} went back to the customer to choose a new day. Return them to the warehouse.`
          : "Shift ended.",
      );
      setConfirmEnd(false);
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="title-3">{d.shift ? `${d.shift.start} to ${d.shift.end}` : "No shift today"}</p>
            <p className="caption-2 text-muted">
              {d.onShift
                ? `On shift since ${t(d.attendance?.checkInAt)}`
                : d.attendance?.checkOutAt
                  ? `Shift ended at ${t(d.attendance.checkOutAt)}`
                  : "Not started"}
            </p>
          </div>
          {d.onShift ? (
            <Button size="lg" variant="secondary" loading={busy === "end"} onClick={() => setConfirmEnd(true)}>
              End shift
            </Button>
          ) : null}
        </div>
      </Card>
      {d.shift && !d.started && !d.ended ? (
        <Card title="Start today's shift">
          <p className="body-4 text-muted">
            At the warehouse, ask the operator for your start code. It comes to your email. Enter it here; your parcels
            are then handed over and your route is ready. Stops and customers stay hidden until then.
          </p>
          <p className={`mt-2 caption-2 ${d.startCodeSent ? "text-success" : "text-muted"}`}>
            {d.startCodeSent
              ? "A code has been sent to your email."
              : d.codeRequestedAt
                ? `You asked for a code at ${t(d.codeRequestedAt)}. The warehouse operator has been told.`
                : "No code sent yet."}
          </p>
          {!d.startCodeSent ? (
            <Button
              variant="secondary"
              className="mt-3 w-full"
              loading={busy === "request"}
              onClick={requestCode}
              icon={<Ph.Bell size={20} />}
            >
              Request start code
            </Button>
          ) : null}
          <div className="mt-3">
            <OtpInput value={code} onChange={setCode} label="Start code" />
          </div>
          <Button
            size="lg"
            className="mt-3 w-full"
            loading={busy === "start"}
            disabled={code.length !== 6}
            disabledReason="Enter the 6 digit code"
            onClick={() => (needConsent ? setConsent(true) : start())}
            icon={<Ph.Play size={20} />}
          >
            Start shift
          </Button>
        </Card>
      ) : null}
      {d.toCollect ? (
        <Card>
          <p className="flex items-center gap-2 title-3">
            <Ph.Warehouse size={20} /> Collect {d.toCollect} parcel{d.toCollect === 1 ? "" : "s"} at the warehouse
          </p>
          <p className="body-4 text-muted">
            Your manager added {d.toCollect === 1 ? "a stop" : "stops"} after your shift started. The operator scans{" "}
            {d.toCollect === 1 ? "it" : "them"} to you on Dispatch handover; until then those stops wait.
          </p>
        </Card>
      ) : null}
      {d.pendingHandover ? (
        <Link
          href="/agent/handover"
          className="press flex min-h-tap items-center justify-between rounded-xl border border-warning bg-surface p-4"
        >
          <span className="title-3">Accept {d.pendingHandover} parcels from the warehouse</span>
          <Ph.CaretRight size={24} />
        </Link>
      ) : null}
      {!d.shift ? (
        <Card>
          <p className="title-3">No shift today.</p>
          <p className="body-4 text-muted">Your manager plans shifts; check Me for your next shift and leave.</p>
        </Card>
      ) : !d.started ? (
        <Card>
          <p className="title-3">
            Today: {d.workload.stops} stop{d.workload.stops === 1 ? "" : "s"}, {d.workload.units} units
          </p>
          <p className="body-4 text-muted">Your route and customers appear after you start your shift.</p>
        </Card>
      ) : (
        <>
          <Card>
            <div className="flex items-center justify-between">
              <p className="title-3" aria-live="polite">
                {d.workload.done} of {d.workload.stops} stops
              </p>
              <span className="caption-2 font-mono">{d.workload.units} units</span>
            </div>
            <div className="mt-2">
              <Progress
                value={d.workload.done}
                max={d.workload.stops || 1}
                label={`${left} stops left`}
                tone="success"
              />
            </div>
            <p className={`mt-2 body-4 ${d.workload.overShift ? "text-warning" : "text-muted"}`}>
              Estimated finish {t(d.workload.estimatedFinish)} · shift ends {t(d.workload.shiftEnd)}
              {d.workload.overShift
                ? ". You may run past your shift: you can keep delivering until you press End shift."
                : ""}
            </p>
            {d.workload.distanceKm ? (
              <p className="mt-2 body-4">
                Route <span className="mono-data">{d.workload.distanceKm} km</span> ·{" "}
                <span className="mono-data">
                  {Math.floor(d.workload.durationMin / 60)} h {d.workload.durationMin % 60} min
                </span>
                {d.workload.costPaise ? (
                  <>
                    {" "}
                    · cost <span className="mono-data">{money(d.workload.costPaise)}</span>
                  </>
                ) : null}
              </p>
            ) : null}
            <p className="mt-2 body-4">
              Cash in hand <span className="mono-data">{money(d.cashInHandPaise)}</span>
            </p>
          </Card>
          {s ? (
            <Card>
              <StopSummary s={s} />
              <div className="mt-4 grid grid-cols-2 gap-2">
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
                <Link
                  href={`/agent/stop/${s.routeId}-${s.seq}`}
                  className="press flex min-h-tap items-center justify-center gap-2 rounded-lg border border-border button-md"
                >
                  <Ph.Info size={20} /> Details
                </Link>
              </div>
              <Button
                size="lg"
                className="mt-2 w-full"
                loading={busy === "arrive"}
                disabled={!d.onShift}
                disabledReason="Start your shift first"
                onClick={arrive}
                icon={<Ph.MapPinLine size={20} />}
              >
                {s.status === "ARRIVED" || s.attempt ? "Continue at this stop" : "Arrived"}
              </Button>
            </Card>
          ) : d.workload.stops ? (
            <Card>
              <p className="title-3">All stops done.</p>
              <p className="body-4 text-muted">Bring failed parcels and cash back to the warehouse.</p>
            </Card>
          ) : (
            <Card>
              <p className="title-3">No stops assigned yet.</p>
              <p className="body-4 text-muted">Your route appears after the warehouse hands over your parcels.</p>
            </Card>
          )}
        </>
      )}
      <Chip tone="muted" className="self-start">
        Route and customers are simulated data
      </Chip>
      <Dialog
        open={confirmEnd}
        onOpenChange={setConfirmEnd}
        title="End your shift?"
        description={
          left > 0
            ? `${left} stop${left === 1 ? " is" : "s are"} not delivered. Those customers will be asked to choose a new day, and the parcels go back to the warehouse with you.`
            : "All stops are done. Remember to deposit cash and return any failed parcels."
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmEnd(false)}>
              Keep working
            </Button>
            <Button loading={busy === "end"} onClick={endShift}>
              End shift
            </Button>
          </>
        }
      />
      <Dialog
        open={consent}
        onOpenChange={setConsent}
        title="Location tracking"
        description="While your shift is on, SAARVYN records your location every 30 seconds so your manager can see progress and customers get accurate times. It stops when your shift ends. Locations are deleted after 30 days. You can withdraw consent in Me, but shifts that need tracking cannot then start."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConsent(false)}>
              Not now
            </Button>
            <Button loading={busy === "start"} onClick={start}>
              I agree, start shift
            </Button>
          </>
        }
      />
    </div>
  );
}
