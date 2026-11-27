import { Suspense } from "react";
import { Narrow } from "@/components/public/site.jsx";
import { PageSkeleton } from "@/components/ui/primitives.jsx";
import { LoginForm } from "./login-form.jsx";

export default function LoginPage() {
  return (
    <Narrow title="Sign in to SAARVYN">
      <Suspense fallback={<PageSkeleton rows={4} />}>
        <LoginForm />
      </Suspense>
    </Narrow>
  );
}
