/** Entry point: providers (theme, sign in, data cache, toasts, text) around the page routes. */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Outlet, RouterProvider, createBrowserRouter } from "react-router-dom";
import { CookieNotice } from "@/components/public/cookie-notice.jsx";
import { HandshakeIntro } from "@/components/public/intro.jsx";
import { ToastProvider } from "@/components/ui/overlays.jsx";
import { Providers } from "@/lib/auth.jsx";
import { IntlProvider } from "@/lib/intl.jsx";
import { ScrollToTop } from "@/lib/route-helpers.jsx";
import { ThemeProvider } from "@/lib/theme.jsx";
import { routes } from "./routes.jsx";
import "./styles/globals.css";

/** Signed in areas; every other path is the public website. */
const APP_PATH = /^\/(admin|branch|warehouse|support|agent|partner|app|account)(\/|$)/;

function Root() {
  // The website plays the handshake intro on every load or refresh (signed in areas play it once after sign in).
  const [intro] = useState(
    () =>
      (!APP_PATH.test(window.location.pathname) && !navigator.webdriver) ||
      new URLSearchParams(window.location.search).has("intro"),
  );
  return (
    <IntlProvider>
      <ThemeProvider>
        <Providers>
          <ToastProvider>
            {intro ? <HandshakeIntro skin="site" /> : null}
            <ScrollToTop />
            <Outlet />
            <CookieNotice />
          </ToastProvider>
        </Providers>
      </ThemeProvider>
    </IntlProvider>
  );
}

const router = createBrowserRouter([{ element: <Root />, children: routes }]);

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
