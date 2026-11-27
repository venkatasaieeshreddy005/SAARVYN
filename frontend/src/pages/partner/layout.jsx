import { AppShell } from "@/components/shell/app-shell.jsx";

export default function Layout({ children }) {
  return <AppShell app="partner">{children}</AppShell>;
}
