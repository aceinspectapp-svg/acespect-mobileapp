import { useSearchParams } from "react-router";
import { LIST_TABLE_KEY, statusFromAddress, type StatusFilter, type StatusTab } from "../inspectionStatus";

/**
 * The status a list shows, kept in the page's address (?status=in-review): a count on a dashboard opens its own list, and going back from
 * an inspection (or reloading the page) finds the same one.
 */
export function useStatusTab(tabs: readonly StatusTab[]): [StatusFilter, (key: StatusFilter) => void] {
  const [params, setParams] = useSearchParams();
  const set = (key: StatusFilter) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (key === "all") next.delete("status");
      else next.set("status", key);
      return next;
    }, { replace: true });
  return [statusFromAddress(params.get("status"), tabs), set];
}

/** Opening a list from a count: the filters left in its headers are cleared, so the list holds what was counted. */
export function clearListFilters(role: keyof typeof LIST_TABLE_KEY) {
  try {
    sessionStorage.removeItem(LIST_TABLE_KEY[role]);
  } catch {
    // Storage not available (a private window): nothing was kept there either.
  }
}

/** The row of status buttons above a list, each with how many it has. */
export function StatusTabs({ tabs, active, onSelect, count }: { tabs: readonly StatusTab[]; active: StatusFilter; onSelect: (key: StatusFilter) => void; count: (key: StatusFilter) => number }) {
  return (
    <>
      {tabs.map((tab) => {
        const n = count(tab.key);
        const isActive = active === tab.key;
        return (
          <button
            key={tab.key}
            type="button"
            data-status-tab={tab.key}
            aria-pressed={isActive}
            title={tab.hint}
            onClick={() => onSelect(tab.key)}
            style={{
              padding: "7px 14px",
              fontSize: "13px",
              fontWeight: isActive ? 700 : 500,
              color: isActive ? "#fff" : "#64748b",
              background: isActive ? "#1a2a4a" : "#fff",
              border: isActive ? "1px solid #1a2a4a" : "1px solid #e5e7eb",
              borderRadius: "20px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: "6px",
              transition: "all 0.15s",
            }}
          >
            {tab.label}
            {n > 0 && (
              <span
                style={{
                  fontSize: "11px",
                  fontWeight: 700,
                  padding: "1px 7px",
                  borderRadius: "10px",
                  background: isActive ? "rgba(255,255,255,0.2)" : "#f1f5f9",
                  color: isActive ? "#fff" : "#64748b",
                }}
              >
                {n}
              </span>
            )}
          </button>
        );
      })}
    </>
  );
}
