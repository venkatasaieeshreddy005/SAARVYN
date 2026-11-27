import { AgentShell } from "@/components/agent/agent-shell.jsx";
import { AppShell } from "@/components/shell/app-shell.jsx";
import { PageSkeleton } from "@/components/ui/primitives.jsx";
import { useAuth } from "@/lib/auth.jsx";
const APP_FOR = {
  SUPER_ADMIN: "admin",
  OPS_ADMIN: "admin",
  BRANCH_MANAGER: "branch",
  WAREHOUSE_OPERATOR: "warehouse",
  SUPPORT_EXECUTIVE: "support",
  PARTNER_USER: "partner",
  CUSTOMER: "app",
};
/** Account pages use the shell of the signed in user's own app. */
export default function AccountLayout({ children }) {
  const { me, loading } = useAuth();
  if (loading)
    return (
      <div className="p-6">
        <PageSkeleton />
      </div>
    );
  if (me?.role === "DELIVERY_AGENT") return <AgentShell>{children}</AgentShell>;
  return (
    <AppShell app={APP_FOR[me?.role ?? "CUSTOMER"] ?? "app"} theme={me?.role === "CUSTOMER" ? "SYSTEM" : "DARK"}>
      {children}
    </AppShell>
  );
}
