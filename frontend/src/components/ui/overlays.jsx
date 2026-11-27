import * as D from "@radix-ui/react-dialog";
import * as T from "@radix-ui/react-tabs";
import { createContext, useCallback, useContext, useState } from "react";
import { api, ApiError } from "@/lib/api.js";
import { Button, Field, IconButton, PasswordInput, Ph, cx } from "./primitives.jsx";
/* ---------------------------------------------------------------- Dialog & Drawer */
export function Dialog({ open, onOpenChange, title, description, children, footer, wide }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/50 transition-opacity duration-300" />
        <D.Content
          className={cx(
            "fixed left-1/2 top-1/2 z-50 flex max-h-screen w-full -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-auto rounded-2xl border border-border bg-surface-raised p-6",
            wide ? "max-w-3xl" : "max-w-lg",
          )}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
              <D.Title className="heading-6">{title}</D.Title>
              {description ? (
                <D.Description className="body-6 text-muted">{description}</D.Description>
              ) : (
                <D.Description className="sr-only">{title}</D.Description>
              )}
            </div>
            <D.Close asChild>
              <IconButton label="Close" size={32}>
                <Ph.X size={20} />
              </IconButton>
            </D.Close>
          </div>
          {children}
          {footer ? <div className="flex flex-wrap justify-end gap-2">{footer}</div> : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
/** Drawers slide 24 px and fade, 500 ms (10 §6). */
export function Drawer({ open, onOpenChange, title, children, side = "right", width = "max-w-xl" }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <D.Content
          className={cx(
            "drawer fixed top-0 z-50 flex h-full w-full flex-col border-border bg-surface-raised",
            width,
            side === "right" ? "right-0 border-l" : "left-0 border-r",
          )}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border p-4">
            <D.Title className="heading-6">{title}</D.Title>
            <D.Description className="sr-only">{title}</D.Description>
            <D.Close asChild>
              <IconButton label="Close" size={32}>
                <Ph.X size={20} />
              </IconButton>
            </D.Close>
          </div>
          <div className="flex-1 overflow-auto p-4">{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
/** Destructive actions name the object and the consequence (03 §9). */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  consequence,
  confirmLabel,
  onConfirm,
  danger = true,
  children,
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setErr(null);
        onOpenChange(o);
      }}
      title={title}
      description={consequence}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                await onConfirm();
                onOpenChange(false);
              } catch (e) {
                setErr(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
      {err ? (
        <p role="alert" className="body-6 text-danger">
          {err}
        </p>
      ) : null}
    </Dialog>
  );
}
/* ---------------------------------------------------------------- Tabs */
export function Tabs({ tabs, value, onValueChange, defaultValue }) {
  return (
    <T.Root
      value={value}
      onValueChange={onValueChange}
      defaultValue={defaultValue ?? tabs[0]?.value}
      className="flex flex-col gap-4"
    >
      <T.List className="flex flex-wrap gap-1 border-b border-border" aria-label="Sections">
        {tabs.map((t) => (
          <T.Trigger
            key={t.value}
            value={t.value}
            className="press -mb-px inline-flex items-center gap-2 border-b-2 border-transparent px-3 py-2 title-4 text-muted transition-colors duration-300 hover:text-text data-[state=active]:border-accent data-[state=active]:text-text"
          >
            {t.label}
            {t.badge}
          </T.Trigger>
        ))}
      </T.List>
      {tabs.map((t) => (
        <T.Content key={t.value} value={t.value}>
          {t.content}
        </T.Content>
      ))}
    </T.Root>
  );
}
const ToastCtx = createContext(() => undefined);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((text, tone = "success") => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 5000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            className={cx(
              "toast pointer-events-auto flex items-start gap-2 rounded-xl border bg-surface-raised p-3 body-6",
              t.tone === "danger"
                ? "border-danger"
                : t.tone === "warning"
                  ? "border-warning"
                  : t.tone === "info"
                    ? "border-info"
                    : "border-success",
            )}
          >
            {t.tone === "danger" ? (
              <Ph.WarningCircle size={20} className="text-danger" />
            ) : t.tone === "warning" ? (
              <Ph.Warning size={20} className="text-warning" />
            ) : t.tone === "info" ? (
              <Ph.Info size={20} className="text-info" />
            ) : (
              <Ph.CheckCircle size={20} className="text-success" />
            )}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
/* ---------------------------------------------------------------- Re-authentication (02 §6) */
export function useReauth() {
  const [open, setOpen] = useState(false);
  const [resolver, setResolver] = useState(null);
  /** Runs fn; if the API asks for re-authentication, prompts for the password and retries once. */
  const withReauth = useCallback(async (fn) => {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== "REAUTH_REQUIRED") throw e;
      await new Promise((ok, no) => {
        setResolver({ ok, no });
        setOpen(true);
      });
      return fn();
    }
  }, []);
  const node = (
    <ReauthDialog
      open={open}
      onDone={(ok) => {
        setOpen(false);
        if (ok) resolver?.ok();
        else resolver?.no(new Error("Confirmation cancelled."));
      }}
    />
  );
  return { withReauth, reauthDialog: node };
}
function ReauthDialog({ open, onDone }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onDone(false)}
      title="Confirm it is you"
      description="This action is sensitive. Enter your password to continue. It stays confirmed for 10 minutes."
      footer={
        <>
          <Button variant="secondary" onClick={() => onDone(false)}>
            Cancel
          </Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setErr(undefined);
              try {
                await api("/auth/reauth", { body: { password: pw }, idempotent: false });
                setPw("");
                onDone(true);
              } catch (e) {
                setErr(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Confirm
          </Button>
        </>
      }
    >
      <Field label="Password" error={err}>
        {(f) => (
          <PasswordInput
            id={f.id}
            aria-describedby={f.describedBy}
            aria-invalid={f.invalid}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            autoFocus
            autoComplete="current-password"
          />
        )}
      </Field>
    </Dialog>
  );
}
