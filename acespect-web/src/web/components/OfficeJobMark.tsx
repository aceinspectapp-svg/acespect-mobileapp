import { Building2, Clock, Pencil } from "lucide-react";
import type { Inspection } from "../mockData";
import { canChangeOfficeJob } from "../officeJobs";
import { canChangePostType } from "../preparing";

const line: React.CSSProperties = { display: "flex", alignItems: "center", gap: "4px", marginTop: "4px", fontSize: "11px", fontWeight: 600, whiteSpace: "nowrap" };

/** Under a draft's status in the admin's list: made by the office, and not opened by its inspector yet (a post-dilapidation: nothing saved in it). */
export function NotStartedYet({ inspection }: { inspection: Inspection }) {
  const post = canChangePostType(inspection);
  if (!post && !canChangeOfficeJob(inspection)) return null;
  return (
    <span
      data-not-started=""
      title={post ? "Sent to its inspector, who has saved nothing in it yet. Until then its property type can be changed." : "Sent to its inspector, who has not opened it yet. Until then it can be changed or cancelled."}
      style={{ ...line, color: "#b45309" }}
    >
      <Clock size={11} /> Not started yet
    </span>
  );
}

/** Under a draft's status in the inspector's list: made by the office for them, and nothing done in it yet. */
export function NewFromTheOffice({ inspection }: { inspection: Pick<Inspection, "officeJob"> }) {
  if (!inspection.officeJob) return null;
  return (
    <span data-from-office="" title="The office has sent you this inspection, with the job details filled in." style={{ ...line, color: "#1d4ed8" }}>
      <Building2 size={11} /> New from the office
    </span>
  );
}

/** Opens the window to change or cancel it (admins). `title`: what can be changed, when that is less. */
export function ChangeOfficeJobButton({ title = "Change the details or the type, choose another inspector, or cancel it", onClick }: { title?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      data-change-job=""
      onClick={onClick}
      title={title}
      style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "5px 12px", borderRadius: "7px", background: "white", color: "#374151", fontSize: "12px", fontWeight: 600, border: "1px solid #e5e7eb", cursor: "pointer", whiteSpace: "nowrap" }}
    >
      <Pencil size={12} /> Change
    </button>
  );
}

/** On the page of one that is not started: why there is hardly anything in it yet, and changing it. */
export function NotStartedBanner({ inspectorName, onChange }: { inspectorName: string; onChange: () => void }) {
  return (
    <div data-not-started-banner="" role="status" style={{ flexShrink: 0, background: "#fffbeb", borderBottom: "1px solid #fde68a", padding: "8px 24px", display: "flex", alignItems: "center", gap: "10px", fontSize: "12px", color: "#92400e" }}>
      <Clock size={14} style={{ flexShrink: 0 }} />
      <span style={{ flex: 1 }}><strong>Not started yet.</strong> {inspectorName} has not opened this inspection, so it holds only the job details.</span>
      <ChangeOfficeJobButton onClick={onChange} />
    </div>
  );
}
