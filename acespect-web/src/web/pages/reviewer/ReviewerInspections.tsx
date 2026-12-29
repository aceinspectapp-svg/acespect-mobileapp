import { useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { Search, Eye, Filter } from "lucide-react";
import { statusConfigOf } from "../../mockData";
import { countStatus, LIST_TABLE_KEY, matchesStatus, REVIEWER_TABS, type StatusFilter } from "../../inspectionStatus";
import { splitReviewerQueue } from "../../reviewerQueue";
import { StatusTabs, useStatusTab } from "../../components/StatusTabs";
import { SentFromPhone } from "../../components/SentFromPhone";
import { useAppData } from "../../data";
import { ChangedCount } from "../../components/ReviewRound";
import { changedToReview } from "../../reviewRound";
import { PageShell, StatusBadge, TableCard } from "../../components/WebLayout";
import { headerControls, TableQuerySummary, useTableQuery } from "../../components/TableHeaderControls";
import { reviewerInspectionColumns } from "../../inspectionColumns";
import { applyTableQuery } from "../../tableQuery";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function ReviewerInspections() {
  const navigate = useNavigate();
  const here = useLocation();
  // Opened from this list: the review page's Back returns to it as it is now.
  const open = (id: string) => navigate(`/reviewer/review/${id}`, { state: { back: here.pathname + here.search } });
  const { currentUser, inspections, getUser } = useAppData();
  const [search, setSearch] = useState("");
  // The status shown is in the address, so a dashboard count opens its own list (inspectionStatus.ts).
  const [activeTab, setActiveTab] = useStatusTab(REVIEWER_TABS);
  const getInspectorName = (id: string): string => getUser(id)?.name ?? id;
  // Click a header to sort by it; the funnel beside it filters by that column (kept while you open inspections and come back).
  const table = useTableQuery(LIST_TABLE_KEY.reviewer);
  const columns = reviewerInspectionColumns(getInspectorName);

  // The same lists as the dashboard: the reviewer's own (returned ones included), and under "Unassigned" those nobody has taken yet.
  const { mine, unassigned } = splitReviewerQueue(inspections, currentUser?.id ?? "");
  const listFor = (key: StatusFilter) => (key === "unassigned" ? unassigned : mine);
  const base = listFor(activeTab);

  const searched = base.filter((i) => {
    const matchesTab = matchesStatus(i, activeTab);
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      i.jobNo.toLowerCase().includes(q) ||
      i.address.toLowerCase().includes(q) ||
      i.suburb.toLowerCase().includes(q) ||
      i.client.toLowerCase().includes(q) ||
      getInspectorName(i.inspectorId).toLowerCase().includes(q);
    return matchesTab && matchesSearch;
  });
  const filtered = applyTableQuery(searched, columns, table.query);

  return (
    <PageShell title="All Inspections" subtitle={activeTab === "unassigned" ? "Waiting for a reviewer to take them" : `Assigned to ${currentUser?.name ?? "you"}`}>
      {/* Toolbar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "14px",
          marginBottom: "12px",
          flexWrap: "wrap",
        }}
      >
        {/* Search */}
        <div style={{ position: "relative", flex: "1 1 260px", maxWidth: "360px" }}>
          <Search
            size={14}
            color="#94a3b8"
            style={{ position: "absolute", left: "11px", top: "50%", transform: "translateY(-50%)" }}
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by job, address, client…"
            style={{
              width: "100%",
              paddingLeft: "32px",
              paddingRight: "12px",
              paddingTop: "8px",
              paddingBottom: "8px",
              fontSize: "13px",
              border: "1px solid #e5e7eb",
              borderRadius: "8px",
              outline: "none",
              background: "white",
              color: "#1a2a4a",
              boxSizing: "border-box",
            }}
          />
        </div>

        {/* Filter pills */}
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
          <Filter size={13} color="#94a3b8" />
          <StatusTabs tabs={REVIEWER_TABS} active={activeTab} onSelect={setActiveTab} count={(key) => countStatus(listFor(key), key)} />
        </div>
      </div>

      {/* Results count, and the way back from a sorted or filtered list */}
      <TableQuerySummary shown={filtered.length} total={searched.length} noun={["inspection", "inspections"]} table={table} />

      {/* Table */}
      <TableCard headers={columns.map((c) => c.label)} controls={headerControls(columns, searched, table)}>
        {filtered.length === 0 ? (
          <tr>
            <td
              colSpan={8}
              style={{
                padding: "56px",
                textAlign: "center",
                color: "#94a3b8",
                fontSize: "14px",
              }}
            >
              {table.filterCount > 0 && searched.length > 0 ? "No inspections match these filters" : "No inspections found"}
            </td>
          </tr>
        ) : (
          filtered.map((ins, idx) => {
            const sc = statusConfigOf(ins);
            const inspectorName = getInspectorName(ins.inspectorId);
            const initials = inspectorName
              .split(" ")
              .map((n) => n[0])
              .join("")
              .slice(0, 2);
            const isLast = idx === filtered.length - 1;
            return (
              <tr
                key={ins.id}
                style={{
                  borderBottom: isLast ? "none" : "1px solid #f1f5f9",
                  cursor: "pointer",
                }}
                onClick={() => open(ins.id)}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = "#f8fafc")
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = "transparent")
                }
              >
                {/* Job No. */}
                <td style={{ padding: "13px 16px" }}>
                  <span
                    style={{
                      background: "#f1f5f9",
                      borderRadius: "6px",
                      padding: "3px 7px",
                      fontSize: "11px",
                      fontWeight: 700,
                      color: "#1a2a4a",
                      fontFamily: "monospace",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {ins.jobNo}
                  </span>
                </td>

                {/* Address */}
                <td style={{ padding: "13px 16px" }}>
                  <p
                    style={{
                      fontSize: "13px",
                      fontWeight: 600,
                      color: "#1a2a4a",
                      margin: 0,
                    }}
                  >
                    {ins.address}
                  </p>
                  <p
                    style={{
                      fontSize: "11px",
                      color: "#94a3b8",
                      margin: "2px 0 0",
                    }}
                  >
                    {ins.suburb}
                  </p>
                </td>

                {/* Client */}
                <td
                  style={{
                    padding: "13px 16px",
                    fontSize: "13px",
                    color: "#374151",
                    maxWidth: "180px",
                  }}
                >
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      display: "block",
                    }}
                  >
                    {ins.client}
                  </span>
                </td>

                {/* Inspector */}
                <td style={{ padding: "13px 16px" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                    }}
                  >
                    <div
                      style={{
                        width: "28px",
                        height: "28px",
                        borderRadius: "50%",
                        background: "#1a2a4a",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: "10px",
                        fontWeight: 700,
                        color: "white",
                        flexShrink: 0,
                      }}
                    >
                      {initials}
                    </div>
                    <span style={{ fontSize: "13px", color: "#374151", whiteSpace: "nowrap" }}>
                      {inspectorName}
                    </span>
                  </div>
                </td>

                {/* Date submitted */}
                <td
                  style={{
                    padding: "13px 16px",
                    fontSize: "13px",
                    color: "#374151",
                    whiteSpace: "nowrap",
                  }}
                >
                  {ins.submittedAt ? formatDate(ins.submittedAt) : "—"}
                </td>

                {/* Type */}
                <td style={{ padding: "13px 16px" }}>
                  <span
                    style={{
                      fontSize: "12px",
                      color: "#64748b",
                      background: "#f1f5f9",
                      padding: "3px 10px",
                      borderRadius: "8px",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {ins.type}
                  </span>
                </td>

                {/* Status */}
                <td style={{ padding: "13px 16px" }}>
                  <StatusBadge label={sc.label} color={sc.color} bg={sc.bg} />
                  <ChangedCount count={changedToReview(ins)} />
                  <SentFromPhone inspection={ins} />
                </td>

                {/* Action */}
                <td
                  style={{ padding: "13px 16px", textAlign: "center" }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    onClick={() => open(ins.id)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "5px",
                      padding: "6px 14px",
                      borderRadius: "7px",
                      background: "#1a2a4a",
                      color: "white",
                      fontSize: "12px",
                      fontWeight: 600,
                      border: "none",
                      cursor: "pointer",
                      transition: "background 0.12s",
                      whiteSpace: "nowrap",
                    }}
                    onMouseEnter={(e) =>
                      (e.currentTarget.style.background = "#243b5a")
                    }
                    onMouseLeave={(e) =>
                      (e.currentTarget.style.background = "#1a2a4a")
                    }
                  >
                    <Eye size={13} />
                    Review
                  </button>
                </td>
              </tr>
            );
          })
        )}
      </TableCard>
    </PageShell>
  );
}
