import { Link } from "@/lib/router.jsx";

export default function ServerErrorPage() {
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 px-4 py-24">
      <p className="mono-data text-muted">500</p>
      <h1 className="heading-3">Something went wrong on our side</h1>
      <p className="body-5 text-muted">We have been notified. Try again in a minute.</p>
      <div className="flex gap-4">
        <Link href="/" className="underline">
          Go home
        </Link>
        <Link href="/track" className="underline">
          Track a parcel
        </Link>
      </div>
    </div>
  );
}
