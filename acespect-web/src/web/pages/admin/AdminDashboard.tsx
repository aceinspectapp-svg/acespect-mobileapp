import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { FileText, Clock, Eye, CheckCircle, FolderClock, Pencil, RotateCcw } from "lucide-react";
import { RETURNED_STATUS, statusConfigOf } from "../../mockData";
import { ADMIN_TABS, countStatus, statusColors, statusListPath, withStatus, type StatusFilter } from "../../inspectionStatus";
import { clearListFilters } from "../../components/StatusTabs";
import { NumberRequests } from "../../components/NumberRequests";
import { useAppData } from "../../data";
import { useNumberRequests } from "../../jobNumbers";
import { hasNoDateYet } from "../../officeJobs";
import { withPreparing } from "../../preparing";
import { DoneNotice, PageShell, StatCard, StatusBadge, Card } from "../../components/WebLayout";

const ROLE_BADGE: Record<string, { label: string; color: string; bg: string }> = {
  inspector: { label: "Inspector", color: "#16a34a", bg: "#dcfce7" },
  reviewer:  { label: "Reviewer",  color: "#2563eb", bg: "#eff6ff" },
  admin:     { label: "Admin",     color: "#7c3aed", bg: "#f5f3ff" },
  "client-services": { label: "Client Services", color: "#0f766e", bg: "#ccfbf1" },
};

/** The look of each count at the top (its label and meaning come from ADMIN_TABS, the same as the Inspections page's tabs). */
const CARD: Partial<Record<StatusFilter, { color: string; icon: React.ReactNode }>> = {
  all: { color: "#1a2a4a", icon: <FileText size={18} strokeWidth={1.8} /> },
  preparing: { color: "#b45309", icon: <FolderClock size={18} strokeWidth={1.8} /> },
  draft: { color: "#64748b", icon: <Pencil size={18} strokeWidth={1.8} /> },
  returned: { color: RETURNED_STATUS.color, icon: <RotateCcw size={18} strokeWidth={1.8} /> },
  submitted: { color: "#d97706", icon: <Clock size={18} strokeWidth={1.8} /> },
  "in-review": { color: "#2563eb", icon: <Eye size={18} strokeWidth={1.8} /> },
  approved: { color: "#16a34a", icon: <CheckCircle size={18} strokeWidth={1.8} /> },
};

const STATUS_COLS: { status: Exclude<StatusFilter, "all" | "revision" | "unassigned">; label: string; color: string }[] = [
  { status: "draft",     label: "Draft",     color: "#94a3b8" },
  { status: "returned",  label: "Returned",  color: RETURNED_STATUS.color },
  { status: "submitted", label: "Submitted", color: "#d97706" },
  { status: "in-review", label: "In Review", color: "#2563eb" },
  { status: "approved",  label: "Approved",  color: "#16a34a" },
];

