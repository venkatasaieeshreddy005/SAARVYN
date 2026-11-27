import { ZONE_COLORS } from "@saarvyn/shared";
import { useEffect, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { useBranch } from "@/lib/branch.js";
import { RouteCanvas } from "@/components/domain/route-canvas.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import { Button, Card, ErrorState, Input, PageHeader, PageSkeleton, Ph, Select } from "@/components/ui/primitives.jsx";

/**
 * Zones (manager): the branch's five delivery zones. Rename them, change their colour and move PIN codes between
 * them. Slot capacity, agent territories and routes all follow these zones from the next plan.
 */
export default function ZonesPage() {
  const b = useBranch();
  const { can } = useAuth();
  const toast = useToast();
  const q = useApi(b ? `/branches/${b.id}/zones` : null);
  const [zones, setZones] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.data) setZones(q.data.zones.map((z) => ({ ...z })));
  }, [q.data]);
  if (!b || q.isLoading || !zones)
    return q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <PageSkeleton />;
  const editable = can("branch.slotSettings.edit");
  const locality = Object.fromEntries(q.data.zones.flatMap((z) => z.localities.map((l) => [l.pin, l.locality])));
  const dirty =
    JSON.stringify(zones.map(({ code, name, color, pins }) => ({ code, name, color, pins }))) !==
    JSON.stringify(q.data.zones.map(({ code, name, color, pins }) => ({ code, name, color, pins })));
  const empty = zones.filter((z) => !z.pins.length);
  const rename = (code, name) => setZones((zs) => zs.map((z) => (z.code === code ? { ...z, name } : z)));
  const recolor = (code, color) => setZones((zs) => zs.map((z) => (z.code === code ? { ...z, color } : z)));
  const movePin = (pin, to) =>
    setZones((zs) =>
      zs.map((z) => ({
        ...z,
        pins: z.code === to ? [...z.pins.filter((p) => p !== pin), pin] : z.pins.filter((p) => p !== pin),
      })),
    );
  const save = async () => {
    setBusy(true);
    try {
      await api(`/branches/${b.id}/zones`, {
        method: "PUT",
        body: { zones: zones.map(({ code, name, color, pins }) => ({ code, name: name.trim(), color, pins })) },
      });
      toast("Zones saved. The next plan uses them.");
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Zones"
        description="Your service area in five zones. Capacity is planned per zone, and each agent works inside their own zones so routes never cross."
        actions={
          editable ? (
            <>
              {dirty ? (
                <Button variant="secondary" onClick={() => setZones(q.data.zones.map((z) => ({ ...z })))}>
                  Undo changes
                </Button>
              ) : null}
              <Button
                icon={<Ph.Check size={16} />}
                disabled={!dirty || empty.length > 0 || zones.some((z) => z.name.trim().length < 2)}
                disabledReason={empty.length ? "Every zone needs at least one PIN code" : "No changes"}
                loading={busy}
                onClick={save}
              >
                Save zones
              </Button>
            </>
          ) : null
        }
      />
      <Card title="Zone map">
        <RouteCanvas routes={[]} zones={zones} height={440} colorZones />
        <ul className="mt-3 flex flex-wrap gap-2">
          {zones.map((z) => (
            <li key={z.code} className="inline-flex items-center gap-1 caption-4">
              <span className="h-3 w-3 rounded-full" style={{ background: z.color }} /> {z.name}
            </li>
          ))}
        </ul>
      </Card>
      <div>
        <div className="grid content-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {zones.map((z) => (
            <Card key={z.code}>
              <div className="flex items-center gap-2">
                <label
                  className="relative h-8 w-8 shrink-0 cursor-pointer rounded-full"
                  style={{ background: z.color }}
                >
                  <span className="sr-only">Colour of {z.name}</span>
                  <select
                    className="absolute inset-0 cursor-pointer opacity-0"
                    value={z.color}
                    disabled={!editable}
                    onChange={(e) => recolor(z.code, e.target.value)}
                  >
                    {ZONE_COLORS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <Input
                  aria-label={`Name of zone ${z.code}`}
                  value={z.name}
                  disabled={!editable}
                  maxLength={40}
                  onChange={(e) => rename(z.code, e.target.value)}
                />
              </div>
              <p className="mt-2 caption-5 text-muted">
                {z.code} · {z.pins.length} PIN code{z.pins.length === 1 ? "" : "s"}
              </p>
              <ul className="mt-3 flex flex-col gap-1">
                {z.pins.map((pin) => (
                  <li key={pin} className="flex items-center gap-2 rounded-lg bg-surface-hover px-2 py-1">
                    <span className="mono-data">{pin}</span>
                    <span className="min-w-0 flex-1 truncate body-6" title={locality[pin] ?? pin}>
                      {locality[pin] ?? pin}
                    </span>
                    {editable ? (
                      <Select
                        style={{ width: "9.5rem" }}
                        aria-label={`Move ${pin} to`}
                        value=""
                        placeholder="Move to"
                        options={zones.filter((x) => x.code !== z.code).map((x) => ({ value: x.code, label: x.name }))}
                        onChange={(e) => e.target.value && movePin(pin, e.target.value)}
                      />
                    ) : null}
                  </li>
                ))}
                {!z.pins.length ? (
                  <li className="flex items-center gap-2 body-6 text-warning">
                    <Ph.Warning size={16} /> Move at least one PIN code here, or into another zone.
                  </li>
                ) : null}
              </ul>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
