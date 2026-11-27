import { useApi } from "@/lib/auth.jsx";
import { ReturnsTable } from "@/components/domain/returns.jsx";
import { Card, Chip, PageHeader } from "@/components/ui/primitives.jsx";
export default function BranchReturns() {
  const rec = useApi("/returns/recommendations");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Returns"
        description="Pickups to schedule, scheduled, picked up, at the warehouse and handed to the partner."
      />
      {rec.data?.recommendations.length ? (
        <Card title="Pickup recommendations" actions={<Chip tone="ai">AI-17</Chip>}>
          <ul className="flex list-disc flex-col gap-1 pl-6 body-6">
            {rec.data.recommendations.map((r, i) => (
              <li key={i}>{r.text}</li>
            ))}
          </ul>
        </Card>
      ) : null}
      <ReturnsTable />
    </div>
  );
}
