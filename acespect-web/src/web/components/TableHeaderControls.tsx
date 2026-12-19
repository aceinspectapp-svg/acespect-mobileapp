import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, ArrowUpDown, Filter } from "lucide-react";
import {
  activeFilterCount,
  applyTableQuery,
  choicesOf,
  EMPTY_QUERY,
  isFilterSet,
  nextSort,
  parseTableQuery,
  type ColumnFilter,
  type TableColumn,
  type TableQuery,
} from "../tableQuery";

/**
 * Sorting and filtering a list table by its headers (tableQuery.ts has the rules). The sort and filters are kept for the visit
 * (sessionStorage, per table), so coming back from an inspection finds the list as it was left.
 */
export function useTableQuery(storageKey: string) {
  const [query, setQuery] = useState<TableQuery>(() => {
    try {
      return parseTableQuery(sessionStorage.getItem(storageKey));
    } catch {
      return EMPTY_QUERY;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(query));
    } catch {
      // Storage not available (a private window): the list just starts unsorted next time.
    }
  }, [storageKey, query]);
  const filterCount = activeFilterCount(query);
  return {
    query,
    filterCount,
    /** True when the list is sorted or filtered by its headers. */
    changed: query.sort !== null || filterCount > 0,
    toggleSort: (key: string) => setQuery((q) => ({ ...q, sort: nextSort(q.sort, key) })),
    setFilter: (key: string, f: ColumnFilter | undefined) => setQuery((q) => ({ ...q, filters: { ...q.filters, [key]: f } })),
    clearAll: () => setQuery(EMPTY_QUERY),
  };
}
export type TableQueryState = ReturnType<typeof useTableQuery>;

/** One header cell's controls (TableCard draws them). */
export interface HeaderControl {
  label: string;
  /** Set for a column that sorts: which way it is sorted now (null: it is not). */
  sortDir?: "asc" | "desc" | null;
  onSort?: () => void;
  /** Whether the column's filter narrows the list now. */
  filterActive?: boolean;
  /** The column's filter, drawn in a panel under the header; none: the column has no filter. */
  filterPanel?: (close: () => void) => ReactNode;
}

/**
 * The controls of every column header, from the table's columns, its rows before the header filters (the page's own tabs and search
 * applied) and its sort and filters. A choice list offers the values of the rows the other columns' filters leave, with their counts.
 */
export function headerControls<T>(columns: readonly TableColumn<T>[], rows: readonly T[], table: TableQueryState): HeaderControl[] {
  return columns.map((column) => {
    const filter = table.query.filters[column.key];
    const sorts = !!(column.text || column.date || column.rank);
    const choiceRows = () => (column.filter === "choice" ? applyTableQuery(rows, columns, { sort: null, filters: { ...table.query.filters, [column.key]: undefined } }) : rows);
    return {
      label: column.label,
      ...(sorts ? { sortDir: table.query.sort?.key === column.key ? table.query.sort.dir : null, onSort: () => table.toggleSort(column.key) } : {}),
      filterActive: isFilterSet(filter),
      ...(column.filter
        ? {
            filterPanel: (close: () => void) => (
              <FilterPanel column={column} rows={choiceRows()} filter={filter} onChange={(f) => table.setFilter(column.key, f)} close={close} />
            ),
          }
        : {}),
    };
  });
}

const plainButton: CSSProperties = {
  font: "inherit",
  color: "inherit",
  letterSpacing: "inherit",
  textTransform: "inherit",
  background: "none",
  border: 0,
  padding: 0,
  margin: 0,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: "4px",
};

const TABLE_HEADER_STYLE: CSSProperties = { padding: "11px 16px", textAlign: "left", fontSize: "11px", fontWeight: 600, color: "#94a3b8", letterSpacing: "0.04em", textTransform: "uppercase", borderBottom: "1px solid #e5e7eb" };

/** A list table's header row (WebLayout's TableCard): plain headers, or with `controls` ones that sort and filter. */
export function TableHeaderRow({ headers, controls }: { headers: string[]; controls?: HeaderControl[] }) {
  return (
    <tr style={{ background: "#f8fafc" }}>
      {headers.map((h, i) => {
        const control = controls?.[i];
        return control && (control.onSort || control.filterPanel) ? (
          <HeaderCell key={`${h}-${i}`} control={control} style={TABLE_HEADER_STYLE} />
        ) : (
          <th key={`${h}-${i}`} style={TABLE_HEADER_STYLE}>
            {h}
          </th>
        );
      })}
    </tr>
  );
}

