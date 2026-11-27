import { Link } from "@/lib/router.jsx";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { words } from "@/lib/format.js";
import { ScanBox, feedback } from "@/components/ui/scan-box.jsx";
import { Card, Id, StatusChip, WindowBadge } from "@/components/ui/primitives.jsx";
/** Universal scan (03 §5): shows what the code is and what can be done with it. */
export default function AgentScan() {
  const [res, setRes] = useState(null);
  const [recent, setRecent] = useState([]);
  const onScan = async (s) => {
    try {
      const r = await api("/scan/resolve", { body: { code: s.code, manual: s.manual, context: "LOOKUP" } });
      setRes(r);
      feedback(!!r.matches.length);
      setRecent((x) =>
        [{ code: s.code, ok: !!r.matches.length, text: r.matches.length ? words(r.kind) : "Not found" }, ...x].slice(
          0,
          8,
        ),
      );
    } catch (e) {
      feedback(false);
      setRecent((x) => [{ code: s.code, ok: false, text: e.message }, ...x].slice(0, 8));
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <h1 className="heading-5">Scan</h1>
      <ScanBox onScan={onScan} recent={recent} requireReason={false} />
      {res?.matches.map((m) => (
        <Card key={m._id}>
          <div className="flex flex-wrap items-center gap-2">
            <Id value={m.code} />
            <StatusChip status={m.status} />
            <WindowBadge window={m.window} />
          </div>
          <p className="mt-2 body-4">
            {res.kind === "RETURN"
              ? "Return pickup."
              : m.status === "OUT_FOR_DELIVERY"
                ? "This parcel is with you for delivery. Open the stop to deliver it."
                : m.status === "ASSIGNED"
                  ? "Assigned to you. Accept the handover first."
                  : `This parcel is ${words(m.status).toLowerCase()}.`}
          </p>
          <div className="mt-2 flex gap-3">
            {res.kind === "RETURN" ? (
              <Link className="underline" href="/agent/returns">
                Open pickups
              </Link>
            ) : (
              <Link className="underline" href="/agent/route">
                Find it on my route
              </Link>
            )}
          </div>
        </Card>
      ))}
    </div>
  );
}