export function AdminDashboard() {
  const navigate = useNavigate();
  const { inspections: INSPECTIONS, preparing, users: USERS, getUser } = useAppData();
  // Counted as the Inspections page lists them: with the post-dilapidations not sent to an inspector yet.
  const listed = withPreparing(preparing, INSPECTIONS);
  // Job numbers somebody wants to use again: an admin answers them here or on the Inspections page.
  const numbers = useNumberRequests();
  const [notice, setNotice] = useState<string | null>(null);

  // Recent activity: last 5 by date descending
  const recent = [...INSPECTIONS]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 5);

  return (
    <PageShell title="Admin Dashboard" subtitle="Overview of all inspections and team activity">
      {notice && <DoneNotice onClose={() => setNotice(null)}>{notice}</DoneNotice>}
      <NumberRequests {...numbers} onDone={setNotice} />
      {/* Every status, each opening its inspections: five beside each other, fewer on a narrow screen */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(max(170px, 17%), 1fr))",
          gap: "16px",
          marginBottom: "24px",
        }}
      >
        {ADMIN_TABS.map((tab) => (
          <StatCard
            key={tab.key}
            label={tab.key === "all" ? "Total Inspections" : tab.label}
            value={countStatus(listed, tab.key)}
            sub={tab.hint}
            color={CARD[tab.key]?.color}
            icon={CARD[tab.key]?.icon}
            to={statusListPath("admin", tab.key)}
            onOpen={() => clearListFilters("admin")}
          />
        ))}
      </div>

      {/* Two-column section */}
      <div
        style={{
          display: "flex",
          gap: "20px",
          marginBottom: "24px",
          alignItems: "flex-start",
        }}
      >
        {/* Recent Activity */}
        <Card style={{ flex: 1, padding: 0, overflow: "hidden" }}>
          <div
            style={{
              padding: "16px 20px",
              borderBottom: "1px solid #f1f5f9",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <h2 style={{ fontSize: "14px", fontWeight: 700, color: "#1a2a4a", margin: 0 }}>
              Recent Activity
            </h2>
            <span style={{ fontSize: "12px", color: "#94a3b8" }}>Last 5 inspections</span>
          </div>
          <div>
            {recent.map((ins, idx) => {
              const cfg = statusConfigOf(ins);
              const inspector = getUser(ins.inspectorId);
              return (
                <div
                  key={ins.id}
                  onClick={() => navigate(`/admin/inspections/${ins.id}`)}
                  style={{
                    padding: "12px 20px",
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    borderBottom: idx < recent.length - 1 ? "1px solid #f1f5f9" : "none",
                    cursor: "pointer",
                    transition: "background 0.1s",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "#f8fafc")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  {/* Status dot */}
                  <div
                    style={{
                      width: "6px",
                      height: "6px",
                      borderRadius: "50%",
                      background: cfg.color,
                      flexShrink: 0,
                    }}
                  />
                  {/* Address + subtitle */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: "13px",
                        fontWeight: 600,
                        color: "#1a2a4a",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {ins.address}
                    </div>
                    <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "2px" }}>
                      {inspector?.name ?? "Unknown"} &middot; {ins.suburb}
                    </div>
                  </div>
                  {/* Badge */}
                  <StatusBadge label={cfg.label} color={cfg.color} bg={cfg.bg} />
                  {/* Date */}
                  <span
                    style={{
                      fontSize: "12px",
                      color: "#94a3b8",
                      whiteSpace: "nowrap",
                      marginLeft: "8px",
                    }}
                  >
                    {hasNoDateYet(ins) ? "No date yet" : new Date(ins.date).toLocaleDateString("en-AU", {
                      day: "numeric",
                      month: "short",
                    })}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Team Overview */}
        <Card style={{ width: "340px", flexShrink: 0, padding: 0, overflow: "hidden" }}>
          <div style={{ padding: "16px 20px", borderBottom: "1px solid #f1f5f9" }}>
            <h2 style={{ fontSize: "14px", fontWeight: 700, color: "#1a2a4a", margin: 0 }}>
              Team Overview
            </h2>
          </div>
          <div>
            {USERS.map((user, idx) => {
              const rb = ROLE_BADGE[user.role] ?? ROLE_BADGE.inspector;
              return (
                <div
                  key={user.id}
                  style={{
                    padding: "12px 20px",
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    borderTop: idx > 0 ? "1px solid #f1f5f9" : "none",
                  }}
                >
                  {/* Avatar bubble */}
                  <div
                    style={{
                      width: "30px",
                      height: "30px",
                      borderRadius: "50%",
                      background: rb.bg,
                      color: rb.color,
                      fontSize: "10px",
                      fontWeight: 800,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    {user.avatar}
                  </div>
                  {/* Name + email */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "#1a2a4a" }}>
                      {user.name}
                    </div>
                    <div
                      style={{
                        fontSize: "11px",
                        color: "#94a3b8",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {user.email}
                    </div>
                  </div>
                  {/* Role badge */}
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 700,
                      padding: "3px 9px",
                      borderRadius: "10px",
                      background: rb.bg,
                      color: rb.color,
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                  >
                    {rb.label}
                  </span>
                  {/* Region */}
                  <span
                    style={{
                      fontSize: "12px",
                      color: "#94a3b8",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                      minWidth: "50px",
                      textAlign: "right",
                    }}
                  >
                    {user.region ?? "—"}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Inspection Status Board */}
      <div>
        <div style={{ marginBottom: "14px" }}>
          <h2 style={{ fontSize: "14px", fontWeight: 700, color: "#1a2a4a", margin: 0 }}>
            Inspection Status Board
          </h2>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px", alignItems: "start" }}>
          {STATUS_COLS.map((col) => {
            const cfg = statusColors(col.status);
            const items = withStatus(INSPECTIONS, col.status);
            return (
              <Card key={col.status} style={{ padding: 0, overflow: "hidden" }}>
                {/* Column header: opens the list of these inspections */}
                <Link
                  to={statusListPath("admin", col.status)}
                  onClick={() => clearListFilters("admin")}
                  data-board-link={col.status}
                  title={`Show the ${col.label.toLowerCase()} inspections`}
                  style={{
                    padding: "12px 16px",
                    borderBottom: `3px solid ${col.color}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    textDecoration: "none",
                  }}
                >
                  <span
                    style={{
                      fontSize: "12px",
                      fontWeight: 700,
                      color: "#1a2a4a",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    {col.label}
                  </span>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 700,
                      padding: "2px 8px",
                      borderRadius: "10px",
                      background: cfg.bg,
                      color: cfg.color,
                    }}
                  >
                    {items.length}
                  </span>
                </Link>

                {/* Items */}
                <div>
                  {items.length === 0 ? (
                    <div
                      style={{
                        padding: "20px 16px",
                        textAlign: "center",
                        fontSize: "12px",
                        color: "#cbd5e1",
                      }}
                    >
                      No inspections
                    </div>
                  ) : (
                    items.map((ins, idx) => (
                      <div
                        key={ins.id}
                        onClick={() => navigate(`/admin/inspections/${ins.id}`)}
                        style={{
                          padding: "10px 16px",
                          borderTop: idx > 0 ? "1px solid #f1f5f9" : "none",
                          cursor: "pointer",
                          transition: "background 0.1s",
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = "#f8fafc")}
                        onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                      >
                        <div
                          style={{
                            fontSize: "12px",
                            fontWeight: 600,
                            color: "#1a2a4a",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            marginBottom: "3px",
                          }}
                        >
                          {ins.address}
                        </div>
                        <div
                          style={{
                            fontSize: "11px",
                            fontWeight: 700,
                            fontFamily: "monospace",
                            color: "#1a2a4a",
                            background: "#f1f5f9",
                            display: "inline-block",
                            padding: "2px 6px",
                            borderRadius: "4px",
                          }}
                        >
                          {ins.jobNo}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      </div>
    </PageShell>
  );
}
