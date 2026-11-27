/**
 * Look of each area (light only, there is no dark mode):
 *  - "dash" (Teal Treasury template) for the company apps: admin, branch, warehouse, support and agents;
 *  - "site" (Lilac Meadow template) for the public website, customers and partners.
 * Each area's layout renders <Skin value="..."/>, which sets <html data-skin>.
 */
import { createContext, useContext, useEffect } from "react";

const Ctx = createContext({ resolved: "light" });

export function ThemeProvider({ children }) {
  return <Ctx.Provider value={{ resolved: "light" }}>{children}</Ctx.Provider>;
}

/** Kept for components that ask which colours to use (maps): always light. */
export const useTheme = () => useContext(Ctx);

export const SKIN_OF_APP = {
  admin: "dash",
  branch: "dash",
  warehouse: "dash",
  support: "dash",
  agent: "dash",
  partner: "site",
  app: "site",
  account: "site",
};

export function Skin({ value }) {
  useEffect(() => {
    const el = document.documentElement;
    const before = el.dataset.skin;
    el.dataset.skin = value;
    return () => {
      if (before) el.dataset.skin = before;
      else delete el.dataset.skin;
    };
  }, [value]);
  return null;
}
