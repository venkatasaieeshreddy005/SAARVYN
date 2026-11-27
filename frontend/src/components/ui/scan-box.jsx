import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Field, Input, Ph, Textarea, cx } from "./primitives.jsx";
/** Short beep and vibration on success and failure (10 §7). */
export function feedback(ok) {
  try {
    const Ctx = window.AudioContext ?? window.webkitAudioContext;
    if (Ctx) {
      const ctx = new Ctx();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = ok ? 880 : 220;
      g.gain.value = 0.05;
      o.connect(g);
      g.connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + (ok ? 0.08 : 0.25));
    }
    navigator.vibrate?.(ok ? 40 : [80, 60, 80]);
  } catch {
    /* audio blocked */
  }
}
/**
 * ScanBox (D-26): phone camera via ZXing, USB or Bluetooth scanner (keyboard wedge into an autofocused input) and
 * typing. Typed codes ask for a reason and are flagged for audit (D-25, BR-15).
 */
export function ScanBox({
  onScan,
  label = "Scan or type a code",
  busy,
  requireReason = true,
  recent = [],
  autoFocus = true,
}) {
  const [value, setValue] = useState("");
  const [camera, setCamera] = useState(false);
  const [askReason, setAskReason] = useState(null);
  const [reason, setReason] = useState("");
  const [camError, setCamError] = useState(null);
  const inputRef = useRef(null);
  const lastKey = useRef({ t: 0, fast: 0 });
  const video = useRef(null);
  const stopRef = useRef(null);
  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);
  const submit = useCallback(
    async (code, manual, manualReason) => {
      const c = code.trim();
      if (!c) return;
      if (manual && requireReason && !manualReason) {
        setAskReason(c);
        return;
      }
      setValue("");
      setAskReason(null);
      setReason("");
      await onScan({ code: c, manual, manualReason });
      inputRef.current?.focus();
    },
    [onScan, requireReason],
  );
  // Camera scanning with ZXing (loaded on demand).
  useEffect(() => {
    if (!camera) return;
    let cancelled = false;
    (async () => {
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromVideoDevice(undefined, video.current, (res) => {
          if (res && !cancelled) {
            void submit(res.getText(), false);
          }
        });
        stopRef.current = () => controls.stop();
      } catch (e) {
        setCamError(
          e.message.includes("Permission")
            ? "Camera permission was denied. Type the code or use a scanner."
            : "No camera is available. Type the code or use a scanner.",
        );
        setCamera(false);
      }
    })();
    return () => {
      cancelled = true;
      stopRef.current?.();
    };
  }, [camera, submit]);
  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          // A USB scanner types very fast and ends with Enter; human typing is slower and counts as manual entry.
          const manual = lastKey.current.fast < Math.max(4, value.length - 2);
          // Each code is judged on its own keystrokes: reset the scanner speed counter after every submit.
          lastKey.current = { t: 0, fast: 0 };
          void submit(value, manual);
        }}
      >
        <div className="min-w-60 flex-1">
          <label htmlFor="scanbox" className="body-5">
            {label}
          </label>
          <Input
            ref={inputRef}
            id="scanbox"
            value={value}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="SAR-HYD-2026-000001, tracking ID or order ID"
            className="mt-1 font-mono"
            onChange={(e) => {
              const now = performance.now();
              if (e.target.value.length - value.length > 1) lastKey.current.fast = 0;
              else if (now - lastKey.current.t < 35) lastKey.current.fast++;
              else if (e.target.value.length <= 1) lastKey.current.fast = 0;
              lastKey.current.t = now;
              setValue(e.target.value);
            }}
            data-testid="scan-input"
          />
        </div>
        <Button type="submit" loading={busy} icon={<Ph.Barcode size={20} />}>
          Submit
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => setCamera((c) => !c)}
          icon={<Ph.Camera size={20} />}
          aria-pressed={camera}
        >
          {camera ? "Stop camera" : "Camera"}
        </Button>
      </form>
      {camError ? (
        <p role="alert" className="caption-4 text-warning">
          {camError}
        </p>
      ) : null}
      {camera ? (
        <video
          ref={video}
          className="aspect-video w-full max-w-md rounded-xl border border-border bg-black"
          muted
          playsInline
          aria-label="Camera preview"
        />
      ) : null}
      {askReason ? (
        <form
          className="flex flex-col gap-2 rounded-xl border border-warning p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) void submit(askReason, true, reason.trim());
          }}
        >
          <p className="body-5">
            You typed <span className="font-mono">{askReason}</span>. Typed codes are flagged for audit.
          </p>
          <Field label="Why was the code typed?">
            {(f) => (
              <Textarea
                id={f.id}
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Label damaged, scanner not working"
                autoFocus
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={!reason.trim()} disabledReason="Give a reason first">
              Use typed code
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAskReason(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
      {recent.length ? (
        <ul aria-live="polite" className="flex flex-col gap-1">
          {recent.slice(0, 8).map((r, i) => (
            <li
              key={`${r.code}${i}`}
              className={cx(
                "flex items-center gap-2 rounded-lg px-2 py-1 body-6",
                r.ok ? "text-success" : "text-danger",
              )}
            >
              {r.ok ? <Ph.CheckCircle size={16} /> : <Ph.XCircle size={16} />}
              <span className="font-mono">{r.code}</span>
              <span className="text-muted">{r.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
