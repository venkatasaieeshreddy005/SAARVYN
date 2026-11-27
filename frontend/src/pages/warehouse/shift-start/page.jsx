import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { when } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  PageHeader,
  PageSkeleton,
  Ph,
} from "@/components/ui/primitives.jsx";

const ATT = {
  PRESENT: ["success", "Present"],
  LATE: ["warning", "Late"],
  ABSENT: ["danger", "Absent"],
  LEAVE: ["muted", "On leave"],
  NOT_CHECKED_IN: ["muted", "Not started"],
};

/**
 * Shift start (warehouse operator): when an agent is at the warehouse, send them a start code. They enter it on their
 * phone; that marks attendance, hands over all of today's parcels to them and gets their route ready.
 */
export default function ShiftStartPage() {
  const toast = useToast();
  const q = useApi("/warehouse/shift-start", { refetchInterval: 30_000 });
  const [busy, setBusy] = useState(null);
  const [sent, setSent] = useState({});
  useRealtime({}, ["/warehouse/shift-start"]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const send = async (a) => {
    setBusy(a.agentId);
    try {
      const r = await api(`/warehouse/shift-start/${a.agentId}/send-code`, { method: "POST" });
      setSent((x) => ({ ...x, [a.agentId]: r.sentTo }));
      toast(`Code sent to ${a.name} (${r.sentTo}). It works for ${r.expiresInMinutes} minutes.`);
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  const agents = q.data.agents;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Shift start"
        description={`When an agent is here at the warehouse, send them a start code. They enter it on their phone to start; their parcels are then handed over and their route is ready. Codes can be sent until ${q.data.dayClose}; agents can keep delivering until they press End shift.`}
      />
      {!agents.length ? (
        <EmptyState
          icon={<Ph.Users size={32} />}
          title="No agents rostered today"
          text="Shifts are planned on the manager's Shifts and leave page."
        />
      ) : (
        <Card padded={false}>
          <div className="overflow-auto">
            <table className="w-full min-w-[48rem] text-left">
              <thead className="caption-3 text-muted">
                <tr>
                  <th className="px-4 py-3">Agent</th>
                  <th className="px-4 py-3">Shift</th>
                  <th className="px-4 py-3">Attendance</th>
                  <th className="px-4 py-3">To hand over</th>
                  <th className="px-4 py-3">Out for delivery</th>
                  <th className="px-4 py-3 text-right">Start code</th>
                </tr>
              </thead>
              <tbody>
                {agents.map((a) => {
                  const [tone, label] = ATT[a.attendance] ?? ATT.NOT_CHECKED_IN;
                  return (
                    <tr key={a.agentId} className="border-t border-border body-6">
                      <td className="px-4 py-3">
                        <span className="title-4">{a.name}</span>
                        <span className="caption-5 block text-muted">
                          {a.code} · {a.vehicle === "VAN" ? "Van" : "Bike"}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono">{a.shift}</td>
                      <td className="px-4 py-3">
                        <Chip tone={tone}>{label}</Chip>
                        {a.started ? <span className="caption-5 block text-success">Working</span> : null}
                        {a.ended ? <span className="caption-5 block text-muted">Shift ended</span> : null}
                        {!a.started && !a.ended && a.codeRequestedAt && !a.codeActive ? (
                          <span className="caption-5 block font-medium text-warning">
                            Asked for a code at {when(a.codeRequestedAt).split(", ").pop()}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 mono-data">{a.toHandOver}</td>
                      <td className="px-4 py-3 mono-data">{a.outForDelivery}</td>
                      <td className="px-4 py-3 text-right">
                        {a.started || a.ended ? (
                          <span className="caption-5 text-muted">{a.ended ? "Shift ended" : "Shift started"}</span>
                        ) : (
                          <span className="inline-flex flex-col items-end gap-1">
                            <Button
                              size="sm"
                              icon={<Ph.Key size={14} />}
                              loading={busy === a.agentId}
                              disabled={!a.canStartNow}
                              disabledReason="Today's shifts are closed"
                              onClick={() => send(a)}
                            >
                              {a.codeActive ? "Send a new code" : "Send code"}
                            </Button>
                            {a.codeActive ? (
                              <span className="caption-5 text-muted">
                                Sent {when(a.codeSentAt).split(", ").pop()}
                                {sent[a.agentId] ? ` to ${sent[a.agentId]}` : ""}
                              </span>
                            ) : null}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
