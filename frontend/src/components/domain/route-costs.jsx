import { useEffect, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { useToast } from "../ui/overlays.jsx";
import { Button, Card, Field, Input } from "../ui/primitives.jsx";

/** Route cost rates the optimiser minimises: rupees per km by vehicle and rupees per minute of the agent's time. */
export function RouteCostsCard({ branchId }) {
  const q = useApi(branchId ? `/branches/${branchId}/slot-settings` : null);
  const toast = useToast();
  const [v, setV] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const c = q.data?.routeCosts;
    if (c) setV({ bike: c.bikePerKmPaise / 100, van: c.vanPerKmPaise / 100, minute: c.perMinutePaise / 100 });
  }, [q.data]);
  if (!v) return null;
  const save = async () => {
    setBusy(true);
    try {
      await api(`/branches/${branchId}/route-costs`, {
        method: "PUT",
        body: {
          bikePerKmPaise: Math.round(Number(v.bike) * 100),
          vanPerKmPaise: Math.round(Number(v.van) * 100),
          perMinutePaise: Math.round(Number(v.minute) * 100),
        },
      });
      toast("Route costs saved. The next routes use them.");
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  const field = (k, label) => (
    <Field label={label}>
      {(f) => (
        <Input
          id={f.id}
          type="number"
          min={0}
          step="0.5"
          value={v[k]}
          onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value }))}
        />
      )}
    </Field>
  );
  return (
    <Card title="Route cost">
      <p className="mb-3 body-6 text-muted">
        The AI orders every route for the lowest cost: distance by vehicle plus the agent's time, while keeping customer
        windows. Change the rates to match your costs.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        {field("bike", "Bike, ₹ per km")}
        {field("van", "Van, ₹ per km")}
        {field("minute", "Agent time, ₹ per minute")}
      </div>
      <Button className="mt-3" loading={busy} onClick={save}>
        Save route cost
      </Button>
    </Card>
  );
}
