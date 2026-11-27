import { PERMISSION_TOGGLES, settingsPatchBody } from "@saarvyn/shared";
import { useEffect, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { money, words } from "@/lib/format.js";
import { Tabs, useReauth, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Checkbox,
  ErrorState,
  Field,
  Input,
  PageHeader,
  PageSkeleton,
} from "@/components/ui/primitives.jsx";
const TOGGLE_TEXT = {
  BM_CAN_CREATE_SUPPORT: "Branch managers can create support executives",
  SE_CAN_RESCHEDULE: "Support executives can reschedule on behalf of customers",
  OPS_CAN_VIEW_FINANCE: "Ops admins can view finance",
  BM_CAN_MARK_LOST: "Branch managers can mark parcels lost",
};
const MONEY_KEYS = new Set([
  "deliveredS",
  "deliveredM",
  "deliveredL",
  "fragileSurcharge",
  "codFee",
  "returnPickup",
  "rtoHandover",
  "slaPenalty",
  "agentBaseSalaryMonthly",
  "agentIncentiveDelivery",
  "agentIncentivePickup",
  "operatorSalaryMonthly",
]);
export default function SettingsPage() {
  const q = useApi("/settings");
  const toast = useToast();
  const { withReauth, reauthDialog } = useReauth();
  const { me } = useAuth();
  const [s, setS] = useState(null);
  useEffect(() => {
    if (q.data) setS(q.data);
  }, [q.data]);
  if (q.isLoading || !s) return q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <PageSkeleton />;
  const save = async (part, label) => {
    const p = settingsPatchBody.safeParse(part);
    if (!p.success) return toast(p.error.issues[0].message, "danger");
    await withReauth(() => api("/settings", { method: "PATCH", body: p.data })).then(
      () => (toast(`${label} saved.`), q.refetch()),
      (e) => toast(e.message, "danger"),
    );
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Company settings" description="Changes apply to every branch and are audited." />
      <Tabs
        tabs={[
          {
            value: "cutoffs",
            label: "Cutoffs",
            content: (
              <Card>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {["planAt", "selectionCloseAt", "receivingCutoff", "checkInBy", "finalDispatchAt"].map((k) => (
                    <Field key={k} label={words(k.replace(/([A-Z])/g, "_$1"))}>
                      {(f) => (
                        <Input
                          id={f.id}
                          type="time"
                          value={String(s.cutoffs[k])}
                          onChange={(e) => setS({ ...s, cutoffs: { ...s.cutoffs, [k]: e.target.value } })}
                        />
                      )}
                    </Field>
                  ))}
                  <Field label="Reservation hold minutes">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="number"
                        value={Number(s.cutoffs.holdMinutes)}
                        onChange={(e) => setS({ ...s, cutoffs: { ...s.cutoffs, holdMinutes: Number(e.target.value) } })}
                      />
                    )}
                  </Field>
                </div>
                <Button className="mt-4" onClick={() => save({ cutoffs: s.cutoffs }, "Cutoffs")}>
                  Save cutoffs
                </Button>
              </Card>
            ),
          },
          {
            value: "pricing",
            label: "Pricing",
            content: (
              <Card>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {Object.entries(s.pricing)
                    .filter(([, v]) => typeof v === "number")
                    .map(([k, v]) => (
                      <Field
                        key={k}
                        label={`${words(k.replace(/([A-Z])/g, "_$1"))}${MONEY_KEYS.has(k) ? " (₹)" : ""}`}
                        description={MONEY_KEYS.has(k) ? money(v) : undefined}
                      >
                        {(f) => (
                          <Input
                            id={f.id}
                            type="number"
                            step={MONEY_KEYS.has(k) ? "0.01" : "1"}
                            value={MONEY_KEYS.has(k) ? v / 100 : v}
                            onChange={(e) =>
                              setS({
                                ...s,
                                pricing: {
                                  ...s.pricing,
                                  [k]: MONEY_KEYS.has(k)
                                    ? Math.round(Number(e.target.value) * 100)
                                    : Number(e.target.value),
                                },
                              })
                            }
                          />
                        )}
                      </Field>
                    ))}
                </div>
                <Button className="mt-4" onClick={() => save({ pricing: s.pricing }, "Pricing")}>
                  Save pricing
                </Button>
              </Card>
            ),
          },
          {
            value: "limits",
            label: "Slot limits and OTP",
            content: (
              <Card>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                  <Field label="Minimum buffer %">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="number"
                        value={s.defaultSlotLimits.bufferPctMin}
                        onChange={(e) =>
                          setS({
                            ...s,
                            defaultSlotLimits: { ...s.defaultSlotLimits, bufferPctMin: Number(e.target.value) },
                          })
                        }
                      />
                    )}
                  </Field>
                  <Field label="Maximum buffer %">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="number"
                        value={s.defaultSlotLimits.bufferPctMax}
                        onChange={(e) =>
                          setS({
                            ...s,
                            defaultSlotLimits: { ...s.defaultSlotLimits, bufferPctMax: Number(e.target.value) },
                          })
                        }
                      />
                    )}
                  </Field>
                  <Field label="Max capacity multiplier">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="number"
                        step="0.1"
                        value={s.defaultSlotLimits.capacityMultiplierMax}
                        onChange={(e) =>
                          setS({
                            ...s,
                            defaultSlotLimits: {
                              ...s.defaultSlotLimits,
                              capacityMultiplierMax: Number(e.target.value),
                            },
                          })
                        }
                      />
                    )}
                  </Field>
                  <Field label="OTP wrong tries before lock">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="number"
                        value={s.otp.maxTries}
                        onChange={(e) => setS({ ...s, otp: { ...s.otp, maxTries: Number(e.target.value) } })}
                      />
                    )}
                  </Field>
                </div>
                <Button
                  className="mt-4"
                  onClick={() =>
                    save(
                      { defaultSlotLimits: s.defaultSlotLimits, otp: { length: 6, maxTries: s.otp.maxTries } },
                      "Limits",
                    )
                  }
                >
                  Save limits
                </Button>
              </Card>
            ),
          },
          {
            value: "email",
            label: "Email sender",
            content: (
              <Card>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <Field label="From name">
                    {(f) => (
                      <Input
                        id={f.id}
                        value={s.email.fromName}
                        onChange={(e) => setS({ ...s, email: { ...s.email, fromName: e.target.value } })}
                      />
                    )}
                  </Field>
                  <Field label="From address">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="email"
                        value={s.email.fromAddress}
                        onChange={(e) => setS({ ...s, email: { ...s.email, fromAddress: e.target.value } })}
                      />
                    )}
                  </Field>
                </div>
                <Button className="mt-4" onClick={() => save({ email: s.email }, "Email sender")}>
                  Save sender
                </Button>
              </Card>
            ),
          },
          {
            value: "permissions",
            label: "Permission toggles",
            content: (
              <Card>
                <div className="flex flex-col gap-3">
                  {PERMISSION_TOGGLES.map((t) => (
                    <Checkbox
                      key={t}
                      label={TOGGLE_TEXT[t] ?? words(t)}
                      checked={!!s.permissionToggles[t]}
                      onChange={(e) =>
                        setS({ ...s, permissionToggles: { ...s.permissionToggles, [t]: e.target.checked } })
                      }
                    />
                  ))}
                </div>
                <Button
                  className="mt-4"
                  onClick={() => save({ permissionToggles: s.permissionToggles }, "Permission toggles")}
                >
                  Save toggles
                </Button>
              </Card>
            ),
          },
          ...(me?.featureFlags.demoMode
            ? [
                {
                  value: "demo",
                  label: "Demo",
                  content: (
                    <Card>
                      <p className="body-6">Demo mode is on. Reset the demo from the Simulator page.</p>
                      <p className="mt-2 caption-2 text-muted">
                        Last reset{" "}
                        {s.demo?.lastResetAt
                          ? new Date(s.demo.lastResetAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
                          : "never"}
                        .
                      </p>
                    </Card>
                  ),
                },
              ]
            : []),
        ]}
      />
      {reauthDialog}
    </div>
  );
}
