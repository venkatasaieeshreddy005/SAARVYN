import { LaunchWizard } from "@/components/admin/launch-wizard.jsx";
export default function LaunchBranch({ params }) {
  const { id } = params;
  return <LaunchWizard branchId={id} />;
}
