import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { Eye, Plus, Search } from "lucide-react";
import { statusConfigOf } from "../../mockData";
import { ADMIN_TABS, countStatus, LIST_TABLE_KEY, matchesStatus, statusColors } from "../../inspectionStatus";
import { StatusTabs, useStatusTab } from "../../components/StatusTabs";
import { InspectionType } from "../../components/InspectionType";
import { NewInspectionDialog } from "../../components/NewInspectionDialog";
import { ChangeOfficeJobDialog } from "../../components/ChangeOfficeJobDialog";
import { ChangePostTypeDialog } from "../../components/ChangePostTypeDialog";
import { ChangeOfficeJobButton, NotStartedYet } from "../../components/OfficeJobMark";
import { NumberRequests } from "../../components/NumberRequests";
import { SentFromPhone } from "../../components/SentFromPhone";
import { useAppData } from "../../data";
import { useAssignments } from "../../useAssignments";
import { useNumberRequests } from "../../jobNumbers";
import { AssignPicker } from "../../components/AssignPicker";
import { ChangedCount } from "../../components/ReviewRound";
import { changedToReview } from "../../reviewRound";
import { DoneNotice, PageShell, PrimaryBtn, StatusBadge, TableCard } from "../../components/WebLayout";
import { canChangeOfficeJob, hasNoDateYet } from "../../officeJobs";
import { canChangePostType, priorReportPath, withPreparing } from "../../preparing";
import { headerControls, TableQuerySummary, useTableQuery } from "../../components/TableHeaderControls";
import { adminInspectionColumns, NOT_SENT_YET } from "../../inspectionColumns";
import { applyTableQuery } from "../../tableQuery";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function AdminInspections() {
  const navigate = useNavigate();
  const here = useLocation();
  const { inspections, preparing, users, refresh, currentUser } = useAppData();
  // Client Services has this page too: they make inspections and change them. Opening, assigning and reviewing them is for admins.
  const admin = currentUser?.role === "admin";
  // The inspections, and the post-dilapidations not sent to an inspector yet ("To prepare").
  const INSPECTIONS = withPreparing(preparing, inspections);
  // Opened from this list: Back returns to it as it is now. One being prepared opens its prior report.
  const opens = (i: (typeof INSPECTIONS)[number]) => admin || !!i.preparing;
  const open = (i: (typeof INSPECTIONS)[number]) => opens(i) && navigate(i.preparing ? priorReportPath(i.id) : `/admin/inspections/${i.id}`, { state: { back: here.pathname + here.search } });
  const [adding, setAdding] = useState(false);
  // One the office made and its inspector has not started yet: it is being changed.
  const [changing, setChanging] = useState<(typeof INSPECTIONS)[number] | null>(null);
  const canChange = (i: (typeof INSPECTIONS)[number]) => canChangeOfficeJob(i) || canChangePostType(i);
  // What was just done on the page this one was opened from ("V261204 was sent to ..."), until it is closed or the list is left.
  const told = (here.state as { notice?: string } | null)?.notice;
  const [notice, setNotice] = useState<string | null>(told ?? null);
  useEffect(() => { if (told) navigate(here.pathname + here.search, { replace: true }); }, [told]); // eslint-disable-line react-hooks/exhaustive-deps -- once: not again when the page is reloaded
  const { overview, reload: reloadOverview } = useAssignments(admin);
  // Job numbers that wait for an admin's approval, and the answers to one's own.
  const numbers = useNumberRequests();
  const done = (text: string) => { setNotice(text); numbers.reload(); };
  const [search, setSearch] = useState("");
  // The status shown is in the address, so a dashboard count opens its own list (inspectionStatus.ts).
  const [activeTab, setActiveTab] = useStatusTab(ADMIN_TABS);
  // Click a header to sort by it; the funnel beside it filters by that column (kept while you open inspections and come back).
  const table = useTableQuery(LIST_TABLE_KEY.admin);

  const resolveUserName = (id: string | null): string => {
    if (!id) return "Unassigned";
    return users.find((u) => u.id === id)?.name ?? id;
  };
  const columns = adminInspectionColumns(resolveUserName);
  const getUserInitials = (id: string | null): string => {
    const name = resolveUserName(id);
    if (name === "Unassigned") return "—";
    return name.split(" ").map((n) => n[0]).join("").slice(0, 2);
  };

  const searched = INSPECTIONS.filter((i) => {
    const matchesTab = matchesStatus(i, activeTab);
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      i.jobNo.toLowerCase().includes(q) ||
      i.address.toLowerCase().includes(q) ||
      i.suburb.toLowerCase().includes(q) ||
      i.client.toLowerCase().includes(q) ||
      (i.priorReport?.jobNo ?? "").toLowerCase().includes(q) ||
      resolveUserName(i.inspectorId).toLowerCase().includes(q) ||
      resolveUserName(i.reviewerId).toLowerCase().includes(q);
    return matchesTab && matchesSearch;
  });
  const filtered = applyTableQuery(searched, columns, table.query);

  const miniChips = ADMIN_TABS.map((tab) => ({ ...statusColors(tab.key), label: tab.key === "all" ? "Total" : tab.label, count: countStatus(INSPECTIONS, tab.key) }));

  return (
    <PageShell
      title="Inspections"
      subtitle="All inspections across all inspectors"
      actions={<span data-new-inspection=""><PrimaryBtn onClick={() => setAdding(true)}><Plus size={14} strokeWidth={2.4} /> New inspection</PrimaryBtn></span>}
    >
      {adding && <NewInspectionDialog onClose={() => setAdding(false)} onSent={done} />}
      {changing && canChangePostType(changing) && (
        <ChangePostTypeDialog
          job={{ id: changing.id, jobNo: changing.jobNo, propertyType: changing.propertyType, inspector: resolveUserName(changing.inspectorId) }}
          onClose={() => setChanging(null)}
          onDone={(text) => { setNotice(text); setChanging(null); }}
        />
      )}
      {changing && canChangeOfficeJob(changing) && <ChangeOfficeJobDialog inspection={changing} onClose={() => setChanging(null)} onDone={(text) => { done(text); setChanging(null); }} />}
      {notice && <DoneNotice onClose={() => setNotice(null)}>{notice}</DoneNotice>}
      <NumberRequests {...numbers} onDone={setNotice} />
      {/* Mini stats chips */}
      <div style={{ display: "flex", gap: "10px", marginBottom: "20px", flexWrap: "wrap" }}>
        {miniChips.map((chip) => (
          <div
            key={chip.label}
            style={{
              padding: "6px 14px",
              borderRadius: "20px",
              fontSize: "12px",
              fontWeight: 700,
              background: chip.bg,
              color: chip.color,
              display: "flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            {chip.label}
            <span
              style={{
                fontSize: "13px",
                fontWeight: 800,
              }}
            >
              {chip.count}
            </span>
          </div>
        ))}
      </div>

      {/* Search + filter toolbar */}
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
        <div style={{ position: "relative", flex: "1 1 260px", maxWidth: "380px" }}>
          <Search
            size={14}
            color="#94a3b8"
            style={{
              position: "absolute",
              left: "11px",
              top: "50%",
              transform: "translateY(-50%)",
            }}
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by job, address, client, inspector…"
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
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          <StatusTabs tabs={ADMIN_TABS} active={activeTab} onSelect={setActiveTab} count={(key) => countStatus(INSPECTIONS, key)} />
        </div>
      </div>

      {/* Results count */}
      <TableQuerySummary shown={filtered.length} total={searched.length} noun={["inspection", "inspections"]} table={table} />

      {/* Table */}
      <TableCard headers={columns.map((c) => c.label)} controls={headerControls(columns, searched, table)}>
        {filtered.length === 0 ? (
          <tr>
            <td
              colSpan={9}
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
            const inspectorName = resolveUserName(ins.inspectorId);
            const reviewerName  = resolveUserName(ins.reviewerId);
            const inspectorInitials = getUserInitials(ins.inspectorId);
            const reviewerInitials  = getUserInitials(ins.reviewerId);
            const isUnassigned = ins.reviewerId === null;
            const isLast = idx === filtered.length - 1;

            return (
              <tr
                key={ins.id}
                style={{
                  borderBottom: isLast ? "none" : "1px solid #f1f5f9",
                  cursor: opens(ins) || canChange(ins) ? "pointer" : "default",
                }}
                data-preparing={ins.preparing}
                // Who may not open it (Client Services) changes it, as long as it can be: on most screens its button is out of sight, to the right.
                onClick={() => (opens(ins) ? open(ins) : canChange(ins) && setChanging(ins))}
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
                    maxWidth: "160px",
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
                  {ins.preparing ? <span style={{ fontSize: "12px", color: "#94a3b8", fontStyle: "italic", whiteSpace: "nowrap" }}>{NOT_SENT_YET}</span> : (
                  <div style={{ display: "flex", alignItems: "center", gap: "7px" }}>
                    <div
                      style={{
                        width: "26px",
                        height: "26px",
                        borderRadius: "50%",
                        background: "#1a2a4a",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: "9px",
                        fontWeight: 700,
                        color: "white",
                        flexShrink: 0,
                      }}
                    >
                      {inspectorInitials}
                    </div>
                    <span style={{ fontSize: "12px", color: "#374151", whiteSpace: "nowrap" }}>
                      {inspectorName}
                    </span>
                  </div>
                  )}
                </td>

                {/* Reviewer */}
                <td style={{ padding: "13px 16px" }}>
                  {isUnassigned ? (
                    <span
                      style={{
                        fontSize: "12px",
                        color: "#94a3b8",
                        fontStyle: "italic",
                      }}
                    >
                      Unassigned
                    </span>
                  ) : (
                    <div style={{ display: "flex", alignItems: "center", gap: "7px" }}>
                      <div
                        style={{
                          width: "26px",
                          height: "26px",
                          borderRadius: "50%",
                          background: "#2563eb",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "9px",
                          fontWeight: 700,
                          color: "white",
                          flexShrink: 0,
                        }}
                      >
                        {reviewerInitials}
                      </div>
                      <span style={{ fontSize: "12px", color: "#374151", whiteSpace: "nowrap" }}>
                        {reviewerName}
                      </span>
                    </div>
                  )}
                </td>

                {/* Date */}
                <td
                  style={{
                    padding: "13px 16px",
                    fontSize: "12px",
                    color: "#374151",
                    whiteSpace: "nowrap",
                  }}
                >
                  {hasNoDateYet(ins) ? <span style={{ color: "#94a3b8", fontStyle: "italic" }}>Not set</span> : formatDate(ins.date)}
                </td>

                {/* Type */}
                <td style={{ padding: "13px 16px" }}>
                  <InspectionType inspection={ins} openPrior property />
                </td>

                {/* Status */}
                <td style={{ padding: "13px 16px" }}>
                  <StatusBadge label={sc.label} color={sc.color} bg={sc.bg} />
                  <ChangedCount count={changedToReview(ins)} />
                  <SentFromPhone inspection={ins} />
                  <NotStartedYet inspection={ins} />
                </td>

                {/* Actions */}
                <td
                  style={{ padding: "13px 16px" }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* On a narrow screen the buttons go below each other, before the list has to be scrolled sideways to reach them. */}
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px" }}>
                    {/* View button */}
                    {opens(ins) && <button
                      onClick={() => open(ins)}
                      title="View"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "5px",
                        padding: "5px 12px",
                        borderRadius: "7px",
                        background: "white",
                        color: "#374151",
                        fontSize: "12px",
                        fontWeight: 600,
                        border: "1px solid #e5e7eb",
                        cursor: "pointer",
                        transition: "all 0.12s",
                        whiteSpace: "nowrap",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.borderColor = "#2563eb";
                        e.currentTarget.style.color = "#2563eb";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.borderColor = "#e5e7eb";
                        e.currentTarget.style.color = "#374151";
                      }}
                    >
                      <Eye size={13} />
                      View
                    </button>}

                    {canChangeOfficeJob(ins) && <ChangeOfficeJobButton onClick={() => setChanging(ins)} />}
                    {canChangePostType(ins) && <ChangeOfficeJobButton title="Change the property type" onClick={() => setChanging(ins)} />}

                    {/* Assign / reassign (the server emails the new reviewer) */}
                    {admin && ins.status !== "draft" && (
                      <AssignPicker
                        inspectionId={ins.id}
                        currentReviewerId={ins.reviewerId}
                        reviewers={overview?.reviewers ?? []}
                        onDone={async () => { await refresh(); await reloadOverview(); }}
                      />
                    )}
                  </div>
                </td>
              </tr>
            );
          })
        )}
      </TableCard>
    </PageShell>
  );
}
