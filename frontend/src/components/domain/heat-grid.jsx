import { WINDOW_IDS, WINDOWS } from "@saarvyn/shared";
import { cx } from "../ui/primitives.jsx";
/** Slot plan heat grid (03 §3): PIN codes by windows, cell colour by fill ratio, text shows reserved of capacity. */
export function HeatGrid({ cells, onCell, caption = "Slot fill by PIN code and window" }) {
  const pins = [...new Set(cells.map((c) => c.pin))].sort();
  const at = (pin, w) => cells.find((c) => c.pin === pin && c.window === w);
  const tone = (c) => {
    if (!c || c.closed) return "bg-surface-hover text-muted";
    const r = c.capacity ? c.reserved / c.capacity : 1;
    if (r >= 1) return "tone-danger";
    if (r >= 0.8) return "tone-warning";
    if (r >= 0.4) return "tone-accent";
    return "tone-success";
  };
  return (
    <div className="overflow-auto" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full border-separate border-spacing-1">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th className="px-2 text-left caption-3 text-muted">PIN</th>
            {WINDOW_IDS.map((w) => (
              <th key={w} className="px-2 text-left caption-3 text-muted">
                {WINDOWS[w].label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {pins.map((pin) => (
            <tr key={pin}>
              <th scope="row" className="px-2 text-left mono-data">
                {pin}
              </th>
              {WINDOW_IDS.map((w) => {
                const c = at(pin, w);
                const text = c ? (c.closed ? "Closed" : `${c.reserved}/${c.capacity}`) : "—";
                return (
                  <td key={w} className="p-0">
                    <button
                      type="button"
                      disabled={!c || !onCell}
                      onClick={() => c && onCell?.(c)}
                      aria-label={`${pin} ${WINDOWS[w].label}: ${text}`}
                      className={cx(
                        "heat-cell w-full rounded-lg px-2 py-2 text-left mono-data",
                        tone(c),
                        onCell && c && "press hover:opacity-80",
                      )}
                    >
                      {text}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export const DEMO_HEAT = ["500032", "500081", "500084", "560034", "560066"].flatMap((pin, i) =>
  WINDOW_IDS.map((w, j) => {
    const capacity = 10 + ((i * 3 + j) % 4) * 2;
    return {
      pin,
      window: w,
      capacity,
      reserved: Math.min(capacity, Math.round(capacity * (0.3 + ((i + j * 2) % 5) * 0.18))),
    };
  }),
);
