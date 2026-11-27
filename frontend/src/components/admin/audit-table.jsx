import { useState } from "react";
import { when, words } from "@/lib/format.js";
import { DataTable, col } from "../ui/data-table.jsx";
import { Drawer } from "../ui/overlays.jsx";
import { Chip, DefinitionList, Field, Input } from "../ui/primitives.jsx";
function Diff({ before, after }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  if (!keys.length) return <p className="body-6 text-muted">No field changes recorded.</p>;
  const fmt = (v) => (v === undefined ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));
  return (
    <table className="w-full">
      <thead>
        <tr>
          <th className="py-1 text-left caption-3 text-muted">Field</th>
          <th className="py-1 text-left caption-3 text-muted">Before</th>
          <th className="py-1 text-left caption-3 text-muted">After</th>
        </tr>
      </thead>
      <tbody>
        {keys.map((k) => (
          <tr key={k} className="border-t border-border align-top">
            <td className="py-1 pr-2 body-5">{k}</td>
            <td className="py-1 pr-2 font-mono caption-4 text-danger">{fmt(before?.[k])}</td>
            <td className="py-1 font-mono caption-4 text-success">{fmt(after?.[k])}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
/** Audit centre table (03 §2): search by actor, object, action, date, branch. Read only. Row shows before and after. */
export function AuditTable({ branchId }) {
  const [open, setOpen] = useState(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [action, setAction] = useState("");
  const qs = new URLSearchParams();
  if (branchId) qs.set("branchId", branchId);
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  if (action) qs.set("action", action);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-3">
        <Field label="Action">
          {(f) => (
            <Input
              id={f.id}
              value={action}
              onChange={(e) => setAction(e.target.value)}
              placeholder="parcel.hold"
              className="font-mono"
            />
          )}
        </Field>
        <Field label="From">
          {(f) => <Input id={f.id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
        </Field>
        <Field label="To">
          {(f) => <Input id={f.id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}
        </Field>
      </div>
      <DataTable
        endpoint={`/audit${qs.toString() ? `?${qs}` : ""}`}
        searchPlaceholder="Actor name or object code"
        onRowClick={setOpen}
        exportName="audit"
        columns={[
          col("at", "When", (a) => <span className="mono-data">{when(a.at)}</span>),
          col("actor", "Actor", (a) => (
            <span className="flex items-center gap-1">
              {a.actor.name ?? "System"} <span className="caption-5 text-muted">{words(a.actor.role)}</span>
              {a.actor.viaViewAs ? <Chip tone="warning">View as</Chip> : null}
            </span>
          )),
          col("action", "Action", (a) => <span className="font-mono caption-4">{a.action}</span>),
          col("object", "Object", (a) => (
            <span className="mono-data">{a.object.code ?? `${a.object.kind} ${a.object.id ?? ""}`}</span>
          )),
          col("reason", "Reason", (a) => <span className="caption-5">{a.reason ?? "—"}</span>),
          col("flags", "Flags", (a) =>
            a.flags?.length
              ? a.flags.map((f) => (
                  <Chip key={f} tone="warning">
                    {words(f)}
                  </Chip>
                ))
              : "—",
          ),
        ]}
        empty={{ title: "No audit entries", text: "Every human action that changes data is recorded here." }}
      />
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title="Audit entry">
        {open ? (
          <div className="flex flex-col gap-4">
            <DefinitionList
              items={[
                ["When", when(open.at)],
                ["Actor", `${open.actor.name ?? "System"} (${words(open.actor.role)})`],
                ["Action", open.action],
                ["Object", `${open.object.kind} ${open.object.code ?? open.object.id ?? ""}`],
                ["Reason", open.reason ?? "—"],
                ["Category", words(open.category)],
              ]}
            />
            <Diff before={open.before} after={open.after} />
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
