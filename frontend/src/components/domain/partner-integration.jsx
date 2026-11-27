import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { when, words } from "@/lib/format.js";
import { DataTable, col } from "../ui/data-table.jsx";
import { ConfirmDialog, Dialog, Drawer, useReauth, useToast } from "../ui/overlays.jsx";
import {
  Button,
  Card,
  Checkbox,
  Chip,
  DefinitionList,
  ErrorState,
  Field,
  Input,
  PageSkeleton,
  Ph,
  StatusChip,
} from "../ui/primitives.jsx";
/** API keys (shown once), webhook URL and secret rotation, delivery log with replay (03 §2 partner detail, §7 integration). */
export function PartnerIntegration({ partnerId }) {
  const q = useApi(`/partners/${partnerId}`);
  const { can } = useAuth();
  const toast = useToast();
  const { withReauth, reauthDialog } = useReauth();
  const [newKey, setNewKey] = useState(null);
  const [keyName, setKeyName] = useState("");
  const [revoke, setRevoke] = useState(null);
  const [url, setUrl] = useState(null);
  const [active, setActive] = useState(null);
  const [secret, setSecret] = useState(null);
  const [delivery, setDelivery] = useState(null);
  const manage = can("partner.webhook.manage");
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const p = q.data;
  const act = async (fn, ok) => {
    try {
      await withReauth(fn);
      toast(ok);
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <Card title="API keys" actions={<span className="caption-5 font-mono text-muted">sar_live_{p.code}_…</span>}>
        <ul className="flex flex-col divide-y divide-border">
          {p.apiKeys.map((k) => (
            <li key={k._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="flex items-center gap-2">
                <span className="mono-data">{k.prefix}…</span> <span className="body-6">{k.name}</span>
                {k.revokedAt ? <Chip tone="danger">Revoked</Chip> : null}
              </span>
              <span className="flex items-center gap-2 caption-5 text-muted">
                Created {when(k.createdAt)}
                {manage && !k.revokedAt ? (
                  <Button size="sm" variant="ghost" onClick={() => setRevoke(k._id)}>
                    Revoke
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
          {!p.apiKeys.length ? <li className="py-2 body-6 text-muted">No keys yet.</li> : null}
        </ul>
        {manage ? (
          <form
            className="mt-3 flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                const r = await api(`/partners/${p._id}/api-keys`, { body: { name: keyName } });
                setNewKey(r.key);
                setKeyName("");
              }, "Key created.");
            }}
          >
            <Field label="Key name">
              {(f) => (
                <Input
                  id={f.id}
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder="Production"
                />
              )}
            </Field>
            <Button type="submit" variant="secondary" disabled={!keyName.trim()} disabledReason="Name the key">
              Create key
            </Button>
          </form>
        ) : null}
      </Card>
      <Card title="Webhook">
        <div className="flex flex-col gap-3">
          <DefinitionList
            items={[
              [
                "URL",
                <span key="u" className="break-all font-mono caption-4">
                  {p.webhook?.url ?? "Not set"}
                </span>,
              ],
              ["Status", p.webhook?.active ? "Active" : "Paused"],
              [
                "Signing secret",
                p.webhook?.secretLast4
                  ? `Ends in ${p.webhook.secretLast4}${p.webhook.rotating ? ". Previous secret valid for 24 hours." : ""}`
                  : "—",
              ],
            ]}
          />
          {manage ? (
            <>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Webhook URL">
                  {(f) => (
                    <Input
                      id={f.id}
                      value={url ?? p.webhook?.url ?? ""}
                      onChange={(e) => setUrl(e.target.value)}
                      className="font-mono"
                    />
                  )}
                </Field>
                <Checkbox
                  label="Active"
                  checked={active ?? !!p.webhook?.active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                <Button
                  variant="secondary"
                  onClick={() =>
                    act(
                      () =>
                        api(`/partners/${p._id}/webhook`, {
                          method: "PUT",
                          body: { url: url ?? p.webhook?.url ?? "", active: active ?? !!p.webhook?.active },
                        }),
                      "Webhook saved.",
                    )
                  }
                >
                  Save webhook
                </Button>
              </div>
              <Button
                variant="ghost"
                className="self-start"
                icon={<Ph.ArrowsClockwise size={16} />}
                onClick={() =>
                  act(async () => {
                    const r = await api(`/partners/${p._id}/webhook/rotate-secret`, {
                      method: "POST",
                    });
                    setSecret(r.secret);
                  }, "Secret rotated.")
                }
              >
                Rotate signing secret
              </Button>
            </>
          ) : null}
        </div>
      </Card>
      {p.fieldMapping?.length ? (
        <Card title="Field mapping">
          <table className="w-full">
            <thead>
              <tr>
                <th className="py-1 text-left caption-3 text-muted">Your field</th>
                <th className="py-1 text-left caption-3 text-muted">SAARVYN field</th>
                <th className="py-1 text-left caption-3 text-muted">Required</th>
              </tr>
            </thead>
            <tbody>
              {p.fieldMapping.map((m) => (
                <tr key={m.partnerField} className="border-t border-border">
                  <td className="py-1 font-mono caption-4">{m.partnerField}</td>
                  <td className="py-1 font-mono caption-4">{m.saarvynField}</td>
                  <td className="py-1 body-6">{m.required ? "Yes" : "No"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      <Card title="Webhook deliveries">
        <DataTable
          endpoint={`/partners/${p._id}/webhook-deliveries`}
          serverSearch={false}
          filters={[
            {
              key: "status",
              label: "Status",
              options: ["DELIVERED", "FAILED_RETRY", "DEAD"].map((s) => ({ value: s, label: words(s) })),
            },
          ]}
          onRowClick={setDelivery}
          columns={[
            col("createdAt", "When", (d) => <span className="mono-data">{when(d.createdAt)}</span>),
            col("event", "Event", (d) => <span className="font-mono caption-4">{d.event}</span>),
            col("status", "Status", (d) => <StatusChip status={d.status} />),
            col("attempt", "Attempt"),
            col("responseCode", "Response", (d) => (
              <span className="mono-data">
                {d.responseCode ?? "—"}
                {d.responseMs ? ` · ${d.responseMs} ms` : ""}
              </span>
            )),
            col("replay", "", (d) =>
              manage && d.status !== "DELIVERED" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    void act(
                      () => api(`/webhook-deliveries/${d._id}/replay`, { method: "POST" }),
                      "Queued for replay.",
                    );
                  }}
                >
                  Replay
                </Button>
              ) : null,
            ),
          ]}
          empty={{ title: "No deliveries yet", text: "Status events are sent here as parcels move." }}
        />
      </Card>
      <Dialog
        open={!!newKey}
        onOpenChange={(o) => !o && setNewKey(null)}
        title="Copy your new key"
        description="This is the only time the full key is shown. Store it in your secrets manager."
      >
        <div className="flex items-center gap-2">
          <code className="flex-1 break-all rounded-lg bg-surface-hover p-3 font-mono caption-4">{newKey}</code>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => newKey && navigator.clipboard.writeText(newKey).then(() => toast("Copied."))}
          >
            Copy
          </Button>
        </div>
      </Dialog>
      <Dialog
        open={!!secret}
        onOpenChange={(o) => !o && setSecret(null)}
        title="New signing secret"
        description="Shown once. The previous secret keeps working for 24 hours."
      >
        <code className="block break-all rounded-lg bg-surface-hover p-3 font-mono caption-4">{secret}</code>
      </Dialog>
      <ConfirmDialog
        open={!!revoke}
        onOpenChange={(o) => !o && setRevoke(null)}
        title="Revoke this key"
        consequence="Requests using it fail at once with 401. This cannot be undone."
        confirmLabel="Revoke key"
        onConfirm={() => act(() => api(`/partners/${p._id}/api-keys/${revoke}`, { method: "DELETE" }), "Key revoked.")}
      />
      <Drawer open={!!delivery} onOpenChange={(o) => !o && setDelivery(null)} title="Webhook delivery">
        {delivery ? (
          <div className="flex flex-col gap-3">
            <DefinitionList
              items={[
                ["Event", delivery.event],
                ["Event ID", delivery.eventId],
                ["Status", words(delivery.status)],
                ["Attempt", String(delivery.attempt)],
                ["Next attempt", when(delivery.nextAttemptAt)],
                ["Error", delivery.error ?? "—"],
              ]}
            />
            <pre className="max-h-96 overflow-auto rounded-lg bg-surface-hover p-3 font-mono caption-4">
              {JSON.stringify(delivery.payload, null, 2)}
            </pre>
          </div>
        ) : null}
      </Drawer>
      {reauthDialog}
    </div>
  );
}
