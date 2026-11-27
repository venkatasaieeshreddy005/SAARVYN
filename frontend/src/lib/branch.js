import { useAuth } from "./auth.jsx";
/** The branch the signed in user operates: their own, or the one an admin is viewing as. */
export function useBranch() {
  const { me } = useAuth();
  if (!me) return null;
  if (me.viewAs) return { id: me.viewAs.branchId, code: me.viewAs.code, city: me.viewAs.city };
  if (me.user.branchId) return { id: me.user.branchId, code: me.user.branchCode ?? "", city: me.user.branchCity ?? "" };
  return null;
}
