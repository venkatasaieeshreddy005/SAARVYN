import { useRouter, useSearchParams } from "@/lib/router.jsx";
import { Suspense, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api.js";
import { useAuth } from "@/lib/auth.jsx";
import { Narrow } from "@/components/public/site.jsx";
import { PageSkeleton } from "@/components/ui/primitives.jsx";
function Consume() {
  const token = useSearchParams().get("token") ?? "";
  const { acceptSession } = useAuth();
  const router = useRouter();
  const [err, setErr] = useState(null);
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    (async () => {
      try {
        const r = await api("/auth/magic-link/consume", {
          body: { token },
          idempotent: false,
        });
        await acceptSession(r);
        router.replace(r.user.home);
      } catch (e) {
        setErr(e.message);
      }
    })();
  }, [token, acceptSession, router]);
  if (err)
    return (
      <div role="alert" className="card p-6">
        <p className="title-3">This sign in link cannot be used.</p>
        <p className="mt-2 body-6 text-muted">{err} Links work once and expire after 15 minutes.</p>
        <a href="/login" className="mt-4 inline-block underline">
          Request a new link
        </a>
      </div>
    );
  return <PageSkeleton rows={2} />;
}
export default function MagicPage() {
  return (
    <Narrow title="Signing you in">
      <Suspense fallback={<PageSkeleton rows={2} />}>
        <Consume />
      </Suspense>
    </Narrow>
  );
}
