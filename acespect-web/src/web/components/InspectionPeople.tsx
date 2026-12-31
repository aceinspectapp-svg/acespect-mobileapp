import { useState, type ReactNode } from "react";
import { historyLine, peopleLines, type InspectionHistory } from "../reviewRound";

const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Melbourne", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Who did what on this inspection, always shown on the review page (admins and reviewers): the inspector on the report, the inspector it
 * is with now, other inspectors who changed it (and which sections, per round), the first and the current reviewer -- and, opened from the
 * same strip, the full history: every return, send and resubmission with its round, who, to whom, the reason and the time. `also`: anything
 * more it should say (what a post-dilapidation is compared with).
 */
export function InspectionPeople({ history, also }: { history: InspectionHistory; also?: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!history.people) return null;
  return (
    <div data-inspection-people="" style={{ flexShrink: 0, background: "#f8fafc", borderBottom: "1px solid #e2e8f0", padding: "6px 24px", fontSize: "12px", color: "#334155" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", alignItems: "center" }}>
        {peopleLines(history.people).map(([label, value]) => (
          <span key={label} data-people-line={label}><b>{label}:</b> {value}</span>
        ))}
        {also}
        {history.events.length > 0 && (
          <button type="button" data-history-toggle="" onClick={() => setOpen((o) => !o)} style={{ marginLeft: "auto", border: "none", background: "transparent", color: "#1d4ed8", fontWeight: 600, cursor: "pointer", fontSize: "12px" }}>
            {open ? "Hide history" : `History (${history.events.length})`}
          </button>
        )}
      </div>
      {open && (
        <ol data-history-panel="" style={{ margin: "6px 0 2px", paddingLeft: "18px" }}>
          {history.events.map((e) => (
            <li key={e.id} style={{ margin: "2px 0" }}>{historyLine(e)} <span style={{ color: "#64748b" }}>· {when(e.at)}</span></li>
          ))}
        </ol>
      )}
    </div>
  );
}
