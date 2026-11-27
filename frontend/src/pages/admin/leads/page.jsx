import { MONTHLY_PARCEL_BAND_LABEL } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { when, words } from "@/lib/format.js";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { Drawer, useToast } from "@/components/ui/overlays.jsx";
import { Button, DefinitionList, PageHeader, StatusChip } from "@/components/ui/primitives.jsx";
export default function LeadsPage() {
  const [open, setOpen] = useState(null);
  const [key, setKey] = useState(0);
  const toast = useToast();
  const setStatus = (l, status) =>
    api(`/leads/${l._id}`, { method: "PATCH", body: { status } }).then(
      () => (toast(`Marked ${words(status).toLowerCase()}.`), setOpen({ ...l, status }), setKey((k) => k + 1)),
      (e) => toast(e.message, "danger"),
    );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Partner leads" description="Book a partner demo and contact form submissions." />
      <DataTable
        key={key}
        endpoint="/leads"
        searchPlaceholder="Name, company or email"
        filters={[
          {
            key: "status",
            label: "Status",
            options: ["NEW", "CONTACTED", "CLOSED"].map((s) => ({ value: s, label: words(s) })),
          },
        ]}
        onRowClick={setOpen}
        exportName="leads"
        columns={[
          col("createdAt", "Received", (l) => when(l.createdAt)),
          col("company", "Company"),
          col("name", "Name"),
          col("kind", "Source", (l) => words(l.kind)),
          col("monthlyParcels", "Monthly parcels", (l) =>
            l.monthlyParcels ? MONTHLY_PARCEL_BAND_LABEL[l.monthlyParcels] : "—",
          ),
          col("status", "Status", (l) => <StatusChip status={l.status} />),
        ]}
        empty={{ title: "No leads yet", text: "Submissions from the landing page and contact form appear here." }}
      />
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open?.company ?? "Lead"}>
        {open ? (
          <div className="flex flex-col gap-4">
            <DefinitionList
              items={[
                ["Name", open.name],
                ["Email", open.email],
                ["Company", open.company],
                ["Monthly parcels", open.monthlyParcels ? MONTHLY_PARCEL_BAND_LABEL[open.monthlyParcels] : "—"],
                ["Cities", open.cities.join(", ") || "—"],
                ["Received", when(open.createdAt)],
                ["Status", words(open.status)],
              ]}
            />
            <p className="whitespace-pre-wrap body-6">{open.message || "No message."}</p>
            <div className="flex gap-2">
              {open.status !== "CONTACTED" ? (
                <Button size="sm" variant="secondary" onClick={() => setStatus(open, "CONTACTED")}>
                  Mark contacted
                </Button>
              ) : null}
              {open.status !== "CLOSED" ? (
                <Button size="sm" variant="ghost" onClick={() => setStatus(open, "CLOSED")}>
                  Close
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
