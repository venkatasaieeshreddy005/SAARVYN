import { IntlProvider as UseIntlProvider } from "use-intl";
import messages from "@/messages/en.json";
/** One locale (en-IN), messages bundled in the app. */
export function IntlProvider({ children }) {
  return (
    <UseIntlProvider locale="en-IN" messages={messages} timeZone="Asia/Kolkata">
      {children}
    </UseIntlProvider>
  );
}
