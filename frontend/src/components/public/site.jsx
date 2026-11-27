import { Skin } from "@/lib/theme.jsx";
import { Link } from "@/lib/router.jsx";
import { usePathname } from "@/lib/router.jsx";
import { useAuth } from "@/lib/auth.jsx";
import { Ph } from "../ui/primitives.jsx";
import { SaarvynMark } from "./intro.jsx";
/** Header in the Lilac Meadow style: logo left, links centred, a dark pill to sign in. */
export function SiteHeader() {
  const { me } = useAuth();
  const onLogin = usePathname() === "/login";
  return (
    <header className="sticky top-0 z-30 bg-bg">
      <nav className="mx-auto grid h-16 max-w-content grid-cols-[1fr_auto_1fr] items-center gap-4 px-4 md:px-6" aria-label="Site">
        <Link href="/" className="flex items-center gap-2" aria-label="SAARVYN home">
          <SaarvynMark size={26} />
          <span className="title-3 tracking-tight">SAARVYN</span>
        </Link>
        <div className="hidden items-center gap-6 md:flex">
          <Link href="/#product" className="body-6 text-muted hover:text-text">
            How it works
          </Link>
          <Link href="/#business" className="body-6 text-muted hover:text-text">
            Partners
          </Link>
          <Link href="/track" className="body-6 text-muted hover:text-text">
            Track a parcel
          </Link>
          <Link href="/contact" className="body-6 text-muted hover:text-text">
            Contact
          </Link>
        </div>
        <div className="flex justify-end">
          {onLogin ? null : (
            <Link
              href={me ? me.user.home : "/login"}
              className="press btn-lift inline-flex h-10 items-center rounded-full bg-accent px-5 title-4 text-accent-contrast"
            >
              {me ? "Open app" : "Sign in"}
            </Link>
          )}
        </div>
      </nav>
    </header>
  );
}
const FOOTER_LINKS = [
  ["/track", "Track"],
  ["/#business", "Partners"],
  ["/contact", "Contact"],
  ["/legal/privacy", "Privacy"],
  ["/legal/terms", "Terms"],
  ["/legal/cookies", "Cookies"],
  ["/legal/refunds", "Refunds"],
  ["/legal/data-requests", "Data requests"],
  ["/legal/accessibility", "Accessibility"],
];
export function SiteFooter() {
  return (
    <footer className="mx-auto mt-16 w-full max-w-content px-4 pb-8 md:px-6">
      <div className="site-foot flex flex-col gap-6 rounded-3xl px-6 py-10 md:px-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="flex items-center gap-2">
            <SaarvynMark size={28} />
            <span className="title-3">SAARVYN</span>
          </span>
          <ul className="flex flex-wrap gap-4">
            {FOOTER_LINKS.map(([href, label]) => (
              <li key={href}>
                <Link href={href} className="body-6 text-muted hover:text-text">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <p className="caption-4 text-muted">
          © 2026 SAARVYN. A demonstration platform, not a registered company. Integrations with Amazon, Flipkart and
          Myntra are simulated; no partnership exists.
        </p>
      </div>
    </footer>
  );
}
export function PublicShell({ children }) {
  // The home page is the full Lilac Meadow template, which has its own navigation and footer.
  const home = usePathname() === "/";
  if (home)
    return (
      <>
        <Skin value="site" />
        <main id="main">{children}</main>
      </>
    );
  return (
    <div className="flex min-h-screen flex-col">
      <Skin value="site" />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:p-2"
      >
        Skip to content
      </a>
      <SiteHeader />
      <main id="main" className="mx-auto w-full max-w-content flex-1 px-4 md:px-6">
        <div className="site-band rounded-3xl">{children}</div>
      </main>
      <SiteFooter />
    </div>
  );
}
export function Narrow({ children, title, description }) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-16">
      <div className="flex flex-col gap-2 text-center">
        <span className="mx-auto text-2xl" aria-hidden="true">
          ✦
        </span>
        <h1 className="heading-3">{title}</h1>
        {description ? <p className="body-5 text-muted">{description}</p> : null}
      </div>
      {children}
    </div>
  );
}
export { Ph };
