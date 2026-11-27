import { RECEIVE_CONDITIONS } from "@saarvyn/shared";
import { useState } from "react";
import { api, openFile } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { when, words } from "@/lib/format.js";
import { PhotoInput } from "@/components/domain/photo-input.jsx";
import { ConfirmDialog, Dialog, useToast } from "@/components/ui/overlays.jsx";
import { ScanBox, feedback } from "@/components/ui/scan-box.jsx";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  Id,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
  StatusChip,
  Textarea,
  cx,
} from "@/components/ui/primitives.jsx";
/** Receive (03 §4): choose manifest, scan, confirm condition, weight check, rack zone, print label; close manifest. */
export default function ReceivePage() {
  const list = useApi("/manifests?pageSize=50");
  const toast = useToast();
  const [mid, setMid] = useState("");
  const [pending, setPending] = useState(null);
  const [cond, setCond] = useState("GOOD");
  const [weight, setWeight] = useState("");
  const [zone, setZone] = useState("");
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState([]);
  const [recent, setRecent] = useState([]);
  const [busy, setBusy] = useState(false);
  const [unexpected, setUnexpected] = useState(null);
  const [uNote, setUNote] = useState("");
  const [close, setClose] = useState(false);
  const [lastLabel, setLastLabel] = useState(null);
  if (list.isLoading) return <PageSkeleton />;
  if (list.error || !list.data) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  const open = list.data.items.filter(
    (m) =>
      ["SUBMITTED", "RECEIVING", "ACCEPTED", "PARTIALLY_ACCEPTED"].includes(m.status) ||
      m.receivedCount < m.expectedCount,
  );
  const m = list.data.items.find((x) => x._id === mid);
  const push = (code, ok, text) => setRecent((r) => [{ code, ok, text }, ...r].slice(0, 12));
  const onScan = async (s) => {
    try {
      const r = await api("/scan/resolve", {
        body: { code: s.code, manual: s.manual, context: "RECEIVE" },
      });
      const p = r.matches[0];
      if (!p) {
        feedback(false);
        push(s.code, false, "Not on any manifest");
        setUnexpected(s.code);
        return;
      }
      if (p.status !== "MANIFESTED") {
        feedback(false);
        push(p.code, false, `Already ${words(p.status).toLowerCase()}`);
        return;
      }
      feedback(true);
      setPending({ scan: s, parcel: p });
      setCond("GOOD");
      setWeight("");
      setNote("");
      setPhotos([]);
      setZone(p.zone ?? "");
    } catch (e) {
      feedback(false);
      push(s.code, false, e.message);
    }
  };
  const confirm = async () => {
    if (!pending || !m) return;
    if (cond === "DAMAGED" && (!photos.length || !note.trim()))
      return toast("Add a photo and a note for a damaged parcel.", "danger");
    setBusy(true);
    try {
      const r = await api(`/manifests/${m._id}/receive`, {
        body: {
          code: pending.scan.code,
          manual: pending.scan.manual,
          ...(pending.scan.manualReason ? { manualReason: pending.scan.manualReason } : {}),
          condition: cond,
          ...(note ? { note } : {}),
          ...(weight ? { actualWeightGrams: Number(weight) } : {}),
          ...(photos.length ? { photoKeys: photos } : {}),
          ...(zone ? { zone } : {}),
        },
      });
      push(
        r.parcel.code,
        true,
        `Received to ${r.parcel.zone ?? "zone"}${r.weightMismatch ? `, class now ${r.parcel.class}` : ""}${r.incident ? `, incident ${r.incident.code}` : ""}`,
      );
      setLastLabel(pending.parcel._id);
      setPending(null);
      await list.refetch();
    } catch (e) {
      feedback(false);
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Receive" description="Scan each parcel off the truck. Typed codes are flagged for audit." />
      <Card>
        <Field label="Manifest">
          {(f) => (
            <Select
              id={f.id}
              value={mid}
              onChange={(e) => setMid(e.target.value)}
              placeholder="Choose a manifest"
              options={open.map((x) => ({
                value: x._id,
                label: `${x.partner?.name ?? ""} ${x.code} (${x.receivedCount} of ${x.expectedCount})`,
              }))}
            />
          )}
        </Field>
      </Card>
      {!m ? (
        <EmptyState
          icon={<Ph.Truck size={32} />}
          title="Choose a manifest to start"
          text={open.length ? "Pick the manifest for the truck at the dock." : "No manifests are waiting today."}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              ["Received", m.receivedCount],
              ["Expected", m.expectedCount],
              ["Missing so far", m.expectedCount - m.receivedCount],
              ["Unexpected", m.unexpectedCount],
            ].map(([l, v]) => (
              <div key={String(l)} className="card p-4">
                <p className="caption-4 text-muted">{l}</p>
                <p className="heading-3 font-mono">{v}</p>
              </div>
            ))}
          </div>
          <Card>
            <ScanBox onScan={onScan} busy={busy} recent={recent} autoFocus={!pending} />
          </Card>
          {lastLabel ? (
            <Button
              variant="secondary"
              className="self-start"
              icon={<Ph.Printer size={20} />}
              size="lg"
              onClick={() => openFile(`/parcels/${lastLabel}/label.pdf`)}
            >
              Print last label
            </Button>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setUnexpected("")}>
              Report unexpected parcel
            </Button>
            <Button variant="danger" onClick={() => setClose(true)}>
              Close manifest
            </Button>
          </div>
          <p className="caption-5 text-muted">
            Opened {when(m.submittedAt)}. <StatusChip status={m.status} />
          </p>
        </>
      )}
      <Dialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        title={pending ? pending.parcel.code : ""}
        wide
        footer={
          <Button size="lg" loading={busy} onClick={confirm} icon={<Ph.Check size={20} />}>
            Confirm and print label
          </Button>
        }
      >
        {pending ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Id value={pending.parcel.code} />
              <Chip>{pending.parcel.partner}</Chip>
              <span className="mono-data">PIN {pending.parcel.pin}</span>
              <Chip>Class {pending.parcel.class}</Chip>
              {pending.scan.manual ? <Chip tone="warning">Typed code</Chip> : null}
            </div>
            <fieldset>
              <legend className="body-5">Condition</legend>
              <div className="mt-2 flex gap-2">
                {RECEIVE_CONDITIONS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={cond === c}
                    onClick={() => setCond(c)}
                    className={cx(
                      "press min-h-tap flex-1 rounded-xl border px-4 button-md",
                      cond === c
                        ? c === "GOOD"
                          ? "border-success bg-surface-hover"
                          : "border-danger bg-surface-hover"
                        : "border-border",
                    )}
                  >
                    {c === "GOOD" ? "Good" : "Damaged"}
                  </button>
                ))}
              </div>
            </fieldset>
            {cond === "DAMAGED" ? (
              <>
                <PhotoInput keys={photos} onChange={setPhotos} label="Photo of the damage" large />
                <Field label="Note" required>
                  {(f) => <Textarea id={f.id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
                </Field>
              </>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <Field
                label="Actual weight in grams"
                description="Optional. A big difference updates the class and is flagged."
              >
                {(f) => (
                  <Input
                    id={f.id}
                    inputMode="numeric"
                    className="font-mono"
                    value={weight}
                    onChange={(e) => setWeight(e.target.value.replace(/\D/g, ""))}
                  />
                )}
              </Field>
              <Field label="Rack zone" description="Suggested from the PIN code.">
                {(f) => (
                  <Input
                    id={f.id}
                    className="font-mono"
                    value={zone}
                    onChange={(e) => setZone(e.target.value.toUpperCase())}
                    placeholder="Z-HYD-A1"
                  />
                )}
              </Field>
            </div>
          </div>
        ) : null}
      </Dialog>
      <Dialog
        open={unexpected !== null}
        onOpenChange={(o) => !o && setUnexpected(null)}
        title="Unexpected parcel"
        description="A parcel that is not on any manifest. It is held and the partner is asked about it."
        footer={
          <Button
            disabled={!unexpected?.trim() || !uNote.trim()}
            disabledReason="Enter the code and a note"
            onClick={() =>
              api(`/manifests/${m._id}/unexpected`, { body: { code: unexpected, note: uNote } }).then(
                () => {
                  toast("Recorded as unexpected and held.");
                  setUnexpected(null);
                  setUNote("");
                  void list.refetch();
                },
                (e) => toast(e.message, "danger"),
              )
            }
          >
            Record
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Code on the parcel">
            {(f) => (
              <Input
                id={f.id}
                className="font-mono"
                value={unexpected ?? ""}
                onChange={(e) => setUnexpected(e.target.value)}
              />
            )}
          </Field>
          <Field label="Note" required>
            {(f) => (
              <Textarea
                id={f.id}
                rows={2}
                value={uNote}
                onChange={(e) => setUNote(e.target.value)}
                placeholder="Label from FKP, no SAARVYN ID"
              />
            )}
          </Field>
        </div>
      </Dialog>
      <ConfirmDialog
        open={close}
        onOpenChange={setClose}
        title="Close this manifest"
        consequence={
          m
            ? `${m.expectedCount - m.receivedCount} parcels were not scanned. Each becomes a missing at warehouse incident and the partner is told.`
            : ""
        }
        confirmLabel="Close manifest"
        onConfirm={() =>
          api(`/manifests/${m._id}/close`, { method: "POST" }).then(
            () => {
              toast("Manifest closed.");
              setMid("");
              void list.refetch();
            },
            (e) => toast(e.message, "danger"),
          )
        }
      />
    </div>
  );
}
