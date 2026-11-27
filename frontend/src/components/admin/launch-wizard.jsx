import { WINDOW_IDS, WINDOWS, createBranchBody, inviteManagerBody, warehouseBody, zPin } from "@saarvyn/shared";
import { useRouter } from "@/lib/router.jsx";
import { useEffect, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { MapPanel } from "../ui/map-panel.jsx";
import { useToast } from "../ui/overlays.jsx";
import {
  Button,
  Card,
  Checkbox,
  ErrorState,
  Field,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
  Textarea,
  cx,
} from "../ui/primitives.jsx";
const STEPS = ["Basics", "Warehouse", "Service area", "Operations", "Manager", "Review"];
const errs = (issues) => Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message]));
/** Launch branch wizard (03 §2): six steps, saved as DRAFT at every step, activation gated by the checklist. */
export function LaunchWizard({ branchId }) {
  const [id, setId] = useState(branchId);
  const [step, setStep] = useState(0);
  const q = useApi(id ? `/branches/${id}` : null);
  const router = useRouter();
  const isPlanned = q.data?.status === "PLANNED";
  useEffect(() => {
    if (q.data && q.data.status === "ACTIVE") router.replace(`/admin/branches/${q.data.id ?? q.data._id}`);
  }, [q.data, router]);
  if (id && q.isLoading) return <PageSkeleton />;
  if (id && (q.error || !q.data)) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const b = q.data;
  const draftId = b && !isPlanned ? (b.id ?? b._id) : undefined;
  const next = async () => {
    await q.refetch();
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={b ? `Launch ${b.city}` : "Launch a branch"}
        description="Saved as a draft at every step. Nothing goes live until you activate on the last step."
      />
      <ol className="flex flex-wrap gap-2" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              disabled={i > 0 && !draftId}
              onClick={() => setStep(i)}
              aria-current={i === step ? "step" : undefined}
              className={cx(
                "press flex items-center gap-2 rounded-lg border px-3 py-2 title-5",
                i === step ? "border-accent bg-surface-hover" : "border-border",
                i > 0 && !draftId && "opacity-60",
              )}
            >
              <span className="mono-data">{i + 1}</span> {s}
            </button>
          </li>
        ))}
      </ol>
      {step === 0 ? (
        <Basics
          b={b}
          isPlanned={isPlanned}
          onSaved={(newId) => {
            setId(newId);
            void next();
          }}
        />
      ) : null}
      {step === 1 && draftId ? <WarehouseStep b={b} onSaved={next} /> : null}
      {step === 2 && draftId ? <ServiceArea b={b} onSaved={next} refetch={() => q.refetch()} /> : null}
      {step === 3 && draftId ? <Operations b={b} onSaved={next} /> : null}
      {step === 4 && draftId ? <ManagerStep b={b} onSaved={next} /> : null}
      {step === 5 && draftId ? <Review b={b} onBack={setStep} /> : null}
    </div>
  );
}
function Basics({ b, isPlanned, onSaved }) {
  const planned = useApi(!b ? "/planned-cities" : null);
  const toast = useToast();
  const [v, setV] = useState({
    city: b?.city ?? "",
    code: b?.code ?? "",
    state: b?.state ?? "",
    address: b?.address ?? "",
    fromPlannedId: isPlanned ? (b?._id ?? "") : "",
  });
  const [e, setE] = useState({});
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const base = {
      city: v.city,
      code: v.code.toUpperCase(),
      state: v.state,
      ...(v.address ? { address: v.address } : {}),
      ...(v.fromPlannedId ? { fromPlannedId: v.fromPlannedId } : {}),
    };
    const parsed = createBranchBody.safeParse(base);
    if (!parsed.success) return setE(errs(parsed.error.issues));
    setE({});
    setBusy(true);
    try {
      if (b && !isPlanned) {
        await api(`/branches/${b.id ?? b._id}`, {
          method: "PATCH",
          body: { city: v.city, state: v.state, ...(v.address ? { address: v.address } : {}) },
        });
        onSaved(b.id ?? b._id);
      } else {
        const r = await api("/branches", { body: parsed.data });
        toast("Draft saved.");
        onSaved(String(r.id ?? r._id));
      }
    } catch (err) {
      toast(err.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Basics">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {!b && planned.data?.items.length ? (
          <div className="md:col-span-2">
            <Field label="Start from a planned city">
              {(f) => (
                <Select
                  id={f.id}
                  value={v.fromPlannedId}
                  placeholder="New city"
                  options={planned.data.items.map((p) => ({ value: p._id, label: `${p.city}, ${p.state}` }))}
                  onChange={(ev) => {
                    const p = planned.data.items.find((x) => x._id === ev.target.value);
                    setV(
                      p
                        ? { ...v, fromPlannedId: p._id, city: p.city, code: p.code, state: p.state }
                        : { ...v, fromPlannedId: "" },
                    );
                  }}
                />
              )}
            </Field>
          </div>
        ) : null}
        <Field label="City" error={e.city} required>
          {(f) => (
            <Input
              id={f.id}
              aria-invalid={f.invalid}
              value={v.city}
              onChange={(ev) => setV({ ...v, city: ev.target.value })}
            />
          )}
        </Field>
        <Field label="Branch code" error={e.code} description="Three letters, a dash and three digits." required>
          {(f) => (
            <Input
              id={f.id}
              aria-invalid={f.invalid}
              className="font-mono"
              value={v.code}
              disabled={!!b && !isPlanned}
              onChange={(ev) => setV({ ...v, code: ev.target.value.toUpperCase() })}
              placeholder="PUN-001"
            />
          )}
        </Field>
        <Field label="State" error={e.state} required>
          {(f) => (
            <Input
              id={f.id}
              aria-invalid={f.invalid}
              value={v.state}
              onChange={(ev) => setV({ ...v, state: ev.target.value })}
            />
          )}
        </Field>
        <Field label="Time zone">{(f) => <Input id={f.id} value="Asia/Kolkata (IST)" disabled />}</Field>
        <div className="md:col-span-2">
          <Field label="Office address" error={e.address}>
            {(f) => (
              <Textarea
                id={f.id}
                rows={2}
                value={v.address}
                onChange={(ev) => setV({ ...v, address: ev.target.value })}
              />
            )}
          </Field>
        </div>
      </div>
      <Button className="mt-4" loading={busy} onClick={save}>
        Save and continue
      </Button>
    </Card>
  );
}
function WarehouseStep({ b, onSaved }) {
  const toast = useToast();
  const loc = b.location;
  const centre = !loc ? undefined : "lat" in loc ? [loc.lng, loc.lat] : loc.coordinates;
  const [v, setV] = useState({
    name: `${b.city} hub`,
    address: b.address ?? "",
    lat: centre ? String(centre[1]) : "",
    lng: centre ? String(centre[0]) : "",
    capacityUnits: "800",
    open: "07:00",
    close: "22:00",
  });
  const [e, setE] = useState({});
  const [busy, setBusy] = useState(false);
  if (b.warehouses.length)
    return (
      <Card title="Warehouse">
        <ul className="flex flex-col gap-1">
          {b.warehouses.map((w) => (
            <li key={w._id} className="body-6">
              <span className="mono-data">{w.code}</span> {w.name}, {w.capacityUnits} units
            </li>
          ))}
        </ul>
        <Button className="mt-4" onClick={onSaved}>
          Continue
        </Button>
      </Card>
    );
  const save = async () => {
    const body = {
      branchId: b.id ?? b._id,
      name: v.name,
      address: v.address,
      location: { lat: Number(v.lat), lng: Number(v.lng) },
      capacityUnits: Number(v.capacityUnits),
      dockHours: { open: v.open, close: v.close },
    };
    const parsed = warehouseBody.safeParse(body);
    if (!parsed.success) return setE(errs(parsed.error.issues));
    setE({});
    setBusy(true);
    try {
      await api("/warehouses", { body: parsed.data });
      toast("Warehouse saved.");
      onSaved();
    } catch (err) {
      toast(err.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  const lat = Number(v.lat);
  const lng = Number(v.lng);
  return (
    <Card title="Warehouse">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field label="Name" error={e.name} required>
          {(f) => <Input id={f.id} value={v.name} onChange={(ev) => setV({ ...v, name: ev.target.value })} />}
        </Field>
        <Field label="Capacity in units" error={e.capacityUnits} required>
          {(f) => (
            <Input
              id={f.id}
              inputMode="numeric"
              value={v.capacityUnits}
              onChange={(ev) => setV({ ...v, capacityUnits: ev.target.value.replace(/\D/g, "") })}
            />
          )}
        </Field>
        <div className="md:col-span-2">
          <Field label="Address" error={e.address} required>
            {(f) => (
              <Textarea
                id={f.id}
                rows={2}
                value={v.address}
                onChange={(ev) => setV({ ...v, address: ev.target.value })}
              />
            )}
          </Field>
        </div>
        <Field label="Latitude" error={e.location} required>
          {(f) => (
            <Input
              id={f.id}
              inputMode="decimal"
              value={v.lat}
              onChange={(ev) => setV({ ...v, lat: ev.target.value })}
            />
          )}
        </Field>
        <Field label="Longitude" required>
          {(f) => (
            <Input
              id={f.id}
              inputMode="decimal"
              value={v.lng}
              onChange={(ev) => setV({ ...v, lng: ev.target.value })}
            />
          )}
        </Field>
        <Field label="Dock opens" error={e.dockHours}>
          {(f) => (
            <Input id={f.id} type="time" value={v.open} onChange={(ev) => setV({ ...v, open: ev.target.value })} />
          )}
        </Field>
        <Field label="Dock closes">
          {(f) => (
            <Input id={f.id} type="time" value={v.close} onChange={(ev) => setV({ ...v, close: ev.target.value })} />
          )}
        </Field>
      </div>
      {Number.isFinite(lat) && Number.isFinite(lng) && v.lat && v.lng ? (
        <div className="mt-4">
          <MapPanel
            points={[{ id: "wh", lat, lng, label: v.name, kind: "warehouse", color: "#0EA5E9" }]}
            center={[lng, lat]}
            zoom={12}
            height={240}
            fit={false}
            listTitle="Warehouse location"
          />
        </div>
      ) : null}
      <Button className="mt-4" loading={busy} onClick={save}>
        Save and continue
      </Button>
    </Card>
  );
}
function ServiceArea({ b, onSaved, refetch }) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState([]);
  const bid = b.id ?? b._id;
  const add = async () => {
    const list = [
      ...new Set(
        text
          .split(/[\s,;]+/)
          .map((x) => x.trim())
          .filter(Boolean),
      ),
    ];
    const bad = [];
    const pins = [];
    setBusy(true);
    for (const pin of list) {
      if (!zPin.safeParse(pin).success) {
        bad.push(`${pin}: must be 6 digits`);
        continue;
      }
      const info = await api(`/pin-codes/${pin}`).catch(() => null);
      if (info?.served && info.branch?.status === "ACTIVE") bad.push(`${pin}: already served by ${info.branch.city}`);
      else pins.push({ pin, locality: info?.locality ?? `PIN ${pin}` });
    }
    setProblems(bad);
    if (pins.length) {
      try {
        await api(`/branches/${bid}/pin-codes`, { body: { pins } });
        toast(`${pins.length} PIN code${pins.length > 1 ? "s" : ""} added.`);
        setText("");
        await refetch();
      } catch (err) {
        toast(err.message, "danger");
      }
    }
    setBusy(false);
  };
  return (
    <Card title="Service area">
      <div className="flex flex-col gap-4">
        <Field
          label="Add PIN codes"
          description="Type one at a time or paste a list separated by spaces, commas or new lines."
        >
          {(f) => (
            <Textarea
              id={f.id}
              aria-describedby={f.describedBy}
              rows={3}
              className="font-mono"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="411001 411004 411038"
            />
          )}
        </Field>
        <Button
          variant="secondary"
          className="self-start"
          loading={busy}
          disabled={!text.trim()}
          disabledReason="Enter at least one PIN code"
          onClick={add}
        >
          Add PIN codes
        </Button>
        {problems.length ? (
          <ul role="alert" className="flex flex-col gap-1 body-6 text-danger">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : null}
        <ul className="flex flex-wrap gap-2" aria-label="PIN codes in this branch">
          {b.pins.map((p) => (
            <li key={p.pin} className="flex items-center gap-1 rounded-full border border-border px-3 py-1 caption-4">
              <span className="font-mono">{p.pin}</span> {p.locality}
              <button
                type="button"
                aria-label={`Remove ${p.pin}`}
                className="ml-1 text-muted hover:text-danger"
                onClick={async () => {
                  await api(`/branches/${bid}/pin-codes/${p.pin}`, { method: "DELETE" }).catch((e) =>
                    toast(e.message, "danger"),
                  );
                  await refetch();
                }}
              >
                <Ph.X size={12} />
              </button>
            </li>
          ))}
        </ul>
        {b.pins.some((p) => p.centroid) ? (
          <MapPanel
            points={b.pins
              .filter((p) => p.centroid)
              .map((p) => ({
                id: p.pin,
                lat: p.centroid.lat,
                lng: p.centroid.lng,
                label: p.pin,
                sub: p.locality,
                kind: "stop",
              }))}
            height={280}
            listTitle="PIN code centroids"
          />
        ) : null}
        <Button
          className="self-start"
          onClick={onSaved}
          disabled={!b.pins.length}
          disabledReason="Add at least one PIN code"
        >
          Continue
        </Button>
      </div>
    </Card>
  );
}
function Operations({ b, onSaved }) {
  const settings = useApi("/settings");
  const toast = useToast();
  const s0 = b.slotSettings ?? {
    windowsEnabled: [...WINDOW_IDS],
    bufferPct: 10,
    maxStopsBike: 32,
    maxStopsVan: 45,
    autonomyMode: "ASSISTED",
  };
  const [v, setV] = useState(s0);
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Operations">
      <div className="flex flex-col gap-4">
        <fieldset>
          <legend className="body-5">Windows enabled</legend>
          <div className="mt-2 flex flex-wrap gap-4">
            {WINDOW_IDS.map((w) => (
              <Checkbox
                key={w}
                label={`${w} ${WINDOWS[w].label}`}
                checked={v.windowsEnabled.includes(w)}
                onChange={(e) =>
                  setV({
                    ...v,
                    windowsEnabled: e.target.checked
                      ? [...v.windowsEnabled, w]
                      : v.windowsEnabled.filter((x) => x !== w),
                  })
                }
              />
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Field label="Buffer percent">
            {(f) => (
              <Input
                id={f.id}
                type="number"
                min={0}
                max={50}
                value={v.bufferPct}
                onChange={(e) => setV({ ...v, bufferPct: Number(e.target.value) })}
              />
            )}
          </Field>
          <Field label="Max stops per bike">
            {(f) => (
              <Input
                id={f.id}
                type="number"
                min={5}
                max={60}
                value={v.maxStopsBike}
                onChange={(e) => setV({ ...v, maxStopsBike: Number(e.target.value) })}
              />
            )}
          </Field>
          <Field label="Max stops per van">
            {(f) => (
              <Input
                id={f.id}
                type="number"
                min={5}
                max={80}
                value={v.maxStopsVan}
                onChange={(e) => setV({ ...v, maxStopsVan: Number(e.target.value) })}
              />
            )}
          </Field>
          <Field label="AI autonomy">
            {(f) => (
              <Select
                id={f.id}
                value={v.autonomyMode}
                onChange={(e) => setV({ ...v, autonomyMode: e.target.value })}
                options={[
                  { value: "AUTO", label: "Auto: AI applies, manager can undo" },
                  { value: "ASSISTED", label: "Assisted: manager approves" },
                ]}
              />
            )}
          </Field>
        </div>
        {settings.data ? (
          <p className="caption-2 text-muted">
            Company cutoffs (read only): plan at {settings.data.cutoffs.planAt}, selection closes{" "}
            {settings.data.cutoffs.selectionCloseAt}, receiving cutoff {settings.data.cutoffs.receivingCutoff}, final
            dispatch {settings.data.cutoffs.finalDispatchAt}.
          </p>
        ) : null}
        <Button
          className="self-start"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api(`/branches/${b.id ?? b._id}/slot-settings`, { method: "PUT", body: v });
              toast("Operations saved.");
              onSaved();
            } catch (e) {
              toast(e.message, "danger");
            } finally {
              setBusy(false);
            }
          }}
        >
          Save and continue
        </Button>
      </div>
    </Card>
  );
}
function ManagerStep({ b, onSaved }) {
  const managers = useApi("/managers");
  const toast = useToast();
  const [mode, setMode] = useState(b.manager ? "none" : "invite");
  const [v, setV] = useState({ name: "", email: "", phone: "+91" });
  const [transferId, setTransferId] = useState("");
  const [e, setE] = useState({});
  const [busy, setBusy] = useState(false);
  const bid = b.id ?? b._id;
  const save = async () => {
    setBusy(true);
    try {
      if (mode === "invite") {
        const parsed = inviteManagerBody.safeParse({ ...v, branchId: bid });
        if (!parsed.success) {
          setE(errs(parsed.error.issues));
          return;
        }
        await api("/managers/invite", { body: parsed.data });
        toast(`Invite sent to ${v.email}.`);
      } else if (mode === "transfer" && transferId) {
        await api(`/managers/${transferId}/transfer`, { body: { toBranchId: bid } });
        toast("Manager transferred.");
      }
      onSaved();
    } catch (err) {
      toast(err.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Manager">
      <div className="flex flex-col gap-4">
        {b.manager ? <p className="body-6">Current manager: {b.manager.name}</p> : null}
        <div role="radiogroup" aria-label="Manager choice" className="flex flex-wrap gap-4">
          {[
            ["invite", "Invite a new manager"],
            ["transfer", "Transfer an existing manager"],
            ["none", "Leave empty"],
          ].map(([k, l]) => (
            <label key={k} className="flex items-center gap-2 body-6">
              <input type="radio" className="checkbox" name="mgr" checked={mode === k} onChange={() => setMode(k)} />
              {l}
            </label>
          ))}
        </div>
        {mode === "invite" ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label="Name" error={e.name} required>
              {(f) => <Input id={f.id} value={v.name} onChange={(ev) => setV({ ...v, name: ev.target.value })} />}
            </Field>
            <Field label="Email" error={e.email} required>
              {(f) => (
                <Input
                  id={f.id}
                  type="email"
                  value={v.email}
                  onChange={(ev) => setV({ ...v, email: ev.target.value })}
                />
              )}
            </Field>
            <Field label="Phone" error={e.phone} required>
              {(f) => (
                <Input
                  id={f.id}
                  value={v.phone}
                  onChange={(ev) => setV({ ...v, phone: ev.target.value })}
                  placeholder="+919876543210"
                />
              )}
            </Field>
          </div>
        ) : mode === "transfer" ? (
          <Field label="Manager">
            {(f) => (
              <Select
                id={f.id}
                value={transferId}
                onChange={(ev) => setTransferId(ev.target.value)}
                placeholder="Choose a manager"
                options={(managers.data?.items ?? []).map((m) => ({
                  value: m.userId,
                  label: `${m.name}${m.branch ? `, now ${m.branch.city}` : ""}`,
                }))}
              />
            )}
          </Field>
        ) : (
          <p className="body-6 text-muted">You will act as manager for this branch until one is assigned.</p>
        )}
        <Button
          className="self-start"
          loading={busy}
          onClick={save}
          disabled={mode === "transfer" && !transferId}
          disabledReason="Choose a manager"
        >
          Save and continue
        </Button>
      </div>
    </Card>
  );
}
function Review({ b, onBack }) {
  const q = useApi(`/branches/${b.id ?? b._id}/checklist`);
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const stepFor = {
    warehouse: 1,
    pins: 2,
    pinCodes: 2,
    slotSettings: 3,
    operations: 3,
    manager: 4,
  };
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <Card title="Review checklist">
      <ul className="flex flex-col gap-2">
        {q.data.items.map((i) => (
          <li key={i.key} className="flex items-center justify-between gap-2">
            <span
              className={cx(
                "flex items-center gap-2 body-6",
                i.ok ? "text-success" : i.blocking ? "text-danger" : "text-warning",
              )}
            >
              {i.ok ? <Ph.CheckCircle size={20} /> : <Ph.XCircle size={20} />}
              {i.label}
            </span>
            {!i.ok && stepFor[i.key] !== undefined ? (
              <Button size="sm" variant="ghost" onClick={() => onBack(stepFor[i.key])}>
                Fix
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <Button
        className="mt-4"
        icon={<Ph.RocketLaunch size={16} />}
        loading={busy}
        disabled={!q.data.canActivate}
        disabledReason="Fix the red items first"
        onClick={async () => {
          setBusy(true);
          try {
            await api(`/branches/${b.id ?? b._id}/activate`, { method: "POST" });
            toast(`${b.city} is live.`);
            router.push(`/admin/branches/${b.id ?? b._id}`);
          } catch (e) {
            toast(e.message, "danger");
          } finally {
            setBusy(false);
          }
        }}
      >
        Activate branch
      </Button>
    </Card>
  );
}
