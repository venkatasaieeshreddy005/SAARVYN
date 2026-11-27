import { useState } from "react";
import { openFile } from "@/lib/api.js";
import { useToast } from "@/components/ui/overlays.jsx";
import { Button, Card, Field, PageHeader, Ph, Textarea } from "@/components/ui/primitives.jsx";
/** Labels (03 §4): reprint parcel labels (100 x 150 mm, Code 128 and QR) and print rack zone codes. */
export default function LabelsPage() {
  const [codes, setCodes] = useState("");
  const toast = useToast();
  const list = [
    ...new Set(
      codes
        .split(/[\s,;]+/)
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Labels" description="Reprint parcel labels or print the zone codes for the racks." />
      <Card title="Reprint parcel labels">
        <Field label="Parcel IDs" description="Scan or paste one or more, separated by spaces or new lines.">
          {(f) => (
            <Textarea
              id={f.id}
              aria-describedby={f.describedBy}
              rows={4}
              className="font-mono"
              value={codes}
              onChange={(e) => setCodes(e.target.value)}
            />
          )}
        </Field>
        <Button
          className="mt-3"
          size="lg"
          icon={<Ph.Printer size={20} />}
          disabled={!list.length || list.length > 100}
          disabledReason={list.length > 100 ? "Up to 100 at a time" : "Enter at least one parcel ID"}
          onClick={() =>
            openFile(`/labels.pdf?codes=${encodeURIComponent(list.join(","))}`).catch((e) => toast(e.message, "danger"))
          }
        >
          Print {list.length || ""} labels
        </Button>
      </Card>
      <Card title="Zone codes">
        <p className="body-6">One label per rack zone, to stick on the rack and scan when moving parcels.</p>
        <Button
          className="mt-3"
          size="lg"
          variant="secondary"
          icon={<Ph.Printer size={20} />}
          onClick={() => openFile("/zones/labels.pdf").catch((e) => toast(e.message, "danger"))}
        >
          Print zone labels
        </Button>
      </Card>
    </div>
  );
}
