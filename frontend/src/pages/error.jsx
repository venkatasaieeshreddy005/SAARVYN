import { Link } from "@/lib/router.jsx";
import { Button } from "@/components/ui/primitives.jsx";
export default function ErrorPage({ error, reset }) {
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 px-4 py-24">
      <p className="mono-data text-muted">500</p>
      <h1 className="heading-3">Something went wrong on our side</h1>
      <p className="body-5 text-muted">
        Try again. If it keeps happening, tell support{error.digest ? ` and quote ${error.digest}` : ""}.
      </p>
      <div className="flex items-center gap-4">
        <Button onClick={reset}>Try again</Button>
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
