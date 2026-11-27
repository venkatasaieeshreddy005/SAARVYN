import { useBranch } from "@/lib/branch.js";
import { MetricChart } from "@/components/domain/charts.jsx";
import { ReportsView } from "@/components/domain/reports.jsx";
import { Card } from "@/components/ui/primitives.jsx";
export default function BranchReports() {
  const b = useBranch();
  return (
    <div className="flex flex-col gap-6">
      <ReportsView branchScoped />
      {b ? (
        <Card title="Performance, 30 days">
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <MetricChart metric="delivered" title="Delivered per day" kind="bar" />
            <MetricChart metric="onTimeRate" title="On time rate" percent />
            <MetricChart metric="firstAttemptSuccess" title="First attempt success" percent />
            <MetricChart metric="failedAttemptRate" title="Failed attempt rate" percent />
          </div>
        </Card>
      ) : null}
    </div>
  );
}
