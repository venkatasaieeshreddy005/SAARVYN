import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth } from "@/lib/auth.jsx";
import { addDays, day, istToday } from "@/lib/format.js";
import { DataTable, col } from "../ui/data-table.jsx";
import { Drawer, useToast } from "../ui/overlays.jsx";
import {
  AiChip,
  Button,
  Card,
  DefinitionList,
  ErrorState,
  Field,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
  Select,
} from "../ui/primitives.jsx";
/** Reports archive (03 §2 reports, §3 reports): AI-25 daily branch reports and company weekly report, downloads. */
export function ReportsView({ branchScoped }) {
  const { me } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(null);
  const [gen, setGen] = useState({
    branchId: me?.viewAs?.code ?? me?.user.branchCode ?? "HYD-001",
    date: addDays(istToday(), -1),
  });
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(0);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Reports"
        description="Daily branch reports written by AI-25 every night from the day's numbers, plus the weekly company report."
      />
      <Card title="Generate a report">
        <div className="flex flex-wrap items-end gap-2">
          {!branchScoped ? (
            <Field label="Branch">
              {(f) => (
                <Select
                  id={f.id}
                  value={gen.branchId}
                  onChange={(e) => setGen({ ...gen, branchId: e.target.value })}
                  options={[
                    { value: "HYD-001", label: "Hyderabad" },
                    { value: "BLR-001", label: "Bengaluru" },
                  ]}
                />
              )}
            </Field>
          ) : null}
          <Field label="Date">
            {(f) => (
              <Input
                id={f.id}
                type="date"
                max={istToday()}
                value={gen.date}
                onChange={(e) => setGen({ ...gen, date: e.target.value })}
              />
            )}
          </Field>
          <Button
            loading={busy}
            icon={<Ph.Sparkle size={16} />}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api(
                  `/reports/generate?${branchScoped ? "" : `branchId=${gen.branchId}&`}date=${gen.date}`,
                  { method: "POST" },
                );
                toast("Report ready.");
                setKey((k) => k + 1);
                setOpen(r._id);
              } catch (e) {
                toast(e.message, "danger");
              } finally {
                setBusy(false);
              }
            }}
          >
            Generate
          </Button>
        </div>
      </Card>
      <DataTable
        key={key}
        endpoint="/reports"
        serverSearch={false}
        filters={
          branchScoped
            ? undefined
            : [
                {
                  key: "kind",
                  label: "Kind",
                  options: [
                    { value: "DAILY_BRANCH", label: "Daily branch" },
                    { value: "WEEKLY_COMPANY", label: "Weekly company" },
                  ],
                },
              ]
        }
        onRowClick={(r) => setOpen(r._id)}
        columns={[
          col("date", "Date", (r) => <span className="mono-data">{r.date}</span>),
          col("title", "Title"),
          col("aiSummary", "Summary", (r) => (
            <span className="caption-5 text-muted">{r.aiSummary?.slice(0, 120) ?? "—"}</span>
          )),
        ]}
        empty={{
          title: "No reports yet",
          text: "Reports are written at 23:00 every night. Generate one now for any past day.",
        }}
      />
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title="Report" width="max-w-3xl">
        {open ? <ReportDetail id={open} /> : null}
      </Drawer>
    </div>
  );
}
function ReportDetail({ id }) {
  const q = useApi(`/reports/${id}`);
  if (q.isLoading) return <PageSkeleton rows={5} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data;
  const sections = Array.isArray(r.sections) ? r.sections : [];
  const download = () => {
    const blob = new Blob([`${r.title}\n\n${r.text}`], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${r.title.replace(/\s+/g, "-")}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <article className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="heading-5">{r.title}</h2>
        <Button variant="secondary" size="sm" icon={<Ph.DownloadSimple size={16} />} onClick={download}>
          Download
        </Button>
      </div>
      <p className="caption-4 text-muted">{day(r.date)}</p>
      {r.aiSummary ? (
        <Card>
          <div className="mb-2 flex items-center gap-2">
            <AiChip label="AI-25" /> <span className="title-4">Summary</span>
          </div>
          <p className="body-6">{r.aiSummary}</p>
        </Card>
      ) : null}
      {r.kpis ? (
        <DefinitionList
          items={Object.entries(r.kpis).map(([k, v]) => [
            k
              .replace(/([A-Z])/g, " $1")
              .toLowerCase()
              .replace(/^\w/, (c) => c.toUpperCase()),
            typeof v === "number" && v < 1 && v > 0 ? `${(v * 100).toFixed(1)}%` : String(v),
          ])}
        />
      ) : null}
      {sections.map((s, i) => (
        <section key={i} className="flex flex-col gap-1">
          <h3 className="title-3">{s.heading ?? s.title}</h3>
          {s.body || s.text ? <p className="body-6">{s.body ?? s.text}</p> : null}
          {s.bullets?.length ? (
            <ul className="list-disc pl-6 body-6">
              {s.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}
      {!sections.length && r.text ? <p className="whitespace-pre-wrap body-6">{r.text}</p> : null}
    </article>
  );
}
