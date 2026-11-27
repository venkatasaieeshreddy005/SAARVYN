import { useRouter } from "@/lib/router.jsx";
import { useState } from "react";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { money, pct } from "@/lib/format.js";
import { OpsMap } from "@/components/domain/ops-map.jsx";
import { Drawer } from "@/components/ui/overlays.jsx";
import { Button, Card, DefinitionList, ErrorState, PageHeader, PageSkeleton, Ph } from "@/components/ui/primitives.jsx";
function BranchPanel({ b }) {
  const { viewAs } = useAuth();
  const router = useRouter();
  const live = b.status !== "PLANNED";
  const k = useApi(live ? `/analytics/kpis?branchId=${b.code}` : null);
  const heat = useApi(live ? `/ai/heatmap?branchId=${b.code}` : null);
  if (!live)
    return (
      <div className="flex flex-col gap-4">
        <p className="body-6">{b.city} is a planned city. Launch it when the warehouse and service area are ready.</p>
        <Button
          className="self-start"
          icon={<Ph.RocketLaunch size={16} />}
          onClick={() => router.push(`/admin/branches/${b.id}/launch`)}
        >
          Launch branch
        </Button>
      </div>
    );
  return (
    <div className="flex flex-col gap-4">
      {k.isLoading ? (
        <PageSkeleton rows={3} />
      ) : k.error ? (
        <ErrorState error={k.error} onRetry={() => k.refetch()} />
      ) : (
        <DefinitionList
          items={[
            ["Health", String(b.health ?? "—")],
            ["Delivered, 30 days", (k.data?.delivered ?? 0).toLocaleString("en-IN")],
            ["On time", pct(k.data?.onTimeRate)],
            ["Failed attempts", pct(k.data?.failedAttemptRate)],
            ["Cost per delivery", money(k.data?.costPerDeliveryPaise)],
          ]}
        />
      )}
      {heat.data?.pins?.length ? (
        <Card title={`Demand forecast for ${heat.data.date}: ${Math.round(heat.data.total.p50)} parcels`}>
          <ul className="flex flex-col gap-1">
            {heat.data.pins.slice(0, 8).map((x) => (
              <li key={x.pin} className="flex justify-between gap-2 body-6">
                <span>
                  <span className="mono-data">{x.pin}</span> {x.locality}
                </span>
                <span className="mono-data">
                  {x.p50.toFixed(1)}{" "}
                  <span className="text-muted">
                    ({x.p10.toFixed(0)} to {x.p90.toFixed(0)})
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Button
        className="self-start"
        icon={<Ph.Eye size={16} />}
        onClick={async () => {
          await viewAs(b.id);
          router.push("/branch");
        }}
      >
        Open as manager
      </Button>
    </div>
  );
}
export default function AdminMap() {
  const [sel, setSel] = useState(null);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="India live operations map"
        description="Branches coloured by health score, planned cities dashed, agents moving live. Every layer is also available as a list."
      />
      <OpsMap height="70vh" onBranch={setSel} />
      <Drawer open={!!sel} onOpenChange={(o) => !o && setSel(null)} title={sel ? `${sel.city} ${sel.code}` : "Branch"}>
        {sel ? <BranchPanel b={sel} /> : null}
      </Drawer>
    </div>
  );
}
