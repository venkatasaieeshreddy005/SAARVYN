/** Wraps lazily loaded pages and layouts for src/routes.jsx. */
import { Component, Suspense, useEffect } from "react";
import { Outlet, useLocation, useParams, useRouteError, useSearchParams } from "react-router-dom";
import { PageSkeleton } from "@/components/ui/primitives.jsx";
import { NotFoundError } from "@/lib/router.jsx";
import NotFoundPage from "@/pages/not-found.jsx";

const SITE = "SAARVYN";

/** Shows a page; it receives `params` (URL parts like :id) and `searchParams` (the query string) as props. */
function PageRoute({ C, title }) {
  const params = useParams();
  const [sp] = useSearchParams();
  useEffect(() => {
    document.title = title ? `${title} | ${SITE}` : `${SITE} | Deliveries customers schedule`;
  }, [title]);
  return (
    <PageErrorBoundary>
      <Suspense fallback={<PageSkeleton />}>
        <C params={params} searchParams={Object.fromEntries(sp)} />
      </Suspense>
    </PageErrorBoundary>
  );
}

export const page = (C, title) => <PageRoute C={C} title={title} />;

export const layout = (C) => (
  <Suspense fallback={<PageSkeleton />}>
    <C>
      <Outlet />
    </C>
  </Suspense>
);

function ErrorRoute({ C }) {
  const err = useRouteError();
  if (err instanceof NotFoundError) return <NotFoundPage />;
  return (
    <Suspense fallback={null}>
      <C error={err ?? {}} reset={() => window.location.reload()} />
    </Suspense>
  );
}
export const errorPage = (C) => <ErrorRoute C={C} />;

/** Turns notFound() thrown while rendering into the 404 page; other errors go to the route's error page. */
class PageErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { err: null };
  }
  static getDerivedStateFromError(err) {
    return { err };
  }
  render() {
    const { err } = this.state;
    if (err instanceof NotFoundError) return <NotFoundPage />;
    if (err) throw err; // handled by the route's error page
    return this.props.children;
  }
}

/** Scrolls to the top when the page changes. */
export function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    // Newer browsers return a promise from scrollTo, so it must not be the effect result.
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}
