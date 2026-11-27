import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { when } from "@/lib/format.js";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { useToast } from "@/components/ui/overlays.jsx";
import { ScanBox, feedback } from "@/components/ui/scan-box.jsx";
import { Card, Id, PageHeader, Select, StatusChip, WindowBadge } from "@/components/ui/primitives.jsx";
/** Inventory (03 §4): search, filter by status and zone, move a parcel to a zone by scanning the zone code then the parcel. */
export default function InventoryPage() {
  const meta = useApi("/warehouse/inventory?pageSize=25");
  const toast = useToast();
  const [zone, setZone] = useState(null);
  const [recent, setRecent] = useState([]);
  const [key, setKey] = useState(0);
  const onScan = async (s) => {
    if (/^Z-[A-Z]{3}-[A-Z0-9]{2,4}$/.test(s.code)) {
      setZone(s.code);
      feedback(true);
      setRecent((r) => [{ code: s.code, ok: true, text: "Zone selected. Now scan parcels." }, ...r].slice(0, 10));
      return;
    }
    if (!zone) {
      feedback(false);
      setRecent((r) => [{ code: s.code, ok: false, text: "Scan or choose a zone first" }, ...r].slice(0, 10));
      return;
    }
    try {
      const r = await api("/scan/resolve", {
        body: { code: s.code, manual: s.manual, context: "ZONE" },
      });
      const p = r.matches[0];
      if (!p) throw new Error("No parcel matches that code.");
      await api(`/parcels/${p._id}/zone`, { body: { zone, manual: s.manual } });
      feedback(true);
      setRecent((x) => [{ code: p.code, ok: true, text: `Moved to ${zone}` }, ...x].slice(0, 10));
      setKey((k) => k + 1);
    } catch (e) {
      feedback(false);
      setRecent((x) => [{ code: s.code, ok: false, text: e.message }, ...x].slice(0, 10));
      toast(e.message, "danger");
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Inventory"
        description="Everything in the building. To move parcels, scan a zone code, then each parcel."
      />
      <Card title="Move to zone">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 body-5">
            Zone
            <Select
              value={zone ?? ""}
              onChange={(e) => setZone(e.target.value || null)}
              placeholder="Scan a zone label or choose"
              options={(meta.data?.zones ?? []).map((z) => ({ value: z.code, label: `${z.code} ${z.name}` }))}
            />
          </label>
          <ScanBox
            onScan={onScan}
            recent={recent}
            label={zone ? `Scan parcels for ${zone}` : "Scan a zone code"}
            autoFocus={false}
          />
        </div>
      </Card>
      <DataTable
        key={key}
        endpoint="/warehouse/inventory"
        searchPlaceholder="Parcel ID or tracking ID"
        filters={[
          {
            key: "status",
            label: "Status",
            options: [
              "RECEIVED",
              "AWAITING_SLOT",
              "SCHEDULED",
              "ASSIGNED",
              "HELD",
              "ATTEMPT_FAILED",
              "RTO_INITIATED",
            ].map((s) => ({ value: s, label: s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ") })),
          },
          {
            key: "zone",
            label: "Zone",
            options: (meta.data?.zones ?? []).map((z) => ({ value: z.code, label: z.code })),
          },
        ]}
        columns={[
          col("code", "Parcel", (i) => <Id value={i.code} />),
          col("status", "Status", (i) => <StatusChip status={i.status} />),
          col("zone", "Zone", (i) => <span className="mono-data">{i.zone ?? "—"}</span>),
          col("pin", "PIN", (i) => <span className="mono-data">{i.pin}</span>),
          col("class", "Class"),
          col("window", "Window", (i) => <WindowBadge window={i.window} showLabel={false} />),
          col("receivedAt", "Received", (i) => when(i.receivedAt)),
        ]}
        empty={{ title: "Nothing in inventory", text: "Received parcels appear here until they go out." }}
      />
    </div>
  );
}
