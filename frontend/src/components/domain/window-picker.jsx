import { WINDOWS } from "@saarvyn/shared";
import { useState } from "react";
import { Button, Chip, Ph, cx } from "../ui/primitives.jsx";
const STATE_TEXT = { AVAILABLE: "Available", FEW_LEFT: "Few left", FULL: "Full" };
/**
 * Customer window picker (D-08, 04 §3): day tabs, four windows with availability, recommended window marked.
 * Full windows are disabled with the reason visible.
 */
export function WindowPicker({ days, current, onConfirm, busy, confirmLabel = "Confirm window", readOnly }) {
  const [dayIdx, setDayIdx] = useState(() =>
    Math.max(
      0,
      days.findIndex((d) => d.date === current?.date),
    ),
  );
  const [sel, setSel] = useState(current?.window ?? null);
  const day = days[dayIdx];
  if (!day) return <p className="body-6 text-muted">No delivery days are open for this parcel yet.</p>;
  const chosenIsCurrent = current?.date === day.date && current?.window === sel;
  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Delivery day" className="flex flex-wrap gap-2">
        {days.map((d, i) => (
          <button
            key={d.date}
            role="tab"
            aria-selected={i === dayIdx}
            onClick={() => {
              setDayIdx(i);
              setSel(current?.date === d.date ? (current?.window ?? null) : null);
            }}
            className={cx(
              "press rounded-lg border px-4 py-2 title-4 transition-colors duration-300",
              i === dayIdx ? "border-accent bg-surface-hover" : "border-border hover:bg-surface-hover",
            )}
          >
            {d.label}
          </button>
        ))}
      </div>
      <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-label={`Windows on ${day.label}`}>
        {day.windows.map((w) => {
          const full = w.state === "FULL";
          const meta = WINDOWS[w.window];
          const active = sel === w.window;
          return (
            <label
              key={w.window}
              className={cx(
                "press flex cursor-pointer items-center gap-3 rounded-xl border p-4 transition-colors duration-300",
                active ? "border-accent bg-surface-hover" : "border-border",
                full && "cursor-not-allowed opacity-60",
              )}
            >
              <input
                type="radio"
                name={`win-${day.date}`}
                className="checkbox h-4 w-4"
                value={w.window}
                checked={active}
                disabled={full || readOnly}
                onChange={() => setSel(w.window)}
              />
              <span className="h-3 w-3 rounded-full" style={{ background: meta?.color }} aria-hidden />
              <span className="flex flex-1 flex-col">
                <span className="title-4">{w.label}</span>
                <span
                  className={cx(
                    "caption-4",
                    full ? "text-danger" : w.state === "FEW_LEFT" ? "text-warning" : "text-success",
                  )}
                >
                  {STATE_TEXT[w.state] ?? w.state}
                </span>
              </span>
              {w.recommended && !full ? (
                <Chip tone="ai" icon={<Ph.Sparkle size={12} />}>
                  Best for you
                </Chip>
              ) : null}
            </label>
          );
        })}
      </fieldset>
      {onConfirm && !readOnly ? (
        <Button
          onClick={() => sel && onConfirm(day.date, sel)}
          disabled={!sel || chosenIsCurrent}
          disabledReason={!sel ? "Choose a window first" : "This is already your window"}
          loading={busy}
          className="sm:self-start"
        >
          {confirmLabel}
        </Button>
      ) : null}
    </div>
  );
}
/** Demo days for the landing page and product tour (seeded, static). */
export const DEMO_DAYS = [
  {
    date: "d1",
    label: "Tomorrow",
    windows: [
      { window: "W1", label: WINDOWS.W1.label, state: "FULL" },
      { window: "W2", label: WINDOWS.W2.label, state: "FEW_LEFT", recommended: true },
      { window: "W3", label: WINDOWS.W3.label, state: "AVAILABLE" },
      { window: "W4", label: WINDOWS.W4.label, state: "FEW_LEFT" },
    ],
  },
  {
    date: "d2",
    label: "Day after",
    windows: [
      { window: "W1", label: WINDOWS.W1.label, state: "AVAILABLE" },
      { window: "W2", label: WINDOWS.W2.label, state: "AVAILABLE", recommended: true },
      { window: "W3", label: WINDOWS.W3.label, state: "AVAILABLE" },
      { window: "W4", label: WINDOWS.W4.label, state: "FEW_LEFT" },
    ],
  },
];
