import { AVAILABILITY_KINDS, LEAVE_TYPES, leaveRequestBody } from "@saarvyn/shared";
import { useRouter } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { addDays, day, istToday, money, pct, words } from "@/lib/format.js";
import { ConfirmDialog, Tabs, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  DefinitionList,
  ErrorState,
  Field,
  Input,
  KpiTile,
  PageSkeleton,
  Ph,
  Select,
  StatusChip,
  Textarea,
} from "@/components/ui/primitives.jsx";
const AVAIL_LABEL = {
  ABSENCE: "Report absence",
  VEHICLE_PROBLEM: "Report vehicle problem",
  TEMP_UNAVAILABLE: "Temporarily unavailable",
};
/** Me (03 §5): attendance, leave, absence and vehicle reports, performance, consent, sign out. */
export default function AgentMe() {
  const q = useApi("/agent/me");
  const { logout } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const [lv, setLv] = useState({
    from: addDays(istToday(), 1),
    to: addDays(istToday(), 1),
    type: "CASUAL",
    reason: "",
  });
  const [av, setAv] = useState({ kind: "VEHICLE_PROBLEM", hours: "2", note: "" });
  const [withdraw, setWithdraw] = useState(false);
  if (q.isLoading) return <PageSkeleton rows={5} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <p className="title-3">{d.agent.name}</p>
        <p className="caption-2 font-mono text-muted">
          {d.agent.code} · {d.agent.vehicle ? `${words(d.agent.vehicle.type)} ${d.agent.vehicle.regNo}` : ""}
        </p>
      </Card>
      <div className="grid grid-cols-2 gap-2">
        <KpiTile label="Deliveries this week" value={d.performance.deliveriesThisWeek} />
        <KpiTile label="On time" value={pct(d.performance.onTimeRate)} />
        <KpiTile label="Pickups this week" value={d.performance.pickupsThisWeek} />
        <KpiTile label="Incentive earned" value={money(d.performance.incentiveEarnedPaise)} />
      </div>
      <Tabs
        tabs={[
          {
            value: "leave",
            label: "Leave",
            content: (
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-2 gap-2">
                  <Field label="From">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="date"
                        value={lv.from}
                        min={istToday()}
                        onChange={(e) => setLv({ ...lv, from: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="To">
                    {(f) => (
                      <Input
                        id={f.id}
                        type="date"
                        value={lv.to}
                        min={lv.from}
                        onChange={(e) => setLv({ ...lv, to: e.target.value })}
                      />
                    )}
                  </Field>
                </div>
                <Field label="Type">
                  {(f) => (
                    <Select
                      id={f.id}
                      value={lv.type}
                      onChange={(e) => setLv({ ...lv, type: e.target.value })}
                      options={LEAVE_TYPES.map((t) => ({ value: t, label: words(t) }))}
                    />
                  )}
                </Field>
                <Field label="Reason">
                  {(f) => (
                    <Textarea
                      id={f.id}
                      rows={2}
                      value={lv.reason}
                      onChange={(e) => setLv({ ...lv, reason: e.target.value })}
                    />
                  )}
                </Field>
                <Button
                  size="lg"
                  onClick={() => {
                    const p = leaveRequestBody.safeParse(lv);
                    if (!p.success) return toast(p.error.issues[0].message, "danger");
                    void api("/leave-requests", { body: p.data }).then(
                      () => {
                        toast("Leave requested. Your manager will decide.");
                        setLv({ ...lv, reason: "" });
                        void q.refetch();
                      },
                      (e) => toast(e.message, "danger"),
                    );
                  }}
                >
                  Request leave
                </Button>
                <ul className="flex flex-col gap-1">
                  {d.leave.map((l) => (
                    <li key={l._id} className="flex items-center justify-between gap-2 body-4">
                      {day(l.from)} to {day(l.to)} <StatusChip status={l.status} />
                    </li>
                  ))}
                </ul>
              </div>
            ),
          },
          {
            value: "report",
            label: "Report",
            content: (
              <div className="flex flex-col gap-3">
                <Field label="What happened">
                  {(f) => (
                    <Select
                      id={f.id}
                      value={av.kind}
                      onChange={(e) => setAv({ ...av, kind: e.target.value })}
                      options={AVAILABILITY_KINDS.map((k) => ({ value: k, label: AVAIL_LABEL[k] ?? words(k) }))}
                    />
                  )}
                </Field>
                <Field label="For how many hours">
                  {(f) => (
                    <Input
                      id={f.id}
                      type="number"
                      min={1}
                      max={24}
                      value={av.hours}
                      onChange={(e) => setAv({ ...av, hours: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Note">
                  {(f) => (
                    <Textarea
                      id={f.id}
                      rows={2}
                      value={av.note}
                      onChange={(e) => setAv({ ...av, note: e.target.value })}
                    />
                  )}
                </Field>
                <Button
                  size="lg"
                  disabled={!av.note.trim()}
                  disabledReason="Add a note"
                  onClick={() => {
                    const from = new Date();
                    const to = new Date(from.getTime() + Number(av.hours || 1) * 3600_000);
                    void api("/availability-reports", {
                      body: { kind: av.kind, from: from.toISOString(), to: to.toISOString(), note: av.note },
                    }).then(
                      () => {
                        toast("Sent. Your manager will move your stops if needed.");
                        setAv({ ...av, note: "" });
                      },
                      (e) => toast(e.message, "danger"),
                    );
                  }}
                >
                  Send report
                </Button>
              </div>
            ),
          },
          {
            value: "attendance",
            label: "Attendance",
            content: (
              <ul className="flex flex-col gap-1">
                {d.attendance.slice(0, 30).map((a) => (
                  <li key={a._id} className="flex items-center justify-between body-4">
                    {day(a.date)} <StatusChip status={a.status} />
                  </li>
                ))}
              </ul>
            ),
          },
        ]}
      />
      <Card title="Location consent">
        <DefinitionList
          items={[
            ["Status", d.agent.consent?.granted ? `Given (${d.agent.consent.version})` : "Not given"],
            ["Given on", d.agent.consent?.at ? day(d.agent.consent.at.slice(0, 10)) : "—"],
          ]}
        />
        {d.agent.consent?.granted ? (
          <Button variant="secondary" className="mt-3" onClick={() => setWithdraw(true)}>
            Withdraw consent
          </Button>
        ) : (
          <p className="mt-2 caption-2 text-muted">You are asked again when you start your next shift.</p>
        )}
      </Card>
      <Button
        size="lg"
        variant="ghost"
        icon={<Ph.SignOut size={20} />}
        onClick={async () => {
          await logout();
          router.push("/login");
        }}
      >
        Sign out
      </Button>
      <ConfirmDialog
        open={withdraw}
        onOpenChange={setWithdraw}
        title="Withdraw location consent"
        consequence="Tracking stops now. Shifts that need tracking cannot start until you give consent again, and your manager is told."
        confirmLabel="Withdraw"
        onConfirm={() =>
          api("/agent/consent/withdraw", { method: "POST" }).then(
            () => {
              toast("Consent withdrawn.");
              void q.refetch();
            },
            (e) => toast(e.message, "danger"),
          )
        }
      />
    </div>
  );
}