/** A header cell: the label sorts the column when clicked; the funnel beside it opens the column's filter. */
export function HeaderCell({ control, style }: { control: HeaderControl; style: CSSProperties }) {
  const [open, setOpen] = useState(false);
  const funnel = useRef<HTMLButtonElement>(null);
  const sorted = control.sortDir === "asc" || control.sortDir === "desc";
  const ariaSort = control.sortDir === "asc" ? "ascending" : control.sortDir === "desc" ? "descending" : control.onSort ? "none" : undefined;
  const highlighted = sorted || control.filterActive;
  return (
    <th style={{ ...style, ...(highlighted ? { color: "#1a2a4a" } : {}), whiteSpace: "nowrap" }} aria-sort={ariaSort} data-sorted={control.sortDir ?? undefined}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
        {control.onSort ? (
          <button
            type="button"
            onClick={control.onSort}
            title={control.sortDir === "asc" ? "Sorted A to Z: click for Z to A" : control.sortDir === "desc" ? "Sorted Z to A: click to undo the sort" : `Sort by ${control.label}`}
            style={plainButton}
            data-sort-button={control.label}
          >
            {control.label}
            {control.sortDir === "asc" ? (
              <ArrowUp size={12} aria-hidden />
            ) : control.sortDir === "desc" ? (
              <ArrowDown size={12} aria-hidden />
            ) : (
              <ArrowUpDown size={12} color="#cbd5e1" aria-hidden />
            )}
          </button>
        ) : (
          control.label
        )}
        {control.filterPanel && (
          <button
            ref={funnel}
            type="button"
            aria-label={`Filter ${control.label}`}
            aria-haspopup="dialog"
            aria-expanded={open}
            title={control.filterActive ? `${control.label}: filtered (click to change)` : `Filter ${control.label}`}
            onClick={() => setOpen((o) => !o)}
            data-filter-button={control.label}
            data-filter-active={control.filterActive ? "" : undefined}
            style={{
              ...plainButton,
              padding: "3px",
              borderRadius: "5px",
              background: control.filterActive ? "#dbeafe" : open ? "#e2e8f0" : "transparent",
            }}
          >
            <Filter size={11} color={control.filterActive ? "#2563eb" : "#94a3b8"} fill={control.filterActive ? "#2563eb" : "none"} aria-hidden />
          </button>
        )}
      </span>
      {open && control.filterPanel && (
        <FilterPopover anchor={funnel} label={control.label} onClose={() => setOpen(false)}>
          {control.filterPanel(() => setOpen(false))}
        </FilterPopover>
      )}
    </th>
  );
}

const PANEL_WIDTH = 264;

/**
 * The filter panel under a header. Drawn over the page (a portal) rather than inside the table, whose card clips anything that sticks out
 * of it. Closes on a click outside it, Escape, scrolling the page or resizing the window.
 */
function FilterPopover({ anchor, label, onClose, children }: { anchor: RefObject<HTMLButtonElement | null>; label: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    // The page's width without its scroll bar, so the panel never sits under it.
    const width = document.documentElement.clientWidth || window.innerWidth;
    setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left - 8, width - PANEL_WIDTH - 8)) });
  }, [anchor]);
  useEffect(() => {
    const outside = (e: Event) => {
      const t = e.target as Node | null;
      if (t && (box.current?.contains(t) || anchor.current?.contains(t))) return;
      close.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close.current();
      anchor.current?.focus();
    };
    const resize = () => close.current();
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", resize);
    };
  }, [anchor]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-label={`Filter ${label}`}
      data-table-filter={label}
      style={{
        position: "fixed",
        top: pos?.top ?? -9999,
        left: pos?.left ?? -9999,
        width: `${PANEL_WIDTH}px`,
        zIndex: 1000,
        background: "white",
        border: "1px solid #e5e7eb",
        borderRadius: "10px",
        boxShadow: "0 10px 28px rgba(15, 23, 42, 0.14)",
        padding: "12px",
        boxSizing: "border-box",
        fontFamily: "inherit",
        color: "#1a2a4a",
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

const panelTitle: CSSProperties = { fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.04em", margin: "0 0 8px" };
const fieldStyle: CSSProperties = {
  width: "100%",
  padding: "7px 10px",
  fontSize: "13px",
  border: "1px solid #e5e7eb",
  borderRadius: "7px",
  outline: "none",
  color: "#1a2a4a",
  boxSizing: "border-box",
  fontFamily: "inherit",
};
const linkButton: CSSProperties = { background: "none", border: 0, padding: 0, color: "#2563eb", fontSize: "12px", fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };
const doneButton: CSSProperties = {
  background: "#1a2a4a",
  color: "white",
  border: 0,
  borderRadius: "7px",
  padding: "6px 14px",
  fontSize: "12px",
  fontWeight: 600,
  cursor: "pointer",
  fontFamily: "inherit",
};

function PanelFooter({ canClear, onClear, close }: { canClear: boolean; onClear: () => void; close: () => void }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "12px" }}>
      <button type="button" style={{ ...linkButton, visibility: canClear ? "visible" : "hidden" }} onClick={onClear} data-filter-clear="">
        Clear
      </button>
      <button type="button" style={doneButton} onClick={close} data-filter-done="">
        Done
      </button>
    </div>
  );
}

