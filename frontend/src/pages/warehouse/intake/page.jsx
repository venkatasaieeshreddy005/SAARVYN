import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { money, when } from "@/lib/format.js";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Checkbox,
  Chip,
  ErrorState,
  Field,
  Id,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
  cx,
} from "@/components/ui/primitives.jsx";

const blank = {
  partnerCode: "",
  name: "",
  email: "",
  phone: "",
  line1: "",
  line2: "",
  pin: "",
  size: "S",
  fragile: false,
  cod: "",
};
const dayLabel = (d, i) =>
  i === 0
    ? "Today"
    : i === 1
      ? "Tomorrow"
      : new Date(`${d}T12:00:00+05:30`).toLocaleDateString("en-IN", {
          weekday: "short",
          day: "numeric",
          month: "short",
        });

/** Expected counts per partner for today and the next 3 days; saved when a cell is left. */
function ExpectedArrivals() {
  const toast = useToast();
  const q = useApi("/warehouse/expected");
  const [draft, setDraft] = useState({});
  if (q.isLoading) return <PageSkeleton rows={2} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const save = async (partnerCode, date, value) => {
    if (value === "" || Number.isNaN(Number(value))) return;
    try {
      await api("/warehouse/expected", { method: "PUT", body: { partnerCode, date, expectedCount: Number(value) } });
      toast(`Saved: ${value} parcels expected from ${partnerCode} on ${date}.`);
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    }
  };
  return (
    <Card title="Expected arrivals">
      <p className="mb-3 body-6 text-muted">
        How many parcels each partner will bring. The AI uses these with its own forecast when it plans slots, and a big
        difference between expected and received today is flagged to the manager.
      </p>
      <div className="overflow-auto">
        <table className="w-full min-w-[40rem] text-left">
          <thead className="caption-3 text-muted">
            <tr>
              <th className="px-2 py-2">Partner</th>
              {q.data.days.map((d, i) => (
                <th key={d} className="px-2 py-2">
                  {dayLabel(d, i)}
                </th>
              ))}
              <th className="px-2 py-2">Received today</th>
            </tr>
          </thead>
          <tbody>
            {q.data.partners.map((p) => (
              <tr key={p.code} className="border-t border-border">
                <td className="px-2 py-2 title-4">{p.name}</td>
                {q.data.days.map((d) => {
                  const k = `${p.code}:${d}`;
                  return (
                    <td key={d} className="px-2 py-2">
                      <Input
                        style={{ width: "6rem" }}
                        type="number"
                        min={0}
                        aria-label={`${p.name} expected on ${d}`}
                        value={draft[k] ?? p.expected[d] ?? ""}
                        placeholder="—"
                        onChange={(e) => setDraft((x) => ({ ...x, [k]: e.target.value }))}
                        onBlur={(e) => {
                          if (draft[k] !== undefined && String(draft[k]) !== String(p.expected[d] ?? ""))
                            void save(p.code, d, e.target.value);
                        }}
                      />
                    </td>
                  );
                })}
                <td className="px-2 py-2 mono-data">
                  {p.receivedToday}
                  {p.expected[q.data.days[0]] ? (
                    <span className="caption-5 block text-muted">of {p.expected[q.data.days[0]]} expected</span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Lookup() {
  const [code, setCode] = useState("");
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  const find = async (e) => {
    e.preventDefault();
    setErr(null);
    setRes(null);
    try {
      setRes(await api(`/warehouse/intake/lookup/${encodeURIComponent(code.trim())}`));
    } catch (x) {
      setErr(x.message);
    }
  };
  return (
    <Card title="Look up a parcel">
      <form className="flex flex-wrap gap-2" onSubmit={find}>
        <Input
          style={{ maxWidth: "18rem" }}
          aria-label="SAARVYN ID"
          placeholder="SAR-HYD-2026-000123"
          className="font-mono"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <Button type="submit" variant="secondary" icon={<Ph.MagnifyingGlass size={16} />} disabled={!code.trim()}>
          Find
        </Button>
      </form>
      {err ? <p className="mt-3 body-6 text-danger">{err}</p> : null}
      {res ? (
        <dl className="mt-4 grid gap-x-6 gap-y-2 body-6 sm:grid-cols-2">
          <div>
            <dt className="caption-3 text-muted">Parcel</dt>
            <dd>
              <Id value={res.code} /> <Chip>{res.status.replace(/_/g, " ").toLowerCase()}</Chip>
              {res.approval === "PENDING" ? <Chip tone="warning">Waiting for approval</Chip> : null}
            </dd>
          </div>
          <div>
            <dt className="caption-3 text-muted">Partner</dt>
            <dd>{res.partner}</dd>
          </div>
          <div>
            <dt className="caption-3 text-muted">Customer</dt>
            <dd>
              {res.customer?.name} · {res.customer?.phone}
              <span className="caption-5 block text-muted">{res.customer?.email}</span>
            </dd>
          </div>
          <div>
            <dt className="caption-3 text-muted">Address</dt>
            <dd>
              {res.address?.line1}
              {res.address?.line2 ? `, ${res.address.line2}` : ""}, {res.address?.locality} {res.address?.pin}
            </dd>
          </div>
          <div>
            <dt className="caption-3 text-muted">Size</dt>
            <dd>
              Class {res.class}, {res.units} unit{res.units > 1 ? "s" : ""}
              {res.fragile ? ", fragile" : ""}
              {res.codAmountPaise ? `, COD ${money(res.codAmountPaise)}` : ", prepaid"}
            </dd>
          </div>
          <div>
            <dt className="caption-3 text-muted">Delivery</dt>
            <dd>{res.deliveryDate ? `${res.deliveryDate} ${res.window ?? ""}` : "Not booked yet"}</dd>
          </div>
        </dl>
      ) : null}
    </Card>
  );
}

/**
 * New parcels (warehouse operator): expected arrivals per partner, a form to enter a parcel by hand (it gets the next
 * SAARVYN ID and waits for the manager's approval), a lookup by ID, and the latest entries.
 */
export default function IntakePage() {
  const toast = useToast();
  const q = useApi("/warehouse/intake");
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [errs, setErrs] = useState({});
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const set = (k) => (e) =>
    setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const ready =
    f.partnerCode &&
    f.name.trim().length > 1 &&
    /\S+@\S+\.\S+/.test(f.email) &&
    /\d{10}/.test(f.phone.replace(/\D/g, "")) &&
    f.line1.trim().length > 2 &&
    f.pin;
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErrs({});
    try {
      const r = await api("/warehouse/intake", {
        body: {
          partnerCode: f.partnerCode,
          customer: { name: f.name.trim(), email: f.email.trim(), phone: f.phone.trim() },
          address: { line1: f.line1.trim(), ...(f.line2.trim() ? { line2: f.line2.trim() } : {}), pin: f.pin },
          size: f.size,
          fragile: f.fragile,
          codAmountPaise: Math.round(Number(f.cod || 0) * 100),
        },
      });
      toast(`${r.code} added. It waits for the manager's approval before planning.`);
      setF((x) => ({ ...blank, partnerCode: x.partnerCode }));
      await q.refetch();
    } catch (x) {
      setErrs(x.details?.fieldErrors ?? {});
      toast(x.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="New parcels"
        description={`${d.branch.city}: what partners will bring, parcels entered by hand, and a lookup by SAARVYN ID.`}
      />
      <ExpectedArrivals />
      <Card
        title="Enter a parcel"
        actions={
          <span className="flex items-center gap-2 caption-4 text-muted">
            Next ID <Id value={d.nextId} />
          </span>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Partner" required>
              {(x) => (
                <Select
                  id={x.id}
                  placeholder="Choose partner"
                  value={f.partnerCode}
                  onChange={set("partnerCode")}
                  options={d.partners.map((p) => ({ value: p.code, label: p.name }))}
                />
              )}
            </Field>
            <Field label="Customer name" required>
              {(x) => <Input id={x.id} value={f.name} onChange={set("name")} autoComplete="off" />}
            </Field>
            <Field label="Mobile number" required>
              {(x) => (
                <Input id={x.id} inputMode="tel" placeholder="98xxxxxx01" value={f.phone} onChange={set("phone")} />
              )}
            </Field>
            <Field label="Email" required description="The customer gets the slot choice and delivery code here.">
              {(x) => <Input id={x.id} type="email" value={f.email} onChange={set("email")} />}
            </Field>
            <Field label="House, building, street" required>
              {(x) => <Input id={x.id} value={f.line1} onChange={set("line1")} />}
            </Field>
            <Field label="Landmark (optional)">
              {(x) => <Input id={x.id} value={f.line2} onChange={set("line2")} />}
            </Field>
            <Field label="PIN code" required error={errs["address.pin"]?.[0]}>
              {(x) => (
                <Select
                  id={x.id}
                  placeholder="Choose PIN code"
                  value={f.pin}
                  onChange={set("pin")}
                  options={d.pins.map((p) => ({ value: p.pin, label: `${p.pin} · ${p.locality}` }))}
                />
              )}
            </Field>
            <Field label="Size">
              {() => (
                <div className="flex gap-2" role="radiogroup" aria-label="Size">
                  {[
                    ["S", "Small"],
                    ["M", "Medium"],
                    ["L", "Large"],
                  ].map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={f.size === k}
                      onClick={() => setF((x) => ({ ...x, size: k }))}
                      className={cx(
                        "press flex-1 rounded-full border px-3 py-2 caption-4",
                        f.size === k ? "border-transparent bg-accent text-accent-contrast" : "border-border",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </Field>
            <Field label="Cash on delivery, ₹ (0 if prepaid)">
              {(x) => <Input id={x.id} type="number" min={0} value={f.cod} placeholder="0" onChange={set("cod")} />}
            </Field>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Checkbox label="Fragile" checked={f.fragile} onChange={set("fragile")} />
            <Button
              type="submit"
              icon={<Ph.Plus size={16} />}
              loading={busy}
              disabled={!ready}
              disabledReason="Fill in every field"
            >
              Add parcel {d.nextId}
            </Button>
          </div>
        </form>
      </Card>
      <Lookup />
      <Card title="Entered recently">
        {!d.recent.length ? (
          <p className="body-6 text-muted">No parcels entered by hand yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {d.recent.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-2 body-6">
                <Id value={r.code} />
                <span className="text-muted">
                  {r.partner} · {r.pin} · class {r.class}
                  {r.cod ? ` · COD ${money(r.cod)}` : ""}
                </span>
                <span className="flex-1" />
                <Chip tone={r.approval === "APPROVED" ? "success" : r.approval === "REJECTED" ? "danger" : "warning"}>
                  {r.approval === "APPROVED"
                    ? "Approved"
                    : r.approval === "REJECTED"
                      ? "Rejected"
                      : "Waiting for approval"}
                </Chip>
                <span className="caption-5 text-muted">{when(r.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
