import { Ph } from "@/components/ui/icons.js";
import { PARCEL_STATUS_LABEL, PARCEL_STATUS_TONE, RETURN_STATUS_LABEL, WINDOWS } from "@saarvyn/shared";
import { forwardRef, useId, useState } from "react";
export const cx = (...c) => c.filter(Boolean).join(" ");
/* Buttons as in the templates: pill shaped, deep ink primary, a light lilac soft variant, hairline secondary. */
const variants = {
  primary: "btn-lift bg-accent text-accent-contrast",
  soft: "btn-lift bg-lilac text-lilac-ink",
  secondary: "btn-lift bg-surface text-text border border-border hover:bg-surface-hover",
  ghost: "text-text hover:bg-surface-hover",
  danger: "btn-lift bg-danger text-white",
};
export const Button = forwardRef(function Button(
  { variant = "primary", size = "md", loading, icon, disabledReason, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      {...rest}
      disabled={disabled || loading}
      title={disabled && disabledReason ? disabledReason : rest.title}
      aria-busy={loading || undefined}
      className={cx(
        "press inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full transition-[transform,box-shadow,background-color] duration-300 disabled:cursor-not-allowed disabled:opacity-50",
        size === "lg" ? "button-md min-h-tap px-6 py-2" : size === "sm" ? "button-sm px-4 py-1" : "button-sm px-5 py-2",
        variants[variant],
        className,
      )}
    >
      {loading ? <span className="h-2 w-10 animate-pulse rounded-full bg-current opacity-40" aria-hidden /> : icon}
      {children}
    </button>
  );
});
export function IconButton({ label, children, className, size = 40, ...rest }) {
  return (
    <button
      aria-label={label}
      title={label}
      {...rest}
      className={cx(
        "press inline-flex items-center justify-center rounded-full text-text transition-colors duration-300 hover:bg-surface-hover disabled:opacity-50",
        size === 32 ? "h-8 w-8" : "h-10 w-10",
        className,
      )}
    >
      {children}
    </button>
  );
}
/* ---------------------------------------------------------------- Form fields */
export function Field({ label, error, description, children, id, required }) {
  const auto = useId();
  const fid = id ?? auto;
  const descId = description ? `${fid}-desc` : undefined;
  const errId = error ? `${fid}-err` : undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fid} className="body-5 text-text">
        {label}
        {required ? <span className="text-danger"> *</span> : null}
      </label>
      {children({ id: fid, describedBy: [descId, errId].filter(Boolean).join(" ") || undefined, invalid: !!error })}
      {description ? (
        <p id={descId} className="caption-5 text-muted">
          {description}
        </p>
      ) : null}
      {error ? (
        <p id={errId} className="caption-4 text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
const inputCls =
  "w-full rounded-xl border border-border bg-surface px-3 py-2 body-6 text-text placeholder:text-muted transition-[border-color,box-shadow] duration-300 focus:border-gold focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--gold)_18%,transparent)] disabled:opacity-60 aria-[invalid=true]:border-danger";
export const Input = forwardRef(function Input({ className, ...p }, ref) {
  return <input ref={ref} {...p} className={cx(inputCls, className)} />;
});
export const Textarea = forwardRef(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} rows={p.rows ?? 4} {...p} className={cx(inputCls, className)} />;
});
export const Select = forwardRef(function Select({ options, placeholder, className, ...p }, ref) {
  return (
    <select ref={ref} {...p} className={cx(inputCls, "pr-8", className)}>
      {placeholder ? <option value="">{placeholder}</option> : null}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
});
export function Checkbox({ label, ...p }) {
  return (
    <label className="flex cursor-pointer items-start gap-2 body-6">
      <input type="checkbox" {...p} className="checkbox mt-1 h-4 w-4" />
      <span>{label}</span>
    </label>
  );
}
export function PasswordInput(props) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={show ? "text" : "password"} className="pr-12" />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? "Hide password" : "Show password"}
        className="absolute right-1 top-1 inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-hover"
      >
        {show ? <Ph.EyeSlash size={20} /> : <Ph.Eye size={20} />}
      </button>
    </div>
  );
}
/* ---------------------------------------------------------------- Surfaces */
export function Card({ title, actions, children, className, padded = true }) {
  return (
    <section className={cx("card", padded && "p-4", className)}>
      {title || actions ? (
        <div className={cx("mb-3 flex items-center justify-between gap-3", !padded && "px-4 pt-4")}>
          {title ? <h2 className="title-2">{title}</h2> : <span />}
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}
export function PageHeader({ title, description, actions, badge }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="heading-4">{title}</h1>
          {badge}
        </div>
        {description ? <p className="body-6 text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
/* ---------------------------------------------------------------- Chips */
const toneCls = {
  muted: "tone-muted",
  info: "tone-info",
  accent: "tone-accent",
  warning: "tone-warning",
  success: "tone-success",
  danger: "tone-danger",
  ai: "tone-ai",
};
export function Chip({ tone = "muted", icon, children, className }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 caption-4",
        toneCls[tone],
        className,
      )}
    >
      {icon}
      {children}
    </span>
  );
}
const STATUS_ICON = {
  muted: <Ph.Circle size={12} weight="bold" />,
  info: <Ph.Info size={12} weight="bold" />,
  accent: <Ph.CalendarCheck size={12} weight="bold" />,
  warning: <Ph.Truck size={12} weight="bold" />,
  success: <Ph.CheckCircle size={12} weight="bold" />,
  danger: <Ph.WarningCircle size={12} weight="bold" />,
};
/** Status chips always pair icon and text, never colour alone (10 §4). */
export function StatusChip({ status }) {
  if (!status) return <Chip>—</Chip>;
  if (status in PARCEL_STATUS_LABEL) {
    const tone = PARCEL_STATUS_TONE[status];
    return (
      <Chip tone={tone} icon={STATUS_ICON[tone]}>
        {PARCEL_STATUS_LABEL[status]}
      </Chip>
    );
  }
  if (status in RETURN_STATUS_LABEL) {
    const tone = ["HANDED_TO_PARTNER", "PICKED_UP", "RECEIVED_AT_HUB"].includes(status)
      ? "success"
      : status === "PICKUP_FAILED" || status === "CANCELLED"
        ? "danger"
        : "info";
    return (
      <Chip tone={tone} icon={STATUS_ICON[tone]}>
        {RETURN_STATUS_LABEL[status]}
      </Chip>
    );
  }
  const tone = [
    "ACTIVE",
    "OPEN",
    "MATCHED",
    "DELIVERED",
    "OK",
    "RESOLVED",
    "PAID",
    "CHAMPION",
    "PRESENT",
    "APPROVED",
  ].includes(status)
    ? "success"
    : [
          "PAUSED",
          "HELD",
          "PENDING",
          "PROPOSED",
          "LATE",
          "SENT",
          "RUNNING",
          "IN_PROGRESS",
          "ESCALATED",
          "FAILED_RETRY",
        ].includes(status)
      ? "warning"
      : ["DEACTIVATED", "FAILED", "DEAD", "MISMATCH", "ABSENT", "REJECTED", "CRITICAL", "HIGH", "LOCKED"].includes(
            status,
          )
        ? "danger"
        : ["PLANNED", "DRAFT", "CLOSED", "RETIRED", "DISCARDED"].includes(status)
          ? "muted"
          : "info";
  return (
    <Chip tone={tone} icon={STATUS_ICON[tone]}>
      {status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, " ")}
    </Chip>
  );
}
export function WindowBadge({ window, showLabel = true }) {
  if (!window || !(window in WINDOWS)) return <span className="caption-5 text-muted">No window</span>;
  const w = WINDOWS[window];
  return (
    <span className="inline-flex items-center gap-1 caption-4">
      <span className="h-2 w-2 rounded-full" style={{ background: w.color }} aria-hidden />
      <span className="font-mono">{w.id}</span>
      {showLabel ? <span className="text-muted">{w.label}</span> : null}
    </span>
  );
}
export function AiChip({ label = "AI" }) {
  return (
    <Chip tone="ai" icon={<Ph.Sparkle size={12} weight="bold" />}>
      {label}
    </Chip>
  );
}
/* ---------------------------------------------------------------- Data display */
export function Mono({ children, className }) {
  return <span className={cx("font-mono tabular-nums", className)}>{children}</span>;
}
/** IDs in Geist Mono with a copy button (03 §9). */
export function Id({ value, className }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="text-muted">—</span>;
  return (
    <span className={cx("inline-flex items-center gap-1", className)}>
      <span className="whitespace-nowrap font-mono body-6">{value}</span>
      <button
        type="button"
        aria-label={`Copy ${value}`}
        onClick={(e) => {
          e.stopPropagation();
          void navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="inline-flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-surface-hover"
      >
        {copied ? <Ph.Check size={14} /> : <Ph.Copy size={14} />}
      </button>
    </span>
  );
}
export function Skeleton({ className }) {
  return <div className={cx("skeleton", className)} aria-hidden />;
}
export function PageSkeleton({ rows = 6 }) {
  return (
    <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-60" />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10" />
      ))}
    </div>
  );
}
export function EmptyState({ icon, title, text, action }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border p-10 text-center">
      <div className="text-muted">{icon ?? <Ph.Package size={40} />}</div>
      <h3 className="title-2">{title}</h3>
      <p className="body-6 max-w-hero text-muted">{text}</p>
      {action}
    </div>
  );
}
export function ErrorState({ error, onRetry }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger p-4"
    >
      <div className="flex items-center gap-2 text-danger">
        <Ph.WarningCircle size={20} />
        <span className="body-5">{error?.message ?? "Something went wrong."}</span>
      </div>
      {onRetry ? (
        <Button variant="secondary" size="sm" onClick={onRetry} icon={<Ph.ArrowClockwise size={16} />}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
/** Loading (skeleton), error (inline with retry), empty and success states for every query (03 intro). */
export function QueryState({ q, empty, children, skeleton, isEmpty }) {
  if (q.isLoading) return <>{skeleton ?? <PageSkeleton />}</>;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data === undefined) return null;
  if (empty && isEmpty?.(q.data)) return <>{empty}</>;
  return <>{children(q.data)}</>;
}
export function KpiTile({ label, value, delta, deltaTone, hint, spark, basis }) {
  return (
    <div className="card flex flex-col gap-2 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="kicker">{label}</span>
        {basis ? (
          <Chip tone={basis === "ESTIMATE" ? "warning" : "muted"}>{basis === "ESTIMATE" ? "Estimate" : "Actual"}</Chip>
        ) : null}
      </div>
      <div className="heading-4 tabular-nums">{value}</div>
      <div className="flex items-center justify-between gap-2">
        {delta ? (
          <Chip tone={deltaTone ?? "muted"}>{delta}</Chip>
        ) : (
          <span className="caption-5 text-muted">{hint}</span>
        )}
        {spark && spark.length > 1 ? <Sparkline values={spark} /> : null}
      </div>
    </div>
  );
}
export function Sparkline({ values, width = 80, height = 24 }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * width},${height - ((v - min) / (max - min || 1)) * height}`)
    .join(" ");
  return (
    <svg width={width} height={height} aria-hidden className="text-accent">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth={1.5} />
    </svg>
  );
}
export function Progress({ value, max, tone = "accent", label }) {
  const p = max ? Math.min(100, (value / max) * 100) : 0;
  const color = {
    accent: "bg-accent",
    success: "bg-success",
    warning: "bg-warning",
    danger: "bg-danger",
    info: "bg-info",
    muted: "bg-muted",
  }[tone];
  return (
    <div
      className="flex flex-col gap-1"
      role="progressbar"
      aria-valuenow={Math.round(p)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <div className="h-2 w-full overflow-hidden rounded-full bg-surface-hover">
        <div className={cx("bar h-2 rounded-full", color)} style={{ width: `${p}%` }} />
      </div>
    </div>
  );
}
export function Timeline({ items }) {
  return (
    <ol className="relative flex flex-col gap-4 border-l border-border pl-4">
      {items.map((it, i) => (
        <li key={i} className="relative">
          <span
            className={cx(
              "absolute -left-6 top-1 h-3 w-3 rounded-full border-2 border-surface",
              {
                muted: "bg-muted",
                info: "bg-info",
                accent: "bg-accent",
                warning: "bg-warning",
                success: "bg-success",
                danger: "bg-danger",
              }[it.tone ?? "accent"],
            )}
            aria-hidden
          />
          <div className="body-5">{it.title}</div>
          {it.text ? <div className="caption-5 text-muted">{it.text}</div> : null}
          {it.at ? (
            <time className="caption-5 font-mono text-muted">
              {new Date(it.at).toLocaleString("en-IN", {
                timeZone: "Asia/Kolkata",
                day: "numeric",
                month: "short",
                hour: "numeric",
                minute: "2-digit",
              })}
            </time>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
export function DefinitionList({ items }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k} className="flex flex-col gap-0.5">
          <dt className="caption-4 text-muted">{k}</dt>
          <dd className="body-6">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
export { Ph };
