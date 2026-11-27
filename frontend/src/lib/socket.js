import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { io } from "socket.io-client";
import { API_URL, getToken, onToken } from "./api.js";
let socket = null;
function connect() {
  const token = getToken();
  if (!token) return null;
  if (socket) {
    socket.auth = { token };
    return socket;
  }
  socket = io(`${API_URL}/rt`, {
    auth: { token },
    transports: ["websocket", "polling"],
    // Falls back to long polling where websockets are not forwarded (for example behind a Vercel rewrite).
    tryAllTransports: true,
    reconnectionDelay: 2000,
  });
  return socket;
}
/**
 * 07 §4: subscribes to realtime events and refreshes the matching queries. Missed events are recovered by refetch on
 * reconnect.
 */
export function useRealtime(events = {}, invalidate = []) {
  const qc = useQueryClient();
  const ref = useRef(events);
  ref.current = events;
  useEffect(() => {
    let s = connect();
    const off = onToken(() => {
      s?.disconnect();
      socket = null;
      s = connect();
      bind();
    });
    const handlers = [];
    function bind() {
      if (!s) return;
      const names = new Set([
        ...Object.keys(ref.current),
        "parcel.updated",
        "assignment.changed",
        "slot.updated",
        "incident.updated",
        "ai.decision",
        "notification",
        "route.updated",
        "handover.progress",
        "ticket.updated",
        "eta.updated",
        "map.agent",
        "kpi.tick",
        "webhook.status",
        "simulator.tick",
        "otp.locked",
      ]);
      for (const n of names) {
        const h = (p) => {
          ref.current[n]?.(p);
          if (n !== "map.agent" && n !== "simulator.tick")
            for (const key of invalidate)
              void qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith(key) });
          if (n === "notification") void qc.invalidateQueries({ queryKey: ["/notifications"] });
        };
        s.on(n, h);
        handlers.push([n, h]);
      }
      s.on("connect", () => {
        for (const key of invalidate)
          void qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith(key) });
      });
    }
    bind();
    return () => {
      off();
      for (const [n, h] of handlers) s?.off(n, h);
    };
  }, [qc, invalidate.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
}
