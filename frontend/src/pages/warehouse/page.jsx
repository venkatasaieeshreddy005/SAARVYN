import { Link } from "@/lib/router.jsx";
import { WarehouseOverview } from "@/components/domain/warehouse-overview.jsx";
import { PageHeader, Ph } from "@/components/ui/primitives.jsx";
export default function WarehouseToday() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Today"
        description="Inbound manifests, scans pending and what is ready to go out."
        actions={
          <Link
            href="/warehouse/receive"
            className="press inline-flex min-h-tap items-center gap-2 rounded-lg bg-accent px-4 button-lg text-accent-contrast"
          >
            <Ph.Barcode size={20} /> Start receiving
          </Link>
        }
      />
      <WarehouseOverview />
    </div>
  );
}
