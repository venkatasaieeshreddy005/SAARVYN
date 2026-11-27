import { TicketsView } from "@/components/domain/tickets.jsx";
export default function BranchTickets() {
  return (
    <TicketsView
      title="Escalated tickets"
      description="Tickets support escalated to you. Reply, add notes or resolve."
      base="/branch"
      statusFilter="ESCALATED"
      canCreate={false}
    />
  );
}
