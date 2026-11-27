import { Link } from "@/lib/router.jsx";
import { PublicShell } from "@/components/public/site.jsx";
export default function NotFound() {
  return (
    <PublicShell>
      <div className="mx-auto flex max-w-xl flex-col gap-4 px-4 py-24">
        <p className="mono-data text-muted">404</p>
        <h1 className="heading-3">We could not find that page</h1>
        <p className="body-5 text-muted">The link may be old or mistyped.</p>
        <div className="flex gap-4">
          <Link href="/" className="underline">
            Go home
          </Link>
          <Link href="/track" className="underline">
            Track a parcel
          </Link>
        </div>
      </div>
    </PublicShell>
  );
}
