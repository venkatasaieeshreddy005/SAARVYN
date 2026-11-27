import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { ROLE_HOME } from "@saarvyn/shared";
import { usePathname, useRouter } from "@/lib/router.jsx";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ApiError, api, refresh, setToken } from "./api.js";
const Ctx = createContext(null);
export function Providers({ children }) {
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status < 500),
            refetchOnWindowFocus: false,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={qc}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
}
function AuthProvider({ children }) {
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();
  const reload = useCallback(async () => {
    try {
      const m = await api("/auth/me");
      setMe(m);
      return m;
    } catch {
      setMe(null);
      return null;
    }
  }, []);
  useEffect(() => {
    (async () => {
      if (await refresh()) await reload();
      setLoading(false);
    })();
  }, [reload]);
  const acceptSession = useCallback(
    async (t) => {
      setToken(t.accessToken);
      qc.clear();
      // The app plays the handshake intro once after a fresh sign in.
      try {
        sessionStorage.setItem("sar_play_intro", "1");
      } catch {
        /* storage unavailable */
      }
      return reload();
    },
    [qc, reload],
  );
  const login = useCallback(
    async (identifier, password) => {
      const r = await api("/auth/login", {
        body: { identifier, password },
        idempotent: false,
      });
      await acceptSession(r);
      return r.user;
    },
    [acceptSession],
  );
  const demoLogin = useCallback(
    async (account) => {
      const r = await api("/auth/demo-login", {
        body: { account },
        idempotent: false,
      });
      await acceptSession(r);
      return r.user;
    },
    [acceptSession],
  );
  const logout = useCallback(async () => {
    await api("/auth/logout", { method: "POST", idempotent: false }).catch(() => undefined);
    setToken(null);
    setMe(null);
    qc.clear();
  }, [qc]);
  const viewAs = useCallback(
    async (branchId) => {
      const r = branchId
        ? await api("/auth/view-as", { body: { branchId } })
        : await api("/auth/view-as", { method: "DELETE" });
      await acceptSession(r);
    },
    [acceptSession],
  );
  const value = useMemo(
    () => ({
      me,
      loading,
      login,
      demoLogin,
      acceptSession,
      logout,
      reload,
      can: (p) => !!me?.permissions.includes(p),
      viewAs,
    }),
    [me, loading, login, demoLogin, acceptSession, logout, reload, viewAs],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside provider");
  return c;
}
/** Client guard: sends signed out users to /login and users of another role to their home (D-33). */
export function useRequireRole(roles) {
  const { me, loading } = useAuth();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (loading) return;
    if (!me) router.replace(`/login?next=${encodeURIComponent(path)}`);
    else if (!roles.includes(me.role) && !(me.viewAs && roles.includes("BRANCH_MANAGER")))
      router.replace(ROLE_HOME[me.role]);
  }, [me, loading, roles, router, path]);
  return {
    me,
    ready: !loading && !!me && (roles.includes(me.role) || (!!me.viewAs && roles.includes("BRANCH_MANAGER"))),
  };
}
/** TanStack Query wrapper for GET endpoints. */
export function useApi(path, opts = {}) {
  return useQuery({
    queryKey: [path],
    queryFn: () => api(path),
    enabled: !!path && opts.enabled !== false,
    refetchInterval: opts.refetchInterval,
  });
}
