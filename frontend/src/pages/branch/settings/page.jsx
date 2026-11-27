import { WINDOW_IDS, WINDOWS, slotSettingsBody } from "@saarvyn/shared";
import { useEffect, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { RouteCostsCard } from "@/components/domain/route-costs.jsx";
import { useBranch } from "@/lib/branch.js";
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
  Select,
} from "@/components/ui/primitives.jsx";
/** Branch settings (03 §3): slot settings within the limits, gate instruction templates, notification preferences. */
export default function BranchSettings() {
  const b = useBranch();
  const q = useApi(b ? `/branches/${b.id}` : null);
  const toast = useToast();
  const [s, setS] = useState(null);
  const [tpl, setTpl] = useState([]);
  const [newTpl, setNewTpl] = useState("");
  const [prefs, setPrefs] = useState({});
  useEffect(() => {
    if (q.data) {
      setS(q.data.slotSettings);
      setTpl(q.data.gateInstructionTemplates ?? []);
      setPrefs({ dailyReportEmail: true, slaRiskAlerts: true, ...(q.data.notificationPrefs ?? {}) });
    }
  }, [q.data]);
  if (!b || q.isLoading || !s)
    return q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <PageSkeleton />;
  const lim = q.data.slotLimits;
  const saveSlots = async () => {
    const p = slotSettingsBody.safeParse(s);
    if (!p.success) return toast(p.error.issues[0].message, "danger");
    if (s.bufferPct < lim.bufferPctMin || s.bufferPct > lim.bufferPctMax)
      return toast(`Buffer must be between ${lim.bufferPctMin}% and ${lim.bufferPctMax}%.`, "danger");
    await api(`/branches/${b.id}/slot-settings`, { method: "PUT", body: p.data }).then(
      () => (toast("Slot settings saved. They apply from the next plan."), q.refetch()),
      (e) => toast(e.message, "danger"),
    );
  };
  const savePrefs = (t = tpl, n = prefs) =>
    api(`/branches/${b.id}/preferences`, {
      method: "PUT",
      body: { gateInstructionTemplates: t, notificationPrefs: n },
    }).then(
      () => toast("Preferences saved."),
      (e) => toast(e.message, "danger"),
    );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Branch settings" description={`${b.city}. Changes are audited.`} />
      <Card title="Slot settings">
        <div className="flex flex-col gap-4">
          <fieldset>
            <legend className="body-5">Windows enabled</legend>
            <div className="mt-2 flex flex-wrap gap-4">
              {WINDOW_IDS.map((w) => (
                <Checkbox
                  key={w}
                  label={`${w} ${WINDOWS[w].label}`}
                  checked={s.windowsEnabled.includes(w)}
                  onChange={(e) =>
                    setS({
                      ...s,
                      windowsEnabled: e.target.checked
                        ? [...s.windowsEnabled, w]
                        : s.windowsEnabled.filter((x) => x !== w),
                    })
                  }
                />
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <Field label="Buffer percent" description={`Between ${lim.bufferPctMin} and ${lim.bufferPctMax}.`}>
              {(f) => (
                <Input
                  id={f.id}
                  aria-describedby={f.describedBy}
                  type="number"
                  min={lim.bufferPctMin}
                  max={lim.bufferPctMax}
                  value={s.bufferPct}
                  onChange={(e) => setS({ ...s, bufferPct: Number(e.target.value) })}
                />
              )}
            </Field>
            <Field label="Max stops per bike">
              {(f) => (
                <Input
                  id={f.id}
                  type="number"
                  value={s.maxStopsBike}
                  onChange={(e) => setS({ ...s, maxStopsBike: Number(e.target.value) })}
                />
              )}
            </Field>
            <Field label="Max stops per van">
              {(f) => (
                <Input
                  id={f.id}
                  type="number"
                  value={s.maxStopsVan}
                  onChange={(e) => setS({ ...s, maxStopsVan: Number(e.target.value) })}
                />
              )}
            </Field>
            <Field label="AI autonomy">
              {(f) => (
                <Select
                  id={f.id}
                  value={s.autonomyMode}
                  onChange={(e) => setS({ ...s, autonomyMode: e.target.value })}
                  options={[
                    { value: "AUTO", label: "Auto" },
                    { value: "ASSISTED", label: "Assisted" },
                  ]}
                />
              )}
            </Field>
          </div>
          <Button className="self-start" onClick={saveSlots}>
            Save slot settings
          </Button>
        </div>
      </Card>
      <RouteCostsCard branchId={b.id} />
      <Card title="Gate instruction templates">
        <p className="caption-2 text-muted">Agents pick these when they record how to reach a door.</p>
        <ul className="mt-3 flex flex-col gap-2">
          {tpl.map((t, i) => (
            <li key={i} className="flex items-center gap-2 body-6">
              <span className="flex-1">{t}</span>
              <IconButton
                size={32}
                label={`Remove ${t}`}
                onClick={() => {
                  const n = tpl.filter((_, k) => k !== i);
                  setTpl(n);
                  void savePrefs(n);
                }}
              >
                <Ph.Trash size={16} />
              </IconButton>
            </li>
          ))}
        </ul>
        <form
          className="mt-3 flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = [...tpl, newTpl.trim()];
            setTpl(n);
            setNewTpl("");
            void savePrefs(n);
          }}
        >
          <Field label="New template">
            {(f) => (
              <Input
                id={f.id}
                maxLength={200}
                value={newTpl}
                onChange={(e) => setNewTpl(e.target.value)}
                placeholder="Ask security to call the flat"
              />
            )}
          </Field>
          <Button
            type="submit"
            variant="secondary"
            disabled={!newTpl.trim() || tpl.length >= 20}
            disabledReason="Type a template"
          >
            Add
          </Button>
        </form>
      </Card>
      <Card title="Notifications">
        <div className="flex flex-col gap-3">
          <Checkbox
            label="Email me the daily branch report at 23:00"
            checked={!!prefs.dailyReportEmail}
            onChange={(e) => {
              const n = { ...prefs, dailyReportEmail: e.target.checked };
              setPrefs(n);
              void savePrefs(tpl, n);
            }}
          />
          <Checkbox
            label="Alert me when stops are likely to miss their window"
            checked={!!prefs.slaRiskAlerts}
            onChange={(e) => {
              const n = { ...prefs, slaRiskAlerts: e.target.checked };
              setPrefs(n);
              void savePrefs(tpl, n);
            }}
          />
        </div>
      </Card>
    </div>
  );
}
