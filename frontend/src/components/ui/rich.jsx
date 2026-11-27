import { AI_CAPABILITIES, WINDOWS } from "@saarvyn/shared";
import { useEffect, useRef, useState } from "react";
import {
  Bar,
  BarChart as RBarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart as RLineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "@/lib/api.js";
import { useToast } from "./overlays.jsx";
import { AiChip, Button, Chip, Ph, cx } from "./primitives.jsx";
/* ---------------------------------------------------------------- Charts (Recharts, no 3D, no gradient fills) */
const PALETTE = ["var(--accent)", "#0EA5E9", "#F59E0B", "#8B5CF6", "var(--danger)", "var(--success)"];
export function ChartCard({ title, summary, data, series, x, kind = "line", height = 240, format }) {
  const [table, setTable] = useState(false);
  return (
    <section className="card flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="heading-6">{title}</h2>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setTable((t) => !t)}
          icon={table ? <Ph.ChartLine size={16} /> : <Ph.Table size={16} />}
          aria-pressed={table}
        >
          {table ? "Show chart" : "Show data"}
        </Button>
      </div>
      <p className="caption-5 text-muted">{summary}</p>
      {table ? (
        <div className="max-h-80 overflow-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="px-2 py-1 text-left caption-3 text-muted">{x}</th>
                {series.map((s) => (
                  <th key={s.key} className="px-2 py-1 text-left caption-3 text-muted">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((d, i) => (
                <tr key={i} className="border-t border-border">
                  <td className="px-2 py-1 body-6">{String(d[x])}</td>
                  {series.map((s) => (
                    <td key={s.key} className="px-2 py-1 body-6 font-mono">
                      {typeof d[s.key] === "number"
                        ? format
                          ? format(d[s.key])
                          : d[s.key].toLocaleString("en-IN")
                        : String(d[s.key] ?? "—")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ height }} role="img" aria-label={summary}>
          <ResponsiveContainer width="100%" height="100%">
            {kind === "line" ? (
              <RLineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey={x} tick={{ fontSize: 12, fill: "var(--text-muted)" }} stroke="var(--border)" />
                <YAxis
                  tick={{ fontSize: 12, fill: "var(--text-muted)" }}
                  stroke="var(--border)"
                  tickFormatter={format ? (v) => format(v) : undefined}
                  width={56}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--surface-raised)",
                    border: "1px solid var(--border)",
                    borderRadius: 12,
                    fontSize: 12,
                  }}
                  formatter={(v) => (format ? format(v) : v)}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {series.map((s, i) => (
                  <Line
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.label}
                    stroke={s.color ?? PALETTE[i % PALETTE.length]}
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                ))}
              </RLineChart>
            ) : (
              <RBarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey={x} tick={{ fontSize: 12, fill: "var(--text-muted)" }} stroke="var(--border)" />
                <YAxis
                  tick={{ fontSize: 12, fill: "var(--text-muted)" }}
                  stroke="var(--border)"
                  tickFormatter={format ? (v) => format(v) : undefined}
                  width={56}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--surface-raised)",
                    border: "1px solid var(--border)",
                    borderRadius: 12,
                    fontSize: 12,
                  }}
                  formatter={(v) => (format ? format(v) : v)}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {series.map((s, i) => (
                  <Bar
                    key={s.key}
                    dataKey={s.key}
                    name={s.label}
                    fill={s.color ?? PALETTE[i % PALETTE.length]}
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                ))}
              </RBarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
export const WINDOW_COLORS = Object.fromEntries(Object.values(WINDOWS).map((w) => [w.id, w.color]));
/* ---------------------------------------------------------------- OTP input (6 boxes, Geist Mono, paste support) */
export function OtpInput({ value, onChange, length = 6, disabled, invalid, label = "One time code" }) {
  const refs = useRef([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");
  const set = (i, d) => {
    const next = (value.slice(0, i) + d + value.slice(i + 1)).replace(/\D/g, "").slice(0, length);
    onChange(next);
  };
  return (
    <div role="group" aria-label={label} className="flex gap-2">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={`Digit ${i + 1}`}
          aria-invalid={invalid}
          disabled={disabled}
          maxLength={1}
          value={d}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, "");
            if (!v) return set(i, "");
            set(i, v[v.length - 1]);
            refs.current[Math.min(length - 1, i + 1)]?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !digits[i] && i > 0) refs.current[i - 1]?.focus();
            if (e.key === "ArrowLeft" && i > 0) refs.current[i - 1]?.focus();
            if (e.key === "ArrowRight" && i < length - 1) refs.current[i + 1]?.focus();
          }}
          onPaste={(e) => {
            const t = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, length);
            if (t) {
              e.preventDefault();
              onChange(t);
              refs.current[Math.min(length - 1, t.length)]?.focus();
            }
          }}
          className={cx(
            "h-12 w-10 rounded-lg border bg-surface text-center font-mono heading-6 aria-[invalid=true]:border-danger",
            "border-border focus:border-accent",
          )}
        />
      ))}
    </div>
  );
}
function useCountdown(until) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  const left = until ? Math.max(0, Date.parse(until) - now) : 0;
  return left;
}
/** AI chip, explanation, model version, fallback badge, simulated data badge, Undo with countdown (10 §7, 08 §10). */
export function AIDecisionCard({ d, onUndone, canUndo = true, showInputs }) {
  const left = useCountdown(d.undoUntil);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const cap = AI_CAPABILITIES[d.capability];
  const ml =
    cap?.type.includes("ML") ||
    Object.keys(d.modelVersions ?? {}).some((k) =>
      ["AI-01", "AI-02", "AI-03", "AI-04", "AI-05", "AI-06", "AI-18"].includes(k),
    );
  const undoable = canUndo && d.applied && !d.undoneAt && left > 0;
  const mins = Math.floor(left / 60000);
  const secs = Math.floor((left % 60000) / 1000);
  return (
    <article className="card flex flex-col gap-2 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <AiChip label={d.capability} />
        <span className="title-4">{d.title ?? cap?.name}</span>
        {d.branchCode ? <Chip>{d.branchCode}</Chip> : null}
        {d.fallbackUsed ? (
          <Chip tone="warning" icon={<Ph.Lifebuoy size={12} />}>
            Fallback
          </Chip>
        ) : null}
        {ml ? <Chip tone="muted">Trained on simulated data</Chip> : null}
        {d.undoneAt ? <Chip tone="muted">Undone</Chip> : null}
      </div>
      {d.explanation ? <p className="body-6">{d.explanation}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="caption-5 font-mono text-muted">
          {d.code}
          {d.modelVersions && Object.keys(d.modelVersions).length
            ? ` · ${Object.entries(d.modelVersions)
                .map(([k, v]) => `${k} ${v}`)
                .join(", ")}`
            : ""}
        </span>
        <div className="flex items-center gap-2">
          {showInputs ? (
            <Button variant="ghost" size="sm" onClick={showInputs} icon={<Ph.Database size={16} />}>
              View inputs
            </Button>
          ) : null}
          {undoable ? (
            <Button
              variant="secondary"
              size="sm"
              loading={busy}
              icon={<Ph.ArrowCounterClockwise size={16} />}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await api(`/ai/decisions/${d.id ?? d._id ?? d.code}/undo`, { method: "POST" });
                  toast(`Decision ${d.code} undone. ${r.restored} records restored.${r.note ? ` ${r.note}` : ""}`);
                  onUndone?.();
                } catch (e) {
                  toast(e.message, "danger");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Undo · {mins}:{String(secs).padStart(2, "0")}
            </Button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
