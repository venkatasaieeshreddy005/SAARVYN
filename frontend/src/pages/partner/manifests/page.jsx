import { useState } from "react";
import { api } from "@/lib/api.js";
import { when } from "@/lib/format.js";
import { DataTable, col } from "@/components/ui/data-table.jsx";
import { Dialog, Drawer, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Chip,
  DefinitionList,
  Field,
  PageHeader,
  Ph,
  Select,
  StatusChip,
  cx,
} from "@/components/ui/primitives.jsx";
import { useApi } from "@/lib/auth.jsx";
import { parseCsv } from "@/lib/csv.js";
const COLS = [
  "trackingId",
  "orderId",
  "customerName",
  "customerEmail",
  "customerPhone",
  "line1",
  "line2",
  "locality",
  "city",
  "pin",
  "weightGrams",
  "lengthCm",
  "widthCm",
  "heightCm",
  "fragile",
  "declaredValueRupees",
  "codRupees",
  "promisedBy",
];
const SAMPLE = [
  "AMZ-NEW-0001",
  "404-0000001-0000001",
  "Asha Rao",
  "asha@example.test",
  "+919812345678",
  "Flat 12, Lake View",
  "Road 3",
  "Kondapur",
  "Hyderabad",
  "500084",
  "800",
  "25",
  "18",
  "8",
  "false",
  "1499",
  "0",
  "",
];
function toShipments(rows) {
  const [head, ...body] = rows;
  const idx = (k) => head.findIndex((h) => h.trim() === k);
  const g = (r, k) => (idx(k) >= 0 ? (r[idx(k)] ?? "").trim() : "");
  const num = (v) => (v === "" ? NaN : Number(v));
  return body.map((r) => ({
    trackingId: g(r, "trackingId"),
    orderId: g(r, "orderId"),
    customer: { name: g(r, "customerName"), email: g(r, "customerEmail"), phone: g(r, "customerPhone") },
    address: {
      line1: g(r, "line1"),
      ...(g(r, "line2") ? { line2: g(r, "line2") } : {}),
      locality: g(r, "locality"),
      city: g(r, "city"),
      pin: g(r, "pin"),
    },
    parcel: {
      weightGrams: num(g(r, "weightGrams")),
      lengthCm: num(g(r, "lengthCm")),
      widthCm: num(g(r, "widthCm")),
      heightCm: num(g(r, "heightCm")),
      fragile: g(r, "fragile").toLowerCase() === "true",
      declaredValuePaise: Math.round(num(g(r, "declaredValueRupees")) * 100),
      codAmountPaise: Math.round((num(g(r, "codRupees")) || 0) * 100),
    },
    promisedBy: g(r, "promisedBy") || new Date(Date.now() + 3 * 86400_000 + 330 * 60_000).toISOString().slice(0, 10),
  }));
}
/** Manifests (03 §7): list with reconciliation counts; CSV upload with template, row by row preview, submit. */
export default function PartnerManifests() {
  const toast = useToast();
  const [open, setOpen] = useState(null);
  const [up, setUp] = useState(false);
  const [branch, setBranch] = useState("HYD-001");
  const [ships, setShips] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(0);
  const detail = useApi(open ? `/manifests/${open}` : null);
  const template = () => {
    const csv = `${COLS.join(",")}\n${SAMPLE.map((v) => (v.includes(",") ? `"${v}"` : v)).join(",")}\n`;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "saarvyn-manifest-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Manifests"
        description="Every batch you sent, with what we received. Upload a CSV if you do not use the API."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" icon={<Ph.DownloadSimple size={16} />} onClick={template}>
              CSV template
            </Button>
            <Button
              icon={<Ph.UploadSimple size={16} />}
              onClick={() => {
                setUp(true);
                setShips(null);
                setPreview(null);
              }}
            >
              Upload CSV
            </Button>
          </div>
        }
      />
      <DataTable
        key={key}
        endpoint="/manifests"
        serverSearch={false}
        onRowClick={(m) => setOpen(m._id)}
        columns={[
          col("code", "Manifest", (m) => <span className="mono-data">{m.code}</span>),
          col("submittedAt", "Submitted", (m) => when(m.submittedAt)),
          col("source", "Source", (m) => <Chip>{m.source}</Chip>),
          col("expectedCount", "Expected"),
          col("receivedCount", "Received"),
          col("missingCount", "Missing", (m) => (
            <span className={m.missingCount ? "text-danger" : ""}>{m.missingCount}</span>
          )),
          col("unexpectedCount", "Unexpected"),
          col("rejectedCount", "Rejected rows"),
          col("status", "Status", (m) => <StatusChip status={m.status} />),
        ]}
        empty={{ title: "No manifests yet", text: "Send one by API or upload a CSV." }}
      />
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title="Manifest" width="max-w-2xl">
        {detail.data ? (
          <div className="flex flex-col gap-4">
            <DefinitionList
              items={[
                ["Code", detail.data.code],
                ["Expected", String(detail.data.expectedCount)],
                ["Received", String(detail.data.receivedCount)],
                ["Missing", String(detail.data.missingCount)],
                ["Unexpected", String(detail.data.unexpectedCount)],
              ]}
            />
            <ul className="flex flex-col divide-y divide-border">
              {(detail.data.parcels ?? []).map((p) => (
                <li key={p.code} className="flex items-center justify-between gap-2 py-1">
                  <span className="mono-data">{p.partnerTrackingId}</span>
                  <StatusChip status={p.status} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Drawer>
      <Dialog
        open={up}
        onOpenChange={setUp}
        title="Upload a manifest"
        wide
        footer={
          preview ? (
            <Button
              loading={busy}
              disabled={!preview.valid}
              disabledReason="No valid rows"
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await api("/manifests", {
                    body: { branchCode: branch, shipments: ships },
                  });
                  toast(`Manifest ${r.manifest ?? ""} submitted. ${r.accepted ?? preview.valid} accepted.`);
                  setUp(false);
                  setKey((k) => k + 1);
                } catch (e) {
                  toast(e.message, "danger");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Submit {preview.valid} valid rows
            </Button>
          ) : null
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="Branch">
            {(f) => (
              <Select
                id={f.id}
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                options={[
                  { value: "HYD-001", label: "Hyderabad" },
                  { value: "BLR-001", label: "Bengaluru" },
                ]}
              />
            )}
          </Field>
          <label className="flex flex-col gap-1 body-5">
            CSV file
            <input
              type="file"
              accept=".csv,text/csv"
              className="body-6"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const rows = parseCsv(await f.text());
                if (rows.length < 2) return toast("The file has no data rows.", "danger");
                const s = toShipments(rows);
                setShips(s);
                setBusy(true);
                try {
                  setPreview(
                    await api("/manifests/preview", { body: { branchCode: branch, shipments: s }, idempotent: false }),
                  );
                } catch (x) {
                  toast(x.message, "danger");
                } finally {
                  setBusy(false);
                }
              }}
            />
          </label>
          {preview ? (
            <Card title={`${preview.valid} valid, ${preview.invalid} with problems`}>
              <ul className="flex max-h-80 flex-col gap-1 overflow-auto">
                {preview.rows.map((r) => (
                  <li
                    key={r.row}
                    className={cx("flex items-center gap-2 body-6", r.ok ? "text-success" : "text-danger")}
                  >
                    {r.ok ? <Ph.CheckCircle size={16} /> : <Ph.XCircle size={16} />}
                    Row {r.row}: {r.ok ? `${r.trackingId}, class ${r.class}` : r.message}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
