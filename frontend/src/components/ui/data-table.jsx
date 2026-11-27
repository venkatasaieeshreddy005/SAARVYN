import { flexRender, getCoreRowModel, getSortedRowModel, useReactTable } from "@tanstack/react-table";
import { useMemo, useState } from "react";
import { useApi } from "@/lib/auth.jsx";
import { openFile } from "@/lib/api.js";
import { Button, EmptyState, ErrorState, Input, Ph, Select, Skeleton, cx } from "./primitives.jsx";
const EMPTY = [];
function toCsv(rows, cols) {
  const cell = (v) => {
    const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = cols.map((c) => cell(c.header)).join(",");
  const body = rows.map((r) =>
    cols.map((c) => cell("accessorKey" in c && c.accessorKey ? r[c.accessorKey] : "")).join(","),
  );
  return [head, ...body].join("\n");
}
/**
 * DataTable (10 §7): search, filters, sort, column visibility, pagination 25/50/100, CSV export where the role may
 * export, row click. Either `rows` (client side) or `endpoint` (server side, paginated by the API).
 */
export function DataTable({
  columns,
  rows,
  endpoint,
  filters,
  searchPlaceholder = "Search",
  onRowClick,
  exportName,
  exportEndpoint,
  empty,
  toolbar,
  dense = true,
  rowKey,
  serverSearch = true,
}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [sorting, setSorting] = useState([]);
  const [visibility, setVisibility] = useState({});
  const [filterValues, setFilterValues] = useState({});
  const [showCols, setShowCols] = useState(false);
  const url = useMemo(() => {
    if (!endpoint) return null;
    const u = new URLSearchParams();
    u.set("page", String(page));
    u.set("pageSize", String(pageSize));
    if (query && serverSearch) u.set("q", query);
    if (sorting[0]) u.set("sort", `${sorting[0].desc ? "-" : ""}${sorting[0].id}`);
    for (const [k, v] of Object.entries(filterValues)) if (v) u.set(k, v);
    return `${endpoint}${endpoint.includes("?") ? "&" : "?"}${u.toString()}`;
  }, [endpoint, page, pageSize, query, sorting, filterValues, serverSearch]);
  const remote = useApi(url);
  const local = useMemo(() => {
    if (!rows) return [];
    let r = rows;
    if (query) {
      const s = query.toLowerCase();
      r = r.filter((x) => JSON.stringify(x).toLowerCase().includes(s));
    }
    for (const [k, v] of Object.entries(filterValues)) if (v) r = r.filter((x) => String(x[k] ?? "") === v);
    return r;
  }, [rows, query, filterValues]);
  // Stable references: a new data array on every render makes TanStack recompute rows and reset state in a loop.
  const remoteItems = remote.data?.items;
  const data = useMemo(
    () => (rows ? local.slice((page - 1) * pageSize, page * pageSize) : (remoteItems ?? EMPTY)),
    [rows, local, page, pageSize, remoteItems],
  );
  const total = rows ? local.length : (remote.data?.total ?? 0);
  const table = useReactTable({
    data,
    columns,
    state: { sorting, columnVisibility: visibility },
    onSortingChange: (s) => {
      setSorting(s);
      setPage(1);
    },
    onColumnVisibilityChange: setVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: rows ? getSortedRowModel() : undefined,
    manualSorting: !rows,
    // Paging is handled here, not by TanStack, so its auto resets must stay off.
    autoResetAll: false,
  });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const loading = !rows && remote.isLoading;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="flex min-w-60 flex-1 items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q);
            setPage(1);
          }}
          role="search"
        >
          <label className="sr-only" htmlFor={`dt-search-${endpoint ?? "local"}`}>
            {searchPlaceholder}
          </label>
          <Input
            id={`dt-search-${endpoint ?? "local"}`}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={searchPlaceholder}
            className="max-w-sm"
          />
          <Button type="submit" variant="secondary" size="sm" icon={<Ph.MagnifyingGlass size={16} />}>
            Search
          </Button>
        </form>
        {filters?.map((f) => (
          <div key={f.key}>
            <label className="sr-only" htmlFor={`f-${f.key}`}>
              {f.label}
            </label>
            <Select
              id={`f-${f.key}`}
              value={filterValues[f.key] ?? ""}
              onChange={(e) => {
                setFilterValues((x) => ({ ...x, [f.key]: e.target.value }));
                setPage(1);
              }}
              placeholder={`All ${f.label.toLowerCase()}`}
              options={f.options}
              className="w-auto"
            />
          </div>
        ))}
        <div className="relative">
          <Button
            variant="ghost"
            size="sm"
            icon={<Ph.Columns size={16} />}
            onClick={() => setShowCols((s) => !s)}
            aria-expanded={showCols}
          >
            Columns
          </Button>
          {showCols ? (
            <div className="absolute right-0 z-20 mt-1 flex w-60 flex-col gap-1 rounded-xl border border-border bg-surface-raised p-2">
              {table.getAllLeafColumns().map((c) => (
                <label
                  key={c.id}
                  className="flex items-center gap-2 rounded-lg px-2 py-1 body-6 hover:bg-surface-hover"
                >
                  <input
                    type="checkbox"
                    className="checkbox"
                    checked={c.getIsVisible()}
                    onChange={c.getToggleVisibilityHandler()}
                  />
                  {c.columnDef.header}
                </label>
              ))}
            </div>
          ) : null}
        </div>
        {exportName ? (
          <Button
            variant="secondary"
            size="sm"
            icon={<Ph.DownloadSimple size={16} />}
            onClick={() => {
              if (exportEndpoint) return void openFile(exportEndpoint, `${exportName}.csv`);
              const blob = new Blob([toCsv(rows ? local : data, columns)], { type: "text/csv" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = `${exportName}.csv`;
              a.click();
            }}
          >
            Export CSV
          </Button>
        ) : null}
        {toolbar}
      </div>

      {remote.error && !rows ? (
        <ErrorState error={remote.error} onRetry={() => void remote.refetch()} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border" tabIndex={0} role="region" aria-label="Table">
          <table className="w-full border-collapse">
            <thead className="bg-bg-subtle">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((h) => (
                    <th key={h.id} scope="col" className="whitespace-nowrap px-3 py-2 text-left caption-3 text-muted">
                      {h.column.getCanSort() ? (
                        <button
                          className="inline-flex items-center gap-1 hover:text-text"
                          onClick={h.column.getToggleSortingHandler()}
                        >
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {h.column.getIsSorted() === "asc" ? (
                            <Ph.CaretUp size={12} />
                          ) : h.column.getIsSorted() === "desc" ? (
                            <Ph.CaretDown size={12} />
                          ) : (
                            <Ph.CaretUpDown size={12} />
                          )}
                        </button>
                      ) : (
                        flexRender(h.column.columnDef.header, h.getContext())
                      )}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {loading
                ? Array.from({ length: 8 }, (_, i) => (
                    <tr key={i} className="border-t border-border">
                      {columns.map((c) => (
                        <td key={c.id} className="px-3 py-2">
                          <Skeleton className="h-4" />
                        </td>
                      ))}
                    </tr>
                  ))
                : table.getRowModel().rows.map((r) => (
                    <tr
                      key={rowKey ? rowKey(r.original) : (r.original.id ?? r.original._id ?? r.id)}
                      onClick={onRowClick ? () => onRowClick(r.original) : undefined}
                      onKeyDown={onRowClick ? (e) => e.key === "Enter" && onRowClick(r.original) : undefined}
                      tabIndex={onRowClick ? 0 : undefined}
                      className={cx(
                        "border-t border-border transition-colors duration-300",
                        dense ? "h-10" : "h-12",
                        onRowClick && "cursor-pointer hover:bg-surface-hover",
                      )}
                    >
                      {r.getVisibleCells().map((c) => (
                        <td key={c.id} className="whitespace-nowrap px-3 py-2 body-6">
                          {flexRender(c.column.columnDef.cell, c.getContext())}
                        </td>
                      ))}
                    </tr>
                  ))}
            </tbody>
          </table>
          {!loading && total === 0 ? (
            <div className="p-4">
              {empty ? (
                <EmptyState title={empty.title} text={empty.text} action={empty.action} />
              ) : (
                <EmptyState title="Nothing here yet" text="Records appear here as soon as they exist." />
              )}
            </div>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="caption-5 text-muted">
          {total ? `${(page - 1) * pageSize + 1} to ${Math.min(page * pageSize, total)} of ${total}` : "0 rows"}
        </span>
        <div className="flex items-center gap-2">
          <label className="caption-5 text-muted" htmlFor={`ps-${endpoint ?? "local"}`}>
            Rows per page
          </label>
          <Select
            id={`ps-${endpoint ?? "local"}`}
            value={String(pageSize)}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            options={[25, 50, 100].map((n) => ({ value: String(n), label: String(n) }))}
            className="w-auto py-1"
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            aria-label="Previous page"
            icon={<Ph.CaretLeft size={16} />}
            disabledReason="This is the first page"
          />
          <span className="caption-4 font-mono">
            {page} / {pages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= pages}
            onClick={() => setPage((p) => p + 1)}
            aria-label="Next page"
            icon={<Ph.CaretRight size={16} />}
            disabledReason="This is the last page"
          />
        </div>
      </div>
    </div>
  );
}
/** Small helper to declare columns tersely. */
export function col(id, header, cell, opts = {}) {
  return {
    id,
    header,
    accessorKey: id,
    enableSorting: opts.sort ?? false,
    cell: cell ? (c) => cell(c.row.original) : (c) => String(c.getValue() ?? "—"),
  };
}
