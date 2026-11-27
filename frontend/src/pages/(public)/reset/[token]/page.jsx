import { PasswordSet } from "@/components/public/password-set.jsx";
import { Narrow } from "@/components/public/site.jsx";

export default function ResetPage({ params }) {
  const { token } = params;
  return (
    <Narrow
      title="Reset your password"
      description="Choose a new password. Signing in elsewhere will stop working once you save."
    >
      <PasswordSet token={token} mode="reset" />
    </Narrow>
  );
}
