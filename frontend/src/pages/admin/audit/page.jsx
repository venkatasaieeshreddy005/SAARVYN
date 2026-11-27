import { AuditTable } from "@/components/admin/audit-table.jsx";
import { PageHeader } from "@/components/ui/primitives.jsx";
export default function AuditPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Audit centre"
        description="Append only record of every human action that changed data. Read only."
      />
      <AuditTable />
    </div>
  );
}
