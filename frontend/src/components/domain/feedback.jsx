/** Star ratings and the customer feedback dashboard for managers and admins. */
import { useState } from "react";
import { useApi } from "@/lib/auth.jsx";
import { when } from "@/lib/format.js";
import {
  Card,
  Chip,
  EmptyState,
  ErrorState,
  KpiTile,
  PageSkeleton,
  Ph,
  Select,
  Sparkline,
  cx,
} from "../ui/primitives.jsx";

/** Five stars. Read only when onChange is missing. */
export function Stars({ value = 0, onChange, size = 24, label }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  const names = ["Very poor", "Poor", "Okay", "Good", "Excellent"];
  if (!onChange)
    return (
      <span className="inline-flex items-center gap-0.5" aria-label={`${value} of 5 stars`} role="img">
        {[1, 2, 3, 4, 5].map((n) => (
          <Ph.Star
            key={n}
            size={size}
            weight={n <= Math.round(value) ? "fill" : "regular"}
            className={n <= Math.round(value) ? "text-gold" : "text-muted"}
          />
        ))}
      </span>
    );
  return (
    <span
      className="inline-flex items-center gap-1"
      role="radiogroup"
      aria-label={label}
      onMouseLeave={() => setHover(0)}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? "s" : ""}, ${names[n - 1]}`}
          onMouseEnter={() => setHover(n)}
          onClick={() => onChange(n)}
          className="press rounded-md p-0.5"
        >
          <Ph.Star
            size={size}
            weight={n <= shown ? "fill" : "regular"}
            className={n <= shown ? "text-gold" : "text-muted"}
          />
        </button>
      ))}
      <span className="ml-2 caption-4 text-muted">{shown ? names[shown - 1] : ""}</span>
    </span>
  );
}

const fmt = (v) => (v === null || v === undefined ? "—" : v.toFixed(1));

/** Managers see their branch; admins pick a branch or see all. */
export function FeedbackDashboard({ admin = false }) {
  const [days, setDays] = useState("30");
  const [branch, setBranch] = useState("");
  const branches = useApi(admin ? "/branches" : null);
  const q = useApi(`/feedback/summary?days=${days}${branch ? `&branchId=${branch}` : ""}`);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-2">
        <Select
          style={{ width: "12rem" }}
          aria-label="Period"
          value={days}
          onChange={(e) => setDays(e.target.value)}
          options={[
            { value: "7", label: "Last 7 days" },
            { value: "30", label: "Last 30 days" },
            { value: "90", label: "Last 90 days" },
          ]}
        />
        {admin ? (
          <Select
            style={{ width: "16rem" }}
            aria-label="Branch"
            placeholder="All branches"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            options={(branches.data?.items ?? [])
              .filter((b) => b.status === "ACTIVE")
              .map((b) => ({ value: b.code, label: `${b.city} (${b.code})` }))}
          />
        ) : null}
      </div>
      {!d.responses ? (
        <EmptyState
          icon={<Ph.Star size={32} />}
          title="No ratings yet"
          text="Customers get a feedback link after each delivery. Ratings appear here."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <KpiTile
              label="Overall"
              value={`${fmt(d.averages.overall)} / 5`}
              hint={<Stars value={d.averages.overall ?? 0} size={14} />}
            />
            <KpiTile label="Ratings" value={d.responses} hint={`From ${d.requested} deliveries`} />
            <KpiTile
              label="Response rate"
              value={d.responseRate === null ? "—" : `${Math.round(d.responseRate * 100)}%`}
              hint="Of customers asked"
            />
            <KpiTile
              label="On time (stars)"
              value={`${fmt(d.averages.onTime)} / 5`}
              hint="Arrived inside the window"
              spark={d.byDay.map((x) => x.overall ?? 0)}
            />
          </div>
          <div className="grid gap-6 xl:grid-cols-2">
            <Card title="By question">
              <ul className="flex flex-col gap-3">
                {d.questions.map((qn) => (
                  <li key={qn.key} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-3">
                      <span className="body-6">{qn.label}</span>
                      <span className="mono-data">{fmt(d.averages[qn.key])}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-surface-hover">
                      <div
                        className="bar h-full rounded-full bg-gold"
                        style={{ width: `${((d.averages[qn.key] ?? 0) / 5) * 100}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title="Overall rating by day">
              {d.byDay.length > 1 ? (
                <div className="flex flex-col gap-2">
                  <Sparkline values={d.byDay.map((x) => x.overall ?? 0)} width={520} height={90} />
                  <p className="caption-5 text-muted">
                    {d.byDay[0].date} to {d.byDay[d.byDay.length - 1].date}, average per day (1 to 5 stars)
                  </p>
                </div>
              ) : (
                <p className="body-6 text-muted">Not enough days yet.</p>
              )}
              {d.byBranch.length ? (
                <ul className="mt-4 flex flex-col gap-1">
                  {d.byBranch.map((b) => (
                    <li key={b.branch} className="flex items-center justify-between body-6">
                      <span>
                        {b.city} <span className="caption-5 text-muted">{b.branch}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <Stars value={b.overall ?? 0} size={14} />
                        <span className="mono-data">{fmt(b.overall)}</span>
                        <span className="caption-5 text-muted">{b.responses}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </Card>
          </div>
          <Card title="Agents" padded={false}>
            <div className="overflow-auto">
              <table className="w-full min-w-[48rem] text-left">
                <thead className="caption-3 text-muted">
                  <tr>
                    <th className="px-4 py-3">Agent</th>
                    <th className="px-4 py-3">Overall</th>
                    {d.questions
                      .filter((x) => x.key !== "overall")
                      .map((x) => (
                        <th key={x.key} className="px-4 py-3">
                          {{ onTime: "On time", courtesy: "Polite", condition: "Condition", updates: "Updates" }[x.key]}
                        </th>
                      ))}
                    <th className="px-4 py-3">Ratings</th>
                  </tr>
                </thead>
                <tbody>
                  {d.byAgent.map((a) => (
                    <tr key={a.agentId} className="border-t border-border body-6">
                      <td className="px-4 py-2">
                        <span className="title-4">{a.name}</span>
                        <span className="caption-5 block text-muted">{a.code}</span>
                      </td>
                      <td className="px-4 py-2">
                        <span className="flex items-center gap-2">
                          <Stars value={a.overall ?? 0} size={14} />
                          <span className={cx("mono-data", (a.overall ?? 5) < 3.5 && "text-warning")}>
                            {fmt(a.overall)}
                          </span>
                        </span>
                      </td>
                      <td className="px-4 py-2 mono-data">{fmt(a.onTime)}</td>
                      <td className="px-4 py-2 mono-data">{fmt(a.courtesy)}</td>
                      <td className="px-4 py-2 mono-data">{fmt(a.condition)}</td>
                      <td className="px-4 py-2 mono-data">{fmt(a.updates)}</td>
                      <td className="px-4 py-2 mono-data">{a.responses}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          {d.comments.length ? (
            <Card title="Recent comments">
              <ul className="flex flex-col gap-3">
                {d.comments.map((c, i) => (
                  <li key={i} className="flex flex-col gap-1 border-b border-border pb-2 last:border-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <Stars value={c.overall ?? 0} size={14} />
                      <Chip>{c.agent}</Chip>
                      <span className="caption-5 text-muted">
                        {c.parcelCode} · {when(c.at)}
                      </span>
                    </span>
                    <span className="body-6">“{c.comment}”</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
