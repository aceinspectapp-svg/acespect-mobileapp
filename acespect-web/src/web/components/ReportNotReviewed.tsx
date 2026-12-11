import { useEffect, useRef } from "react";
import { FileText } from "lucide-react";
import { notApprovedPreview, REPORT_NOT_REVIEWED_TITLE, type ReportReview } from "../reportReview";

/** What the dialog and the page message need: the message for the case, and the sections not approved yet (none while with the inspector). */
export type NotReviewed = Pick<ReportReview, "message" | "notApproved">;

/**
 * "Report can't be generated yet": the inspection is back with its inspector, or has sections that are not approved (reportReview.ts, the
 * same rule the server applies; each case has its own message).
 * Shown as a dialog by the review page's Report button, and in place of the report on the report page (/report/:id). No override.
 */

/** The message and the sections not approved yet (at most 8, then "+N more"). */
export function ReportNotReviewedBody({ review: { message, notApproved } }: { review: NotReviewed }) {
  const { shown, more } = notApprovedPreview(notApproved);
  return (
    <>
      <p data-report-not-reviewed-message="" style={{ margin: 0, fontSize: "14px", color: "#334155", lineHeight: 1.5 }}>{message}</p>
      {shown.length > 0 && (
        <div data-report-not-approved="" style={{ marginTop: "12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "8px", padding: "10px 12px", textAlign: "left", fontSize: "13px", color: "#374151" }}>
          <strong style={{ color: "#1a2a4a" }}>Not approved yet:</strong>
          <ul style={{ margin: "6px 0 0", paddingLeft: "18px" }}>
            {shown.map((name, i) => <li key={`${i}-${name}`}>{name}</li>)}
          </ul>
          {more > 0 && <div data-report-not-approved-more="" style={{ marginTop: "4px", color: "#64748b" }}>+{more} more</div>}
        </div>
      )}
    </>
  );
}

/** The review page's dialog. One button: OK. */
export function ReportNotReviewedDialog({ review, onClose }: { review: NotReviewed; onClose: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ok.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      data-report-not-reviewed-dialog=""
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-not-reviewed-title"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "16px" }}
    >
      <div style={{ background: "white", borderRadius: "12px", width: "100%", maxWidth: "460px", boxShadow: "0 20px 50px rgba(15,23,42,0.25)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", padding: "16px 20px", borderBottom: "1px solid #f1f5f9" }}>
          <FileText size={18} color="#1a2a4a" />
          <h2 id="report-not-reviewed-title" style={{ margin: 0, fontSize: "16px", fontWeight: 700, color: "#1a2a4a" }}>{REPORT_NOT_REVIEWED_TITLE}</h2>
        </div>
        <div style={{ padding: "16px 20px" }}>
          <ReportNotReviewedBody review={review} />
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", padding: "12px 20px", borderTop: "1px solid #f1f5f9", background: "#f8fafc" }}>
          <button
            ref={ok}
            type="button"
            data-report-not-reviewed-ok=""
            onClick={onClose}
            style={{ height: "34px", padding: "0 18px", borderRadius: "8px", border: "none", background: "#1a2a4a", color: "white", cursor: "pointer", fontSize: "13px", fontWeight: 600 }}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

/** The report page's message, in place of the report body and its download buttons. */
export function ReportNotReviewedNotice({ review }: { review: NotReviewed }) {
  return (
    <div className="report-toolbar" data-report-not-reviewed="" role="alert"
      style={{ maxWidth: "820px", margin: "0 auto", background: "white", borderRadius: "10px", border: "1px solid #e5e7eb", padding: "28px 24px", textAlign: "center", color: "#1a2a4a", fontFamily: "Inter, system-ui, sans-serif" }}>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", fontSize: "15px", fontWeight: 800, marginBottom: "8px" }}><FileText size={16} /> {REPORT_NOT_REVIEWED_TITLE}</div>
      <div style={{ maxWidth: "520px", margin: "0 auto" }}>
        <ReportNotReviewedBody review={review} />
      </div>
    </div>
  );
}
