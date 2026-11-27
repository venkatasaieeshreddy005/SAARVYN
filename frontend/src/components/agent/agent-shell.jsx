import { Ph } from "@/components/ui/icons.js";
import { Link } from "@/lib/router.jsx";
import { usePathname } from "@/lib/router.jsx";
import { useEffect, useRef } from "react";
import { api } from "@/lib/api.js";
import { useApi, useRequireRole } from "@/lib/auth.jsx";
import { Skin } from "@/lib/theme.jsx";
import { PageSkeleton, cx } from "../ui/primitives.jsx";
const NAV = [
  { href: "/agent", label: "Today", icon: Ph.House },
  { href: "/agent/route", label: "Route", icon: Ph.Path },
  { href: "/agent/scan", label: "Scan", icon: Ph.Barcode },
  { href: "/agent/returns", label: "Returns", icon: Ph.ArrowUDownLeft },
  { href: "/agent/me", label: "Me", icon: Ph.User },
];
/** Sends batched GPS points every 30 s while on shift (07 §location, 12 consent). */
function LocationReporter() {
  const today = useApi("/agent/today");
  const buf = useRef([]);
  const active = !!today.data?.onShift && !!today.data.agent.consent?.granted;
  useEffect(() => {
    if (!active || !("geolocation" in navigator)) return;
    const w = navigator.geolocation.watchPosition(
      (p) =>
        buf.current.push({
          at: new Date(p.timestamp).toISOString(),
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          ...(p.coords.speed !== null ? { speedKmh: Math.round(p.coords.speed * 3.6) } : {}),
          accuracyM: Math.round(p.coords.accuracy),
        }),
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 15_000 },
    );
    const t = setInterval(async () => {
      const points = buf.current.splice(0, 40);
      if (!points.length) return;
      // A failed send keeps the points for the next try (connection drops on the road are normal).
      await api("/agent/location", { body: { points }, idempotent: false }).catch(() => buf.current.unshift(...points));
    }, 30_000);
    return () => {
      navigator.geolocation.clearWatch(w);
      clearInterval(t);
    };
  }, [active]);
  return null;
}
/** Agent website shell (03 §5): works in the phone's browser, with bottom navigation sized for thumbs. */
export function AgentShell({ children }) {
  const { me, ready } = useRequireRole(["DELIVERY_AGENT"]);
  const path = usePathname();
  if (!ready || !me) {
    return (
      <div className="p-4">
        <Skin value="dash" />
        <PageSkeleton />
      </div>
    );
  }
  return (
    <div className="flex min-h-screen flex-col bg-bg text-text agent-base">
      <Skin value="dash" />
      <LocationReporter />
      <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-border bg-bg px-4">
        <img src="/brand/saarvyn-icon.svg" alt="" width={24} height={24} className="rounded-lg" />
        <span className="title-4">{me.user.name.split(" ")[0]}</span>
        <span className="flex-1" />
      </header>
      <main id="main" className="flex-1 px-4 pb-24 pt-4">
        {children}
      </main>
      <nav
        aria-label="Agent"
        className="fixed inset-x-0 bottom-0 z-30 grid h-16 grid-cols-5 border-t border-border bg-bg"
      >
        {NAV.map((n) => {
          const active =
            n.href === "/agent"
              ? path === "/agent" || path.startsWith("/agent/stop") || path === "/agent/handover"
              : path.startsWith(n.href);
          const I = n.icon;
          return (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active ? "page" : undefined}
              className={cx(
                "flex flex-col items-center justify-center gap-0.5 caption-3",
                active ? "text-accent" : "text-muted",
              )}
            >
              <I size={24} weight={active ? "bold" : "regular"} />
              {n.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
