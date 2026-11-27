import { inviteManagerBody } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { when } from "@/lib/format.js";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { ConfirmDialog, Dialog, useReauth, useToast } from "@/components/ui/overlays.jsx";
import { Button, Field, Input, PageHeader, Ph, Select, StatusChip } from "@/components/ui/primitives.jsx";
export default function ManagersPage() {
  const q = useApi("/managers");
  const branches = useApi("/branches");
  const toast = useToast();
  const { withReauth, reauthDialog } = useReauth();
  const [invite, setInvite] = useState(false);
  const [transfer, setTransfer] = useState(null);
  const [deact, setDeact] = useState(null);
  const [v, setV] = useState({ name: "", email: "", phone: "+91", branchId: "", replaceExisting: "" });
  const [to, setTo] = useState({ branchId: "", replaceExisting: "" });
  const [e, setE] = useState({});
  const live = (branches.data?.items ?? []).filter((b) => ["ACTIVE", "PAUSED", "DRAFT"].includes(b.status));
  const target = live.find((b) => b.id === v.branchId);
  const run = async (fn, ok) => {
    try {
      await fn();
      toast(ok);
      await q.refetch();
      return true;
    } catch (err) {
      toast(err.message, "danger");
      return false;
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Branch managers"
        description="One manager per branch. Branches without a manager are run by an admin."
        actions={
          <Button icon={<Ph.UserPlus size={16} />} onClick={() => setInvite(true)}>
            Invite manager
          </Button>
        }
      />
      <DataTable
        rows={q.data?.items ?? []}
        rowKey={(m) => m.userId}
        serverSearch={false}
        columns={[
          col("name", "Name", undefined, { sort: true }),
          col("branch", "Branch", (m) => (m.branch ? `${m.branch.city} ${m.branch.code}` : "Unassigned")),
          col("status", "Status", (m) => <StatusChip status={m.status} />),
          col("email", "Email"),
          col("lastLoginAt", "Last sign in", (m) => when(m.lastLoginAt)),
          col("actions", "Actions", (m) => (
            <div className="flex gap-1">
              {m.status === "INVITED" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    run(() => api(`/managers/${m.userId}/resend-invite`, { method: "POST" }), "Invite sent again.")
                  }
                >
                  Resend invite
                </Button>
              ) : null}
              {m.status !== "DEACTIVATED" ? (
                <Button size="sm" variant="ghost" onClick={() => setTransfer(m)}>
                  Transfer
                </Button>
              ) : null}
              {m.status !== "DEACTIVATED" ? (
                <Button size="sm" variant="ghost" onClick={() => setDeact(m)}>
                  Deactivate
                </Button>
              ) : null}
            </div>
          )),
        ]}
        empty={{ title: "No managers yet", text: "Invite a manager for each live branch." }}
      />
      <Dialog
        open={invite}
        onOpenChange={setInvite}
        title="Invite a branch manager"
        footer={
          <Button
            onClick={async () => {
              const p = inviteManagerBody.safeParse({
                name: v.name,
                email: v.email,
                phone: v.phone,
                branchId: v.branchId,
                ...(v.replaceExisting ? { replaceExisting: v.replaceExisting } : {}),
              });
              if (!p.success)
                return setE(Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])));
              setE({});
              if (await run(() => api("/managers/invite", { body: p.data }), `Invite sent to ${v.email}.`))
                setInvite(false);
            }}
          >
            Send invite
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Name" error={e.name} required>
            {(f) => <Input id={f.id} value={v.name} onChange={(ev) => setV({ ...v, name: ev.target.value })} />}
          </Field>
          <Field label="Email" error={e.email} required>
            {(f) => (
              <Input id={f.id} type="email" value={v.email} onChange={(ev) => setV({ ...v, email: ev.target.value })} />
            )}
          </Field>
          <Field label="Phone" error={e.phone} required>
            {(f) => <Input id={f.id} value={v.phone} onChange={(ev) => setV({ ...v, phone: ev.target.value })} />}
          </Field>
          <Field label="Branch" error={e.branchId} required>
            {(f) => (
              <Select
                id={f.id}
                value={v.branchId}
                onChange={(ev) => setV({ ...v, branchId: ev.target.value })}
                placeholder="Choose a branch"
                options={live.map((b) => ({
                  value: b.id,
                  label: `${b.city}${b.manager ? ` (manager: ${b.manager})` : " (no manager)"}`,
                }))}
              />
            )}
          </Field>
          {target?.manager ? (
            <Field label={`Replace ${target.manager}`} description="The branch already has a manager.">
              {(f) => (
                <Select
                  id={f.id}
                  value={v.replaceExisting}
                  onChange={(ev) => setV({ ...v, replaceExisting: ev.target.value })}
                  placeholder="Choose what happens to them"
                  options={[
                    { value: "DEACTIVATE", label: "Deactivate the current manager" },
                    { value: "MOVE_TO_BRANCH", label: "Move them to another branch" },
                  ]}
                />
              )}
            </Field>
          ) : null}
        </div>
      </Dialog>
      <Dialog
        open={!!transfer}
        onOpenChange={(o) => !o && setTransfer(null)}
        title={`Transfer ${transfer?.name ?? ""}`}
        footer={
          <Button
            disabled={!to.branchId}
            disabledReason="Choose a branch"
            onClick={async () => {
              if (
                await run(
                  () =>
                    api(`/managers/${transfer.userId}/transfer`, {
                      body: {
                        toBranchId: to.branchId,
                        ...(to.replaceExisting ? { replaceExisting: to.replaceExisting } : {}),
                      },
                    }),
                  "Manager transferred.",
                )
              )
                setTransfer(null);
            }}
          >
            Transfer
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="New branch">
            {(f) => (
              <Select
                id={f.id}
                value={to.branchId}
                onChange={(ev) => setTo({ ...to, branchId: ev.target.value })}
                placeholder="Choose a branch"
                options={live
                  .filter((b) => b.code !== transfer?.branch?.code)
                  .map((b) => ({ value: b.id, label: `${b.city}${b.manager ? ` (manager: ${b.manager})` : ""}` }))}
              />
            )}
          </Field>
          {live.find((b) => b.id === to.branchId)?.manager ? (
            <Field label="Current manager there">
              {(f) => (
                <Select
                  id={f.id}
                  value={to.replaceExisting}
                  onChange={(ev) => setTo({ ...to, replaceExisting: ev.target.value })}
                  placeholder="Choose"
                  options={[
                    { value: "DEACTIVATE", label: "Deactivate them" },
                    { value: "MOVE_TO_BRANCH", label: "Swap branches" },
                  ]}
                />
              )}
            </Field>
          ) : null}
        </div>
      </Dialog>
      <ConfirmDialog
        open={!!deact}
        onOpenChange={(o) => !o && setDeact(null)}
        title={`Deactivate ${deact?.name ?? ""}`}
        consequence={`${deact?.branch?.city ?? "Their branch"} will have no manager. You will act as manager until a new one is invited.`}
        confirmLabel="Deactivate"
        onConfirm={() =>
          run(
            () => withReauth(() => api(`/managers/${deact.userId}/deactivate`, { method: "POST" })),
            "Manager deactivated.",
          )
        }
      />
      {reauthDialog}
    </div>
  );
}
