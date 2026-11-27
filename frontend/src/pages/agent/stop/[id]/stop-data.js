import { useApi } from "@/lib/auth.jsx";
/** Stop key in URLs is `${routeId}-${seq}`. */
export function parseStopKey(id) {
  const i = id.lastIndexOf("-");
  return { routeId: id.slice(0, i), seq: Number(id.slice(i + 1)), key: id };
}
export function useStop(id) {
  const k = parseStopKey(decodeURIComponent(id));
  const q = useApi(`/agent/stops/${k.routeId}/${k.seq}`);
  return { ...k, q };
}
