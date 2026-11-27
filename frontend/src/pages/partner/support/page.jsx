import { TicketsView } from "@/components/domain/tickets.jsx";
export default function PartnerSupport() {
  return (
    <TicketsView
      title="Support"
      description="Raise questions about shipments, invoices or the integration, and follow replies."
      base="/partner/shipments"
    />
  );
}
