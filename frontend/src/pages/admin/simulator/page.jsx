import { partnerSimulatorPushBody } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { addDays, istToday, when } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { ConfirmDialog, Drawer, useReauth, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Checkbox,
  Chip,
  DefinitionList,
  ErrorState,
  Field,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
  cx,
} from "@/components/ui/primitives.jsx";
/** Partner Simulator and live simulation (03 §2, 11 §Simulator). Demo mode only. */
export default function SimulatorPage() {
  const status = useApi("/demo/simulator/status", { refetchInterval: 5000 });
  const toast = useToast();
  const { withReauth, reauthDialog } = useReauth();
  const [v, setV] = useState({
    partnerCode: "AMZ",
    branchCode: "HYD-001",
    count: 20,
    S: 62,
    M: 30,
    L: 8,
    codPct: 20,
    promisedOffsetDays: 2,
    includeInvalid: false,
  });
  const [sent, setSent] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState(false);
  const [inboxItem, setInboxItem] = useState(null);
  const [inboxKey, setInboxKey] = useState(0);
  useRealtime({ "simulator.tick": () => void status.refetch() }, []);
  const s = status.data;
  const ctl = (path, body, method = "POST") =>
    api(`/demo/simulator/${path}`, { method, body }).then(
      () => status.refetch(),
      (e) => toast(e.message, "danger"),
    );
  const push = async () => {
    const p = partnerSimulatorPushBody.safeParse({
      partnerCode: v.partnerCode,
      branchCode: v.branchCode,
      count: v.count,
      classMix: { S: v.S, M: v.M, L: v.L },
      codPct: v.codPct,
      promisedOffsetDays: v.promisedOffsetDays,
      includeInvalid: v.includeInvalid,
    });
    if (!p.success) return toast(p.error.issues[0].message, "danger");
    setBusy(true);
    try {
      const r = await api("/demo/partner-simulator/push", {
        body: p.data,
      });
      setSent(r);
      toast(`Manifest sent. API answered ${r.status}.`);
      setInboxKey((k) => k + 1);
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Simulator"
        description="Demo mode only. Push manifests as a partner, watch the webhooks the fake partner receives, and run the live day."
        badge={<Chip tone="info">Simulated partner data</Chip>}
      />
      <Card title="Live simulation">
        {status.isLoading ? (
          <PageSkeleton rows={2} />
        ) : status.error || !s ? (
          <ErrorState error={status.error} onRetry={() => status.refetch()} />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <Chip
                tone={s.running ? "success" : "muted"}
                icon={s.running ? <Ph.Play size={12} /> : <Ph.Pause size={12} />}
              >
                {s.running ? "Running" : "Stopped"}
              </Chip>
              {s.simTime ? (
                <span className="mono-data">
                  Simulated time{" "}
                  {new Date(s.simTime).toLocaleTimeString("en-IN", {
                    timeZone: "Asia/Kolkata",
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  })}
                </span>
              ) : null}
              <span className="caption-4 text-muted">
                {s.events ?? 0} events · last activity {when(s.lastActivityAt)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {s.running ? (
                <Button variant="secondary" icon={<Ph.Stop size={16} />} onClick={() => ctl("stop")}>
                  Stop
                </Button>
              ) : (
                <Button icon={<Ph.Play size={16} />} onClick={() => ctl("start")}>
                  Start
                </Button>
              )}
              <div role="radiogroup" aria-label="Speed" className="flex gap-1">
                {[1, 5, 20].map((sp) => (
                  <button
                    key={sp}
                    role="radio"
                    aria-checked={s.speed === sp}
                    onClick={() => ctl("speed", { speed: sp }, "PUT")}
                    className={cx(
                      "press rounded-lg border px-3 py-2 mono-data",
                      s.speed === sp ? "border-accent bg-surface-hover" : "border-border",
                    )}
                  >
                    {sp}x
                  </button>
                ))}
              </div>
              <Button variant="danger" icon={<Ph.ArrowCounterClockwise size={16} />} onClick={() => setReset(true)}>
                Reset demo
              </Button>
            </div>
            <p className="caption-2 text-muted">
              The simulation stops on its own after 30 minutes without anyone using the demo.
            </p>
          </div>
        )}
      </Card>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title="Push a manifest">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Partner">
              {(f) => (
                <Select
                  id={f.id}
                  value={v.partnerCode}
                  onChange={(e) => setV({ ...v, partnerCode: e.target.value })}
                  options={[
                    { value: "AMZ", label: "Amazon (simulated)" },
                    { value: "FKP", label: "Flipkart (simulated)" },
                    { value: "MYN", label: "Myntra (simulated)" },
                  ]}
                />
              )}
            </Field>
            <Field label="Branch">
              {(f) => (
                <Select
                  id={f.id}
                  value={v.branchCode}
                  onChange={(e) => setV({ ...v, branchCode: e.target.value })}
                  options={[
                    { value: "HYD-001", label: "Hyderabad" },
                    { value: "BLR-001", label: "Bengaluru" },
                  ]}
                />
              )}
            </Field>
            <Field label="Parcels">
              {(f) => (
                <Input
                  id={f.id}
                  type="number"
                  min={1}
                  max={200}
                  value={v.count}
                  onChange={(e) => setV({ ...v, count: Number(e.target.value) })}
                />
              )}
            </Field>
            <Field label="COD percent">
              {(f) => (
                <Input
                  id={f.id}
                  type="number"
                  min={0}
                  max={100}
                  value={v.codPct}
                  onChange={(e) => setV({ ...v, codPct: Number(e.target.value) })}
                />
              )}
            </Field>
            <Field label="Small percent">
              {(f) => (
                <Input
                  id={f.id}
                  type="number"
                  value={v.S}
                  onChange={(e) => setV({ ...v, S: Number(e.target.value) })}
                />
              )}
            </Field>
            <Field label="Medium percent">
              {(f) => (
                <Input
                  id={f.id}
                  type="number"
                  value={v.M}
                  onChange={(e) => setV({ ...v, M: Number(e.target.value) })}
                />
              )}
            </Field>
            <Field label="Large percent">
              {(f) => (
                <Input
                  id={f.id}
                  type="number"
                  value={v.L}
                  onChange={(e) => setV({ ...v, L: Number(e.target.value) })}
                />
              )}
            </Field>
            <Field label="Promised by" description={`Today plus days: ${addDays(istToday(), v.promisedOffsetDays)}`}>
              {(f) => (
                <Input
                  id={f.id}
                  type="number"
                  min={1}
                  max={10}
                  value={v.promisedOffsetDays}
                  onChange={(e) => setV({ ...v, promisedOffsetDays: Number(e.target.value) })}
                />
              )}
            </Field>
            <div className="col-span-2">
              <Checkbox
                label="Include invalid rows to see validation errors"
                checked={v.includeInvalid}
                onChange={(e) => setV({ ...v, includeInvalid: e.target.checked })}
              />
            </div>
          </div>
          <Button className="mt-4" loading={busy} icon={<Ph.PaperPlaneTilt size={16} />} onClick={push}>
            Send manifest
          </Button>
          {sent ? (
            <div className="mt-4 grid grid-cols-1 gap-3">
              <div>
                <p className="caption-3 text-muted">Request</p>
                <pre className="max-h-60 overflow-auto rounded-lg bg-surface-hover p-3 font-mono caption-4">
                  {JSON.stringify(sent.request, null, 2)}
                </pre>
              </div>
              <div>
                <p className="caption-3 text-muted">Response {sent.status}</p>
                <pre className="max-h-60 overflow-auto rounded-lg bg-surface-hover p-3 font-mono caption-4">
                  {JSON.stringify(sent.response, null, 2)}
                </pre>
              </div>
            </div>
          ) : null}
        </Card>
        <Card
          title="Partner webhook inbox"
          actions={<span className="caption-5 text-muted">What the fake partner received</span>}
        >
          <DataTable
            key={inboxKey}
            endpoint="/demo/partner-inbox"
            serverSearch={false}
            onRowClick={setInboxItem}
            filters={[
              {
                key: "partnerCode",
                label: "Partner",
                options: ["AMZ", "FKP", "MYN"].map((c) => ({ value: c, label: c })),
              },
            ]}
            columns={[
              col("receivedAt", "Received", (i) => <span className="mono-data">{when(i.receivedAt)}</span>),
              col("partnerCode", "Partner"),
              col("event", "Event", (i) => (
                <span className="font-mono caption-4">
                  {String(i.payload.event ?? i.headers["x-saarvyn-event"] ?? "—")}
                </span>
              )),
              col("signatureValid", "Signature", (i) =>
                i.signatureValid ? <Chip tone="success">Valid</Chip> : <Chip tone="danger">Invalid</Chip>,
              ),
            ]}
            empty={{ title: "Inbox empty", text: "Status webhooks arrive here as parcels move." }}
          />
        </Card>
      </div>
      <Drawer
        open={!!inboxItem}
        onOpenChange={(o) => !o && setInboxItem(null)}
        title="Webhook received"
        width="max-w-2xl"
      >
        {inboxItem ? (
          <div className="flex flex-col gap-3">
            <DefinitionList
              items={Object.entries(inboxItem.headers)
                .filter(([k]) => k.startsWith("x-"))
                .map(([k, val]) => [
                  k,
                  <span key={k} className="break-all font-mono caption-4">
                    {val}
                  </span>,
                ])}
            />
            <pre className="max-h-96 overflow-auto rounded-lg bg-surface-hover p-3 font-mono caption-4">
              {JSON.stringify(inboxItem.payload, null, 2)}
            </pre>
          </div>
        ) : null}
      </Drawer>
      <ConfirmDialog
        open={reset}
        onOpenChange={setReset}
        title="Reset the demo"
        consequence="All demo data is replaced with a fresh seed shifted to today. Everyone signed in to a demo account is signed out. This takes about two minutes."
        confirmLabel="Reset demo"
        onConfirm={() =>
          withReauth(() => api("/demo/reset", { method: "POST" })).then(
            () => (toast("Demo reset started."), status.refetch()),
            (e) => toast(e.message, "danger"),
          )
        }
      />
      {reauthDialog}
    </div>
  );
}
