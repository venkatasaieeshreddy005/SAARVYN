import { RETURN_CONDITIONS } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { words } from "@/lib/format.js";
import { ScanBox, feedback } from "@/components/ui/scan-box.jsx";
import { Card, Field, PageHeader, Textarea, cx } from "@/components/ui/primitives.jsx";
/** Returns and failed attempts in (03 §4): scan parcels brought back by agents and return pickups, with a condition check. */
export default function ReturnsIn() {
  const [cond, setCond] = useState("GOOD");
  const [note, setNote] = useState("");
  const [recent, setRecent] = useState([]);
  const onScan = async (s) => {
    if (cond !== "GOOD" && !note.trim()) {
      feedback(false);
      setRecent((r) =>
        [{ code: s.code, ok: false, text: "Add a note for a damaged or mismatched item first" }, ...r].slice(0, 12),
      );
      return;
    }
    try {
      const r = await api("/warehouse/returns-in/scan", {
        body: { code: s.code, manual: s.manual, condition: cond, ...(note ? { note } : {}) },
      });
      feedback(true);
      setRecent((x) =>
        [
          {
            code: r.code,
            ok: true,
            text: `${r.kind === "RETURN" ? "Return" : "Parcel"} now ${words(r.status).toLowerCase()}`,
          },
          ...x,
        ].slice(0, 12),
      );
      setCond("GOOD");
      setNote("");
    } catch (e) {
      feedback(false);
      setRecent((x) => [{ code: s.code, ok: false, text: e.message }, ...x].slice(0, 12));
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Returns and failed attempts in"
        description="Scan everything agents bring back: failed deliveries and return pickups. Set the condition before scanning."
      />
      <Card>
        <fieldset>
          <legend className="body-5">Condition of the next item</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {RETURN_CONDITIONS.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={cond === c}
                onClick={() => setCond(c)}
                className={cx(
                  "press min-h-tap rounded-xl border px-6 button-md",
                  cond === c ? "border-accent bg-surface-hover" : "border-border",
                )}
              >
                {words(c)}
              </button>
            ))}
          </div>
        </fieldset>
        {cond !== "GOOD" ? (
          <div className="mt-3">
            <Field label="Note" required>
              {(f) => <Textarea id={f.id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
            </Field>
          </div>
        ) : null}
        <div className="mt-4">
          <ScanBox onScan={onScan} recent={recent} />
        </div>
      </Card>
    </div>
  );
}
