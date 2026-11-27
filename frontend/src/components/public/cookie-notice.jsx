import { Link } from "@/lib/router.jsx";
import { useEffect, useState } from "react";
import { Button } from "../ui/primitives.jsx";
/** 12 §5: a small one time essential cookies notice with OK (no consent banner, no analytics). */
export function CookieNotice() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!document.cookie.includes("sar_cookie_ok=1")) setShow(true);
  }, []);
  if (!show) return null;
  return (
    <div
      role="region"
      aria-label="Cookie notice"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-raised p-4 sm:left-auto"
    >
      <p className="body-6">
        We use only essential cookies to keep you signed in.{" "}
        <Link href="/legal/cookies" className="underline">
          Cookie policy
        </Link>
      </p>
      <Button
        size="sm"
        onClick={() => {
          document.cookie = "sar_cookie_ok=1; path=/; max-age=31536000; samesite=lax";
          setShow(false);
        }}
      >
        OK
      </Button>
    </div>
  );
}
