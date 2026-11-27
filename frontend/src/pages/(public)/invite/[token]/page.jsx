import { PasswordSet } from "@/components/public/password-set.jsx";
import { Narrow } from "@/components/public/site.jsx";

export default function InvitePage({ params }) {
  const { token } = params;
  return (
    <Narrow
      title="Set your password"
      description="Choose a password to finish setting up your SAARVYN account. The link works once and expires after 72 hours."
    >
      <PasswordSet token={token} mode="invite" />
    </Narrow>
  );
}
