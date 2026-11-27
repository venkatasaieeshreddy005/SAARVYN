/**
 * Small helpers on top of React Router so pages can say `<Link href>` and use `useRouter().push(...)`.
 */
import { forwardRef, useMemo } from "react";
import {
  Link as RRLink,
  useLocation,
  useNavigate,
  useParams as useRRParams,
  useSearchParams as useRRSearchParams,
} from "react-router-dom";

/** A link to another page. External links (http, mailto, tel) use a plain <a>. */
export const Link = forwardRef(function Link({ href, replace, prefetch: _prefetch, scroll: _scroll, ...rest }, ref) {
  const to = typeof href === "string" ? href : `${href?.pathname ?? ""}${href?.search ?? ""}`;
  if (/^(https?:|mailto:|tel:|#)/.test(to)) return <a ref={ref} href={to} {...rest} />;
  return <RRLink ref={ref} to={to} replace={replace} {...rest} />;
});

/** Navigation: push(url), replace(url), back(), refresh(). */
export function useRouter() {
  const navigate = useNavigate();
  return useMemo(
    () => ({
      // React Router's navigate returns a promise; these return nothing so they are safe inside effects.
      push: (url) => void navigate(url),
      replace: (url) => void navigate(url, { replace: true }),
      back: () => void navigate(-1),
      forward: () => void navigate(1),
      refresh: () => void navigate(0),
      prefetch: () => undefined,
    }),
    [navigate],
  );
}

export function usePathname() {
  return useLocation().pathname;
}

/** Read only query string, like `?code=SAR-...`. */
export function useSearchParams() {
  return useRRSearchParams()[0];
}

export function useParams() {
  return useRRParams();
}

export class NotFoundError extends Error {}
/** Throw from a page to show the 404 page. */
export function notFound() {
  throw new NotFoundError("Not found");
}