/** A column's filter: words it contains, ticks for the values it has, or a From / To range of days. Changes apply as they are made. */
function FilterPanel<T>({ column, rows, filter, onChange, close }: { column: TableColumn<T>; rows: readonly T[]; filter: ColumnFilter | undefined; onChange: (f: ColumnFilter | undefined) => void; close: () => void }) {
  if (column.filter === "text") {
    const text = filter?.kind === "text" ? filter.text : "";
    return (
      <div>
        <p style={panelTitle}>{column.label} contains</p>
        <input
          autoFocus
          value={text}
          onChange={(e) => onChange({ kind: "text", text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") close();
          }}
          placeholder="Type to filter…"
          aria-label={`${column.label} contains`}
          style={fieldStyle}
        />
        <PanelFooter canClear={text.trim() !== ""} onClear={() => onChange(undefined)} close={close} />
      </div>
    );
  }
  if (column.filter === "choice") {
    const chosen = filter?.kind === "choice" ? filter.values : [];
    // A ticked value the other filters now leave no rows for stays in the list (count 0), so it can still be unticked.
    const offered = choicesOf(rows, column);
    const choices = [...offered, ...chosen.filter((v) => !offered.some((c) => c.value === v)).map((value) => ({ value, count: 0 }))];
    const toggle = (value: string) => {
      const next = chosen.includes(value) ? chosen.filter((v) => v !== value) : [...chosen, value];
      onChange(next.length ? { kind: "choice", values: next } : undefined);
    };
    return (
      <div>
        <p style={panelTitle}>Show only these</p>
        <div style={{ maxHeight: "240px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "2px" }}>
          {choices.length === 0 && <span style={{ fontSize: "12px", color: "#94a3b8" }}>Nothing to choose from.</span>}
          {choices.map(({ value, count }) => (
            <label key={value} style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", padding: "5px 4px", borderRadius: "6px", cursor: "pointer" }}>
              <input type="checkbox" checked={chosen.includes(value)} onChange={() => toggle(value)} style={{ margin: 0, cursor: "pointer" }} />
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value || "(none)"}</span>
              <span style={{ fontSize: "11px", color: "#94a3b8" }}>{count}</span>
            </label>
          ))}
        </div>
        <PanelFooter canClear={chosen.length > 0} onClear={() => onChange(undefined)} close={close} />
      </div>
    );
  }
  const from = filter?.kind === "dates" ? filter.from ?? "" : "";
  const to = filter?.kind === "dates" ? filter.to ?? "" : "";
  const set = (next: { from: string; to: string }) =>
    onChange(next.from || next.to ? { kind: "dates", ...(next.from ? { from: next.from } : {}), ...(next.to ? { to: next.to } : {}) } : undefined);
  return (
    <div>
      <p style={panelTitle}>{column.label} between</p>
      <label style={{ display: "block", fontSize: "12px", color: "#64748b", marginBottom: "8px" }}>
        From
        <input type="date" value={from} max={to || undefined} onChange={(e) => set({ from: e.target.value, to })} aria-label={`${column.label} from`} style={{ ...fieldStyle, marginTop: "4px" }} />
      </label>
      <label style={{ display: "block", fontSize: "12px", color: "#64748b" }}>
        To
        <input type="date" value={to} min={from || undefined} onChange={(e) => set({ from, to: e.target.value })} aria-label={`${column.label} to`} style={{ ...fieldStyle, marginTop: "4px" }} />
      </label>
      <PanelFooter canClear={!!(from || to)} onClear={() => onChange(undefined)} close={close} />
    </div>
  );
}

/** "12 of 19 inspections · Clear sorting and filters" above a sorted or filtered table. */
export function TableQuerySummary({ shown, total, noun, table }: { shown: number; total: number; noun: [string, string]; table: TableQueryState }) {
  const word = (n: number) => (n === 1 ? noun[0] : noun[1]);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "12px", margin: "0 0 14px", flexWrap: "wrap" }}>
      <p style={{ fontSize: "12px", color: "#94a3b8", margin: 0 }} data-table-count="">
        {table.filterCount > 0 ? `${shown} of ${total} ${word(total)}` : `${shown} ${word(shown)}`}
      </p>
      {table.changed && (
        <button type="button" onClick={table.clearAll} style={linkButton} data-clear-table="">
          {table.filterCount > 0 ? "Clear sorting and filters" : "Clear sorting"}
        </button>
      )}
    </div>
  );
}
