/**
 * Sorting and filtering a list table by its column headers (the inspections lists). A click on a header sorts by that column (A to Z, or
 * oldest first), a second click the other way, a third goes back to the list's own order. Each column's filter narrows the rows: words the
 * cell contains, a choice of the values the column has, or a range of days. All of it on the rows already on the page -- nothing is asked
 * of the server.
 */

export type SortDir = "asc" | "desc";
export interface TableSort {
  key: string;
  dir: SortDir;
}

export type ColumnFilter =
  | { kind: "text"; text: string }
  | { kind: "choice"; values: string[] }
  /** Days as YYYY-MM-DD, both included; either end may be left open. */
  | { kind: "dates"; from?: string; to?: string };

export interface TableColumn<T> {
  key: string;
  label: string;
  /** The column as text: what a "contains" filter searches, what a choice list offers, and what the column sorts by. */
  text?: (row: T) => string;
  /** The column's date (ISO): sorted, and filtered by day, as a date. */
  date?: (row: T) => string | null | undefined;
  /** Sorts by this instead of the text (a status in its working order, say); a choice list is offered in this order too. */
  rank?: (row: T) => number;
  /** How the column can be filtered; none: it cannot. */
  filter?: "text" | "choice" | "dates";
}

export interface TableQuery {
  sort: TableSort | null;
  filters: Record<string, ColumnFilter | undefined>;
}

export const EMPTY_QUERY: TableQuery = { sort: null, filters: {} };

/** What a click on a column's header does: A to Z, then Z to A, then back to the list's own order. Another column starts at A to Z. */
export function nextSort(current: TableSort | null, key: string): TableSort | null {
  if (!current || current.key !== key) return { key, dir: "asc" };
  return current.dir === "asc" ? { key, dir: "desc" } : null;
}

/** True when the filter narrows anything (an empty text, no box ticked or no day given does not). */
export function isFilterSet(f: ColumnFilter | undefined): f is ColumnFilter {
  if (!f) return false;
  if (f.kind === "text") return f.text.trim() !== "";
  if (f.kind === "choice") return f.values.length > 0;
  return !!(f.from || f.to);
}

/** How many columns are filtered. */
export const activeFilterCount = (q: TableQuery): number => Object.values(q.filters).filter(isFilterSet).length;

/** The day an ISO date-time falls on where the page is used, as YYYY-MM-DD (null for none). */
export function localDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const folded = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Whether a row passes one column's filter. A text filter needs every word typed, in any order and case. */
export function matchesFilter<T>(row: T, column: TableColumn<T>, f: ColumnFilter | undefined): boolean {
  if (!isFilterSet(f)) return true;
  if (f.kind === "text") {
    const text = folded(column.text?.(row) ?? "");
    return folded(f.text).split(/\s+/).filter(Boolean).every((w) => text.includes(w));
  }
  if (f.kind === "choice") return f.values.includes(column.text?.(row) ?? "");
  const day = localDay(column.date?.(row));
  if (!day) return false;
  return (!f.from || day >= f.from) && (!f.to || day <= f.to);
}

const compareText = (a: string, b: string) => a.localeCompare(b, "en-AU", { numeric: true, sensitivity: "base" });

/**
 * The rows that pass every column's filter, sorted as asked. Rows with nothing in the sorted column go last either way; rows that sort the
 * same keep the list's own order. A filter or sort of a column the table does not have is ignored.
 */
export function applyTableQuery<T>(rows: readonly T[], columns: readonly TableColumn<T>[], query: TableQuery): T[] {
  const byKey = new Map(columns.map((c) => [c.key, c] as const));
  const kept = rows.filter((row) =>
    Object.entries(query.filters).every(([key, f]) => {
      const column = byKey.get(key);
      return !column || matchesFilter(row, column, f);
    }),
  );
  const column = query.sort ? byKey.get(query.sort.key) : undefined;
  if (!query.sort || !column) return kept;
  const sign = query.sort.dir === "asc" ? 1 : -1;
  const valueOf = (row: T): number | string | null => {
    if (column.rank) return column.rank(row);
    if (column.date) {
      const iso = column.date(row);
      const t = iso ? Date.parse(iso) : NaN;
      return Number.isNaN(t) ? null : t;
    }
    const s = (column.text?.(row) ?? "").trim();
    return s === "" ? null : s;
  };
  return kept
    .map((row, i) => ({ row, i, v: valueOf(row) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? a.i - b.i : a.v === null ? 1 : -1;
      const c = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : compareText(String(a.v), String(b.v));
      return c !== 0 ? c * sign : a.i - b.i;
    })
    .map((x) => x.row);
}

/** The values a choice filter offers: each value the column has, with how many rows have it, A to Z (or in the column's own order). */
export function choicesOf<T>(rows: readonly T[], column: TableColumn<T>): { value: string; count: number }[] {
  const seen = new Map<string, { count: number; rank: number }>();
  for (const row of rows) {
    const value = column.text?.(row) ?? "";
    const known = seen.get(value);
    if (known) known.count++;
    else seen.set(value, { count: 1, rank: column.rank?.(row) ?? 0 });
  }
  return [...seen]
    .sort(([a, x], [b, y]) => x.rank - y.rank || compareText(a, b))
    .map(([value, { count }]) => ({ value, count }));
}

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** A sort and filters read back from storage; anything not in the expected shape is dropped. */
export function parseTableQuery(json: string | null | undefined): TableQuery {
  let v: unknown;
  try {
    v = JSON.parse(json ?? "null");
  } catch {
    return EMPTY_QUERY;
  }
  if (!v || typeof v !== "object") return EMPTY_QUERY;
  const raw = v as { sort?: { key?: unknown; dir?: unknown } | null; filters?: Record<string, unknown> };
  const dir = raw.sort?.dir;
  const sort: TableSort | null = raw.sort && typeof raw.sort.key === "string" && (dir === "asc" || dir === "desc") ? { key: raw.sort.key, dir } : null;
  const filters: Record<string, ColumnFilter> = {};
  for (const [key, f] of Object.entries(raw.filters && typeof raw.filters === "object" ? raw.filters : {})) {
    if (!f || typeof f !== "object") continue;
    const g = f as { kind?: unknown; text?: unknown; values?: unknown; from?: unknown; to?: unknown };
    if (g.kind === "text" && typeof g.text === "string") filters[key] = { kind: "text", text: g.text };
    else if (g.kind === "choice" && Array.isArray(g.values)) filters[key] = { kind: "choice", values: g.values.filter((x): x is string => typeof x === "string") };
    else if (g.kind === "dates") filters[key] = { kind: "dates", ...(isDay(g.from) ? { from: g.from } : {}), ...(isDay(g.to) ? { to: g.to } : {}) };
  }
  return { sort, filters };
}
