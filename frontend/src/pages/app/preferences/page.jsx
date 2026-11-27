import { WINDOW_IDS, WINDOWS, preferencesBody } from "@saarvyn/shared";
import { useEffect, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Checkbox,
  ErrorState,
  Field,
  IconButton,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  Textarea,
} from "@/components/ui/primitives.jsx";
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Preferences (03 §8): ranked windows, days to avoid, gate instructions, alternate recipients (max 3), combine default, email. */
export default function Preferences() {
  const q = useApi("/me/preferences");
  const toast = useToast();
  const [v, setV] = useState(null);
  const [alt, setAlt] = useState({ name: "", relation: "" });
  useEffect(() => {
    if (q.data) setV({ ...q.data, emailOptIn: q.data.emailOptIn ?? { reports: false } });
  }, [q.data]);
  if (q.isLoading || !v) return q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <PageSkeleton />;
  const move = (i, d) => {
    const w = [...v.windows];
    const j = i + d;
    if (j < 0 || j >= w.length) return;
    [w[i], w[j]] = [w[j], w[i]];
    setV({ ...v, windows: w });
  };
  const save = async () => {
    const p = preferencesBody.safeParse({
      windows: v.windows,
      avoidDays: v.avoidDays,
      gateInstructions: v.gateInstructions ?? "",
      alternateRecipients: v.alternateRecipients,
      combineDeliveries: v.combineDeliveries,
      emailOptIn: v.emailOptIn,
    });
    if (!p.success) return toast(p.error.issues[0].message, "danger");
    await api("/me/preferences", { method: "PATCH", body: p.data }).then(
      () => (toast("Preferences saved."), q.refetch()),
      (e) => toast(e.message, "danger"),
    );
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Preferences"
        description="We use these when we suggest windows and if you do not choose one."
      />
      <Card title="Preferred windows, best first">
        <ol className="flex flex-col gap-2">
          {v.windows.map((w, i) => (
            <li key={w} className="flex items-center gap-2 body-6">
              <span className="w-6 mono-data">{i + 1}</span>
              <span className="h-2 w-2 rounded-full" style={{ background: WINDOWS[w].color }} />
              <span className="flex-1">{WINDOWS[w].label}</span>
              <IconButton size={32} label="Move up" onClick={() => move(i, -1)}>
                <Ph.ArrowUp size={14} />
              </IconButton>
              <IconButton size={32} label="Move down" onClick={() => move(i, 1)}>
                <Ph.ArrowDown size={14} />
              </IconButton>
              <IconButton
                size={32}
                label="Remove"
                onClick={() => setV({ ...v, windows: v.windows.filter((x) => x !== w) })}
              >
                <Ph.X size={14} />
              </IconButton>
            </li>
          ))}
        </ol>
        <div className="mt-3 flex flex-wrap gap-2">
          {WINDOW_IDS.filter((w) => !v.windows.includes(w)).map((w) => (
            <Button
              key={w}
              size="sm"
              variant="secondary"
              icon={<Ph.Plus size={14} />}
              onClick={() => setV({ ...v, windows: [...v.windows, w] })}
            >
              {WINDOWS[w].label}
            </Button>
          ))}
        </div>
      </Card>
      <Card title="Days to avoid">
        <div className="flex flex-wrap gap-4">
          {DAYS.map((d, i) => (
            <Checkbox
              key={d}
              label={d}
              checked={v.avoidDays.includes(i)}
              onChange={(e) =>
                setV({ ...v, avoidDays: e.target.checked ? [...v.avoidDays, i] : v.avoidDays.filter((x) => x !== i) })
              }
            />
          ))}
        </div>
      </Card>
      <Card title="Delivery instructions">
        <Field label="Gate or building instructions">
          {(f) => (
            <Textarea
              id={f.id}
              rows={2}
              maxLength={300}
              value={v.gateInstructions ?? ""}
              onChange={(e) => setV({ ...v, gateInstructions: e.target.value })}
            />
          )}
        </Field>
        <h3 className="mt-4 title-4">Who else can receive</h3>
        <ul className="mt-2 flex flex-col gap-1">
          {v.alternateRecipients.map((a, i) => (
            <li key={i} className="flex items-center gap-2 body-6">
              <span className="flex-1">
                {a.name} ({a.relation})
              </span>
              <IconButton
                size={32}
                label={`Remove ${a.name}`}
                onClick={() => setV({ ...v, alternateRecipients: v.alternateRecipients.filter((_, k) => k !== i) })}
              >
                <Ph.Trash size={14} />
              </IconButton>
            </li>
          ))}
        </ul>
        {v.alternateRecipients.length < 3 ? (
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <Field label="Name">
              {(f) => <Input id={f.id} value={alt.name} onChange={(e) => setAlt({ ...alt, name: e.target.value })} />}
            </Field>
            <Field label="Relation">
              {(f) => (
                <Input
                  id={f.id}
                  value={alt.relation}
                  onChange={(e) => setAlt({ ...alt, relation: e.target.value })}
                  placeholder="Neighbour"
                />
              )}
            </Field>
            <Button
              variant="secondary"
              disabled={!alt.name.trim() || !alt.relation.trim()}
              disabledReason="Enter a name and relation"
              onClick={() => {
                setV({ ...v, alternateRecipients: [...v.alternateRecipients, alt] });
                setAlt({ name: "", relation: "" });
              }}
            >
              Add
            </Button>
          </div>
        ) : (
          <p className="mt-2 caption-2 text-muted">Up to three people.</p>
        )}
      </Card>
      <Card title="Other">
        <div className="flex flex-col gap-3">
          <Checkbox
            label="Deliver my parcels together when they arrive the same day"
            checked={v.combineDeliveries}
            onChange={(e) => setV({ ...v, combineDeliveries: e.target.checked })}
          />
          <Checkbox
            label="Email me a monthly summary of my deliveries"
            checked={v.emailOptIn.reports}
            onChange={(e) => setV({ ...v, emailOptIn: { reports: e.target.checked } })}
          />
        </div>
      </Card>
      <Button className="self-start" onClick={save}>
        Save preferences
      </Button>
    </div>
  );
}
