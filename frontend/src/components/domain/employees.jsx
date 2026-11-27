import { ROLE_LABEL, VEHICLE_TYPES, createEmployeeBody } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { day, money, words } from "@/lib/format.js";
import { DataTable, col } from "../ui/data-table.jsx";
import { ConfirmDialog, Dialog, Drawer, Tabs, useReauth, useToast } from "../ui/overlays.jsx";
import {
  Button,
  Checkbox,
  DefinitionList,
  ErrorState,
  Field,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
  StatusChip,
} from "../ui/primitives.jsx";
/** Employees (03 §2 all employees, §3 team): filters, create, edit, deactivate with impact, reset password. */
export function EmployeesView({ scope }) {
  const { can, me } = useAuth();
  const branches = useApi(scope === "admin" ? "/branches" : null);
  const [open, setOpen] = useState(null);
  const [create, setCreate] = useState(false);
  const roleOpts =
    scope === "admin"
      ? ["DELIVERY_AGENT", "WAREHOUSE_OPERATOR", "SUPPORT_EXECUTIVE", "BRANCH_MANAGER", "OPS_ADMIN"]
      : ["DELIVERY_AGENT", "WAREHOUSE_OPERATOR"];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={scope === "admin" ? "Employees" : "Team"}
        description={
          scope === "admin"
            ? "Everyone who works in SAARVYN operations."
            : `People in ${me?.viewAs?.city ?? me?.user.branchCity ?? "your branch"}.`
        }
        actions={
          can("employee.create") || can("employee.createSupport") ? (
            <Button icon={<Ph.UserPlus size={16} />} onClick={() => setCreate(true)}>
              Add employee
            </Button>
          ) : null
        }
      />
      <DataTable
        endpoint="/employees"
        searchPlaceholder="Name, code or username"
        filters={[
          { key: "role", label: "Role", options: roleOpts.map((r) => ({ value: r, label: ROLE_LABEL[r] })) },
          {
            key: "status",
            label: "Status",
            options: ["ACTIVE", "INVITED", "DEACTIVATED"].map((s) => ({ value: s, label: words(s) })),
          },
          ...(scope === "admin"
            ? [
                {
                  key: "branchId",
                  label: "Branch",
                  options: (branches.data?.items ?? [])
                    .filter((b) => b.status !== "PLANNED")
                    .map((b) => ({ value: b.id, label: b.city })),
                },
              ]
            : []),
        ]}
        onRowClick={(e) => setOpen(e.code)}
        exportName="employees"
        columns={[
          col("code", "Code", (e) => <span className="mono-data">{e.code}</span>),
          col("name", "Name", undefined, { sort: true }),
          col("role", "Role", (e) => ROLE_LABEL[e.role] ?? e.role),
          col("status", "Status", (e) => <StatusChip status={e.status} />),
          col("today", "Today", (e) => (e.today ? <StatusChip status={e.today} /> : "—")),
          col("vehicle", "Vehicle", (e) => (e.vehicle ? `${words(e.vehicle.type)} ${e.vehicle.regNo}` : "—")),
          col("phone", "Phone", (e) => <span className="mono-data">{e.phone ?? "—"}</span>),
          col("consent", "Location consent", (e) =>
            e.role === "DELIVERY_AGENT" ? e.consent ? "Given" : <span className="text-warning">Not given</span> : "—",
          ),
        ]}
        empty={{ title: "No employees yet", text: "Add your first agent or operator to start rostering." }}
      />
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title="Employee" width="max-w-2xl">
        {open ? <EmployeeDetail code={open} onClose={() => setOpen(null)} /> : null}
      </Drawer>
      <CreateEmployee
        open={create}
        onOpenChange={setCreate}
        roles={roleOpts.filter(
          (r) =>
            r !== "BRANCH_MANAGER" &&
            (r !== "OPS_ADMIN" || me?.role === "SUPER_ADMIN") &&
            (r !== "SUPPORT_EXECUTIVE" || can("employee.createSupport") || me?.role === "SUPER_ADMIN"),
        )}
        branches={(branches.data?.items ?? []).filter((b) => b.status === "ACTIVE")}
        scope={scope}
      />
    </div>
  );
}
export function EmployeeDetail({ code, onClose }) {
  const q = useApi(`/employees/${code}`);
  const { can } = useAuth();
  const toast = useToast();
  const { withReauth, reauthDialog } = useReauth();
  const [deact, setDeact] = useState(false);
  const impact = useApi(deact ? `/employees/${code}/deactivation-impact` : null);
  const [phone, setPhone] = useState(null);
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const e = q.data;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="title-3">{e.name}</span>
        <StatusChip status={e.status} />
        <span className="caption-4 text-muted">{ROLE_LABEL[e.role]}</span>
      </div>
      <Tabs
        tabs={[
          {
            value: "profile",
            label: "Profile",
            content: (
              <div className="flex flex-col gap-4">
                <DefinitionList
                  items={[
                    [
                      "Code",
                      <span key="c" className="mono-data">
                        {e.code}
                      </span>,
                    ],
                    ["Username", e.user?.username ?? "—"],
                    ["Phone", e.phone ?? "—"],
                    ["Email", e.email ?? "—"],
                    ["Joined", day(e.joinedOn)],
                    ["Salary", money(e.salaryMonthlyPaise)],
                    [
                      "Vehicle",
                      e.vehicle
                        ? `${words(e.vehicle.type)} ${e.vehicle.regNo}, ${e.vehicle.capacityUnits} units, ${e.vehicle.maxStops} stops${e.vehicle.allowsLarge ? ", large allowed" : ""}`
                        : "—",
                    ],
                    [
                      "Location consent",
                      e.locationConsent?.granted ? `Given (${e.locationConsent.version})` : "Not given",
                    ],
                    ["Last sign in", e.user?.lastLoginAt ? day(e.user.lastLoginAt.slice(0, 10)) : "Never"],
                  ]}
                />
                {can("employee.edit") && e.status !== "DEACTIVATED" ? (
                  <form
                    className="flex items-end gap-2"
                    onSubmit={async (ev) => {
                      ev.preventDefault();
                      await api(`/employees/${e._id}`, { method: "PATCH", body: { phone } }).then(
                        () => (toast("Phone updated."), q.refetch()),
                        (err) => toast(err.message, "danger"),
                      );
                    }}
                  >
                    <Field label="New phone">
                      {(f) => (
                        <Input
                          id={f.id}
                          value={phone ?? ""}
                          onChange={(ev) => setPhone(ev.target.value)}
                          placeholder="+919876543210"
                        />
                      )}
                    </Field>
                    <Button type="submit" variant="secondary" disabled={!phone} disabledReason="Enter a phone number">
                      Save
                    </Button>
                  </form>
                ) : null}
              </div>
            ),
          },
          {
            value: "attendance",
            label: "Attendance",
            content: (
              <ul className="flex flex-col gap-1">
                {e.attendance.slice(0, 30).map((a) => (
                  <li key={a._id} className="flex items-center justify-between gap-2 body-6">
                    <span>{day(a.date)}</span>
                    <span className="flex items-center gap-2">
                      {a.checkInAt ? (
                        <span className="mono-data">
                          {new Date(a.checkInAt).toLocaleTimeString("en-IN", {
                            timeZone: "Asia/Kolkata",
                            hour: "2-digit",
                            minute: "2-digit",
                            hour12: false,
                          })}
                        </span>
                      ) : null}
                      <StatusChip status={a.status ?? (a.checkInAt ? "PRESENT" : "ABSENT")} />
                    </span>
                  </li>
                ))}
                {!e.attendance.length ? <li className="body-6 text-muted">No attendance yet.</li> : null}
              </ul>
            ),
          },
          {
            value: "shifts",
            label: "Shifts",
            content: (
              <ul className="flex flex-col gap-1">
                {e.shifts.slice(0, 30).map((s) => (
                  <li key={s._id} className="flex items-center justify-between gap-2 body-6">
                    <span>{day(s.date)}</span>
                    <span className="mono-data">
                      {s.start} to {s.end}
                    </span>
                    <span>{words(s.template)}</span>
                  </li>
                ))}
                {!e.shifts.length ? <li className="body-6 text-muted">No shifts rostered.</li> : null}
              </ul>
            ),
          },
        ]}
      />
      {e.status !== "DEACTIVATED" ? (
        <div className="flex flex-wrap gap-2 border-t border-border pt-4">
          {can("employee.resetPassword") ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                withReauth(() => api(`/employees/${e._id}/reset-password`, { method: "POST" })).then(
                  () => toast(`A reset link was emailed to ${e.name}.`),
                  (err) => toast(err.message, "danger"),
                )
              }
            >
              Reset password
            </Button>
          ) : null}
          {can("employee.edit") ? (
            <Button variant="danger" size="sm" onClick={() => setDeact(true)}>
              Deactivate
            </Button>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={deact}
        onOpenChange={setDeact}
        title={`Deactivate ${e.name}`}
        consequence={
          impact.data
            ? impact.data.assignedParcels
              ? `${impact.data.assignedParcels} assigned parcels go back to the dispatch board for reassignment. Their sign in stops working at once.`
              : "No parcels are assigned. Their sign in stops working at once."
            : "Checking assigned parcels."
        }
        confirmLabel="Deactivate"
        onConfirm={async () => {
          await withReauth(() => api(`/employees/${e._id}/deactivate`, { method: "POST" })).then(
            () => (toast(`${e.name} deactivated.`), onClose()),
            (err) => toast(err.message, "danger"),
          );
        }}
      />
      {reauthDialog}
    </div>
  );
}
function CreateEmployee({ open, onOpenChange, roles, branches, scope }) {
  const toast = useToast();
  const blank = {
    name: "",
    email: "",
    phone: "+91",
    role: roles[0] ?? "DELIVERY_AGENT",
    branchId: "",
    vtype: "BIKE",
    regNo: "",
    capacityUnits: "40",
    maxStops: "32",
    allowsLarge: false,
  };
  const [v, setV] = useState(blank);
  const [e, setE] = useState({});
  const [busy, setBusy] = useState(false);
  const agent = v.role === "DELIVERY_AGENT";
  const needsBranch = scope === "admin" && ["DELIVERY_AGENT", "WAREHOUSE_OPERATOR"].includes(v.role);
  const submit = async () => {
    const body = {
      name: v.name,
      email: v.email,
      phone: v.phone,
      role: v.role,
      ...(needsBranch && v.branchId ? { branchId: v.branchId } : {}),
      ...(agent
        ? {
            vehicle: {
              type: v.vtype,
              regNo: v.regNo,
              capacityUnits: Number(v.capacityUnits),
              allowsLarge: v.allowsLarge,
              maxStops: Number(v.maxStops),
            },
          }
        : {}),
    };
    const p = createEmployeeBody.safeParse(body);
    if (!p.success)
      return setE(Object.fromEntries(p.error.issues.map((i) => [String(i.path[i.path.length - 1]), i.message])));
    if (needsBranch && !v.branchId) return setE({ branchId: "Choose a branch" });
    setE({});
    setBusy(true);
    try {
      const r = await api(v.role === "OPS_ADMIN" ? "/ops-admins" : "/employees", {
        body: v.role === "OPS_ADMIN" ? { name: v.name, email: v.email, phone: v.phone } : p.data,
      });
      toast(`Invite sent to ${v.email}${r.code ? `. Code ${r.code}` : ""}.`);
      setV(blank);
      onOpenChange(false);
    } catch (err) {
      toast(err.message, "danger");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add employee"
      description="They get an email invite to set a password."
      wide
      footer={
        <Button loading={busy} onClick={submit}>
          Send invite
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Field label="Role">
          {(f) => (
            <Select
              id={f.id}
              value={v.role}
              onChange={(ev) => setV({ ...v, role: ev.target.value })}
              options={roles.map((r) => ({ value: r, label: ROLE_LABEL[r] }))}
            />
          )}
        </Field>
        {needsBranch ? (
          <Field label="Branch" error={e.branchId}>
            {(f) => (
              <Select
                id={f.id}
                value={v.branchId}
                onChange={(ev) => setV({ ...v, branchId: ev.target.value })}
                placeholder="Choose a branch"
                options={branches.map((b) => ({ value: b.id, label: b.city }))}
              />
            )}
          </Field>
        ) : (
          <span />
        )}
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
        {agent ? (
          <>
            <Field label="Vehicle">
              {(f) => (
                <Select
                  id={f.id}
                  value={v.vtype}
                  onChange={(ev) => setV({ ...v, vtype: ev.target.value })}
                  options={VEHICLE_TYPES.map((t) => ({ value: t, label: words(t) }))}
                />
              )}
            </Field>
            <Field label="Registration number" error={e.regNo}>
              {(f) => (
                <Input
                  id={f.id}
                  value={v.regNo}
                  onChange={(ev) => setV({ ...v, regNo: ev.target.value.toUpperCase() })}
                  placeholder="TS09 EK 4521"
                />
              )}
            </Field>
            <Field label="Capacity units" error={e.capacityUnits}>
              {(f) => (
                <Input
                  id={f.id}
                  inputMode="numeric"
                  value={v.capacityUnits}
                  onChange={(ev) => setV({ ...v, capacityUnits: ev.target.value.replace(/\D/g, "") })}
                />
              )}
            </Field>
            <Field label="Max stops" error={e.maxStops}>
              {(f) => (
                <Input
                  id={f.id}
                  inputMode="numeric"
                  value={v.maxStops}
                  onChange={(ev) => setV({ ...v, maxStops: ev.target.value.replace(/\D/g, "") })}
                />
              )}
            </Field>
            <Checkbox
              label="Can carry large parcels"
              checked={v.allowsLarge}
              onChange={(ev) => setV({ ...v, allowsLarge: ev.target.checked })}
            />
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
