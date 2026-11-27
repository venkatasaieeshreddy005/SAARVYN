import { ROLE_LABEL } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { when } from "@/lib/format.js";
import { Dialog, useReauth, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
} from "@/components/ui/primitives.jsx";

const CREATABLE = [
  { value: "OPS_ADMIN", label: "Ops Admin" },
  { value: "BRANCH_MANAGER", label: "Branch manager" },
  { value: "WAREHOUSE_OPERATOR", label: "Warehouse operator" },
  { value: "DELIVERY_AGENT", label: "Delivery agent" },
  { value: "SUPPORT_EXECUTIVE", label: "Support executive" },
  { value: "PARTNER_USER", label: "Partner user" },
];
const NEEDS_BRANCH = ["BRANCH_MANAGER", "WAREHOUSE_OPERATOR", "DELIVERY_AGENT"];

function AddPerson({ open, onClose, branches, partners, onDone, withReauth }) {
  const toast = useToast();
  const [f, setF] = useState({
    role: "DELIVERY_AGENT",
    name: "",
    email: "",
    phone: "",
    branchId: "",
    partnerId: "",
    vehicle: "BIKE",
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const ok =
    f.name.trim().length >= 2 &&
    /\S+@\S+\.\S+/.test(f.email) &&
    (f.role === "PARTNER_USER" || /^\+?\d[\d ]{8,}$/.test(f.phone)) &&
    (!NEEDS_BRANCH.includes(f.role) || f.branchId) &&
    (f.role !== "PARTNER_USER" || f.partnerId);
  const submit = async () => {
    setBusy(true);
    const phone = f.phone.replace(/\s/g, "");
    const base = { name: f.name.trim(), email: f.email.trim(), phone };
    try {
      if (f.role === "OPS_ADMIN") await withReauth(() => api("/ops-admins", { body: base }));
      else if (f.role === "BRANCH_MANAGER")
        await api("/managers/invite", { body: { ...base, branchId: f.branchId, replaceExisting: "MOVE_TO_BRANCH" } });
      else if (f.role === "PARTNER_USER")
        await api(`/partners/${f.partnerId}/users/invite`, {
          body: { name: base.name, email: base.email, ...(phone ? { phone } : {}) },
        });
      else
        await api("/employees", {
          body: {
            ...base,
            role: f.role,
            ...(f.branchId ? { branchId: f.branchId } : {}),
            ...(f.role === "DELIVERY_AGENT"
              ? {
                  vehicle:
                    f.vehicle === "VAN"
                      ? { type: "VAN", regNo: "TS00 NEW 0000", capacityUnits: 200, allowsLarge: true, maxStops: 45 }
                      : { type: "BIKE", regNo: "TS00 NEW 0000", capacityUnits: 40, allowsLarge: false, maxStops: 32 },
                }
              : {}),
          },
        });
      toast(
        `${ROLE_LABEL[f.role]} added. An invitation email was sent (open Mailpit to see it). You can also set a temporary password below.`,
      );
      onDone();
      onClose();
      setF((x) => ({ ...x, name: "", email: "", phone: "" }));
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Add a person"
      description="Any role except Super Admin. They get an invitation email to set their own password."
      footer={
        <Button loading={busy} disabled={!ok} disabledReason="Fill in every field" onClick={submit}>
          Add person
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Role">
          {(x) => <Select id={x.id} value={f.role} onChange={set("role")} options={CREATABLE} />}
        </Field>
        <Field label="Full name" required>
          {(x) => <Input id={x.id} value={f.name} onChange={set("name")} />}
        </Field>
        <Field label="Work email" required>
          {(x) => <Input id={x.id} type="email" value={f.email} onChange={set("email")} />}
        </Field>
        <Field
          label={f.role === "PARTNER_USER" ? "Mobile number (optional)" : "Mobile number"}
          required={f.role !== "PARTNER_USER"}
        >
          {(x) => (
            <Input id={x.id} inputMode="tel" placeholder="+91 98xxxxxx01" value={f.phone} onChange={set("phone")} />
          )}
        </Field>
        {NEEDS_BRANCH.includes(f.role) || f.role === "SUPPORT_EXECUTIVE" ? (
          <Field
            label={f.role === "SUPPORT_EXECUTIVE" ? "Branch (optional)" : "Branch"}
            required={NEEDS_BRANCH.includes(f.role)}
          >
            {(x) => (
              <Select
                id={x.id}
                placeholder="Choose branch"
                value={f.branchId}
                onChange={set("branchId")}
                options={branches.map((b) => ({ value: b.id, label: `${b.city} (${b.code})` }))}
              />
            )}
          </Field>
        ) : null}
        {f.role === "DELIVERY_AGENT" ? (
          <Field label="Vehicle">
            {(x) => (
              <Select
                id={x.id}
                value={f.vehicle}
                onChange={set("vehicle")}
                options={[
                  { value: "BIKE", label: "Bike (40 units, 32 stops)" },
                  { value: "VAN", label: "Van (200 units, 45 stops)" },
                ]}
              />
            )}
          </Field>
        ) : null}
        {f.role === "PARTNER_USER" ? (
          <Field label="Partner" required>
            {(x) => (
              <Select
                id={x.id}
                placeholder="Choose partner"
                value={f.partnerId}
                onChange={set("partnerId")}
                options={partners.map((p) => ({ value: p.id ?? p._id, label: p.name }))}
              />
            )}
          </Field>
        ) : null}
        {f.role === "BRANCH_MANAGER" ? (
          <p className="caption-5 text-muted">
            If the branch already has a manager, they move to no branch until you place them.
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/**
 * People and passwords (Super Admin). Every staff and partner account in one list. Set a temporary password for anyone
 * except the Super Admin: it is shown once, signs them out everywhere, and they must choose a new one when they sign in.
 */
export default function PeoplePage() {
  const toast = useToast();
  const { withReauth, reauthDialog } = useReauth();
  const [role, setRole] = useState("");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState(null);
  const [busy, setBusy] = useState(null);
  const params = new URLSearchParams();
  if (role) params.set("role", role);
  if (search.trim()) params.set("q", search.trim());
  const q = useApi(`/users${params.size ? `?${params}` : ""}`);
  const branches = useApi("/branches");
  const partners = useApi("/partners");
  const setTemp = async (u) => {
    setBusy(u.id);
    try {
      const r = await withReauth(() => api(`/users/${u.id}/temporary-password`, { method: "POST" }));
      setShown(r);
      await q.refetch();
    } catch (e) {
      toast(e.message, "danger");
    } finally {
      setBusy(null);
    }
  };
  const items = q.data?.items ?? [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="People and passwords"
        description="Everyone who works on SAARVYN. Add any role except Super Admin, and set a temporary password when someone is locked out."
        actions={
          <Button icon={<Ph.UserPlus size={16} />} onClick={() => setAdding(true)}>
            Add person
          </Button>
        }
      />
      <Card
        title={`${items.length} account${items.length === 1 ? "" : "s"}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="Search people"
              placeholder="Search name, username, email"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              aria-label="Role"
              placeholder="Every role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              options={[{ value: "SUPER_ADMIN", label: "Super Admin" }, ...CREATABLE]}
            />
          </div>
        }
      >
        {q.isLoading ? (
          <PageSkeleton rows={5} />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !items.length ? (
          <EmptyState icon={<Ph.Users size={32} />} title="Nobody matches" text="Try another search or role." />
        ) : (
          <div className="overflow-auto">
            <table className="w-full min-w-[52rem] text-left">
              <thead className="caption-3 text-muted">
                <tr>
                  <th className="px-2 py-2">Name</th>
                  <th className="px-2 py-2">Role</th>
                  <th className="px-2 py-2">Where</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Last sign in</th>
                  <th className="px-2 py-2 text-right">Password</th>
                </tr>
              </thead>
              <tbody>
                {items.map((u) => (
                  <tr key={u.id} className="border-t border-border body-6">
                    <td className="px-2 py-2">
                      <span className="title-4">{u.name}</span>
                      <span className="caption-5 block font-mono text-muted">{u.username ?? u.email}</span>
                    </td>
                    <td className="px-2 py-2">
                      <Chip tone={u.role === "SUPER_ADMIN" ? "ai" : u.role === "OPS_ADMIN" ? "info" : "muted"}>
                        {u.roleLabel}
                      </Chip>
                    </td>
                    <td className="px-2 py-2">{u.branch ?? u.partner ?? "Company"}</td>
                    <td className="px-2 py-2">
                      <Chip tone={u.status === "ACTIVE" ? "success" : u.status === "LOCKED" ? "danger" : "muted"}>
                        {u.status === "ACTIVE"
                          ? "Active"
                          : u.status === "LOCKED"
                            ? "Locked"
                            : u.status === "INVITED"
                              ? "Invited"
                              : "Inactive"}
                      </Chip>
                      {u.mustChangePassword ? (
                        <span className="caption-5 block text-warning">Must change password</span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2 caption-5">{u.lastLoginAt ? when(u.lastLoginAt) : "Never"}</td>
                    <td className="px-2 py-2 text-right">
                      {u.canSetTemporaryPassword ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Ph.Key size={14} />}
                          loading={busy === u.id}
                          onClick={() => setTemp(u)}
                        >
                          Temporary password
                        </Button>
                      ) : (
                        <span className="caption-5 text-muted">Changes own password</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <AddPerson
        open={adding}
        onClose={() => setAdding(false)}
        branches={(branches.data?.items ?? []).filter((b) => b.status === "ACTIVE")}
        partners={partners.data?.items ?? []}
        onDone={() => q.refetch()}
        withReauth={withReauth}
      />
      <Dialog
        open={!!shown}
        onOpenChange={(o) => !o && setShown(null)}
        title={shown ? `Temporary password for ${shown.name}` : ""}
        description={shown?.note}
        footer={
          <Button
            icon={<Ph.Copy size={16} />}
            onClick={() => {
              void navigator.clipboard?.writeText(shown.temporaryPassword);
              toast("Copied.");
            }}
          >
            Copy
          </Button>
        }
      >
        <p className="rounded-xl bg-surface-hover p-4 text-center heading-5 font-mono tracking-wide">
          {shown?.temporaryPassword}
        </p>
      </Dialog>
      {reauthDialog}
    </div>
  );
}
