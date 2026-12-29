import { Send, Smartphone } from "lucide-react";
import { sentFromPhoneAt, type Inspection } from "../mockData";
import { whenInMelbourne } from "../when";

/** Under a draft's status in the lists: its inspector has sent it in from the phone, and still has to send it for review. */
export function SentFromPhone({ inspection }: { inspection: Pick<Inspection, "status" | "returned" | "submittedFromPhoneAt"> }) {
  const at = sentFromPhoneAt(inspection);
  if (!at) return null;
  return (
    <span
      data-sent-from-phone=""
      title={`Sent in from the phone on ${whenInMelbourne(at)}. Its inspector still has to send it for review from the website.`}
      style={{ display: "flex", alignItems: "center", gap: "4px", marginTop: "4px", fontSize: "11px", fontWeight: 600, color: "#1d4ed8", whiteSpace: "nowrap" }}
    >
      <Smartphone size={11} /> Sent from phone
    </span>
  );
}

/** Opens the confirmation for sending it for review in the inspector's place (admins). */
export function MoveToReviewButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      data-move-open=""
      onClick={onClick}
      title="Send it for review yourself, without waiting for the inspector"
      style={{ height: "30px", padding: "0 12px", borderRadius: "8px", background: "white", border: "1.5px solid #93c5fd", cursor: "pointer", display: "flex", alignItems: "center", gap: "6px", color: "#1d4ed8", fontSize: "12px", fontWeight: 600, flexShrink: 0 }}
    >
      <Send size={14} />
      Move to review
    </button>
  );
}

/** On the review page of a draft its inspector sent in from the phone: why it still says Draft, and moving it on. */
export function SentFromPhoneBanner({ at, inspectorName, onMove }: { at: string; inspectorName: string; onMove: (() => void) | null }) {
  return (
    <div data-phone-banner="" role="status" style={{ flexShrink: 0, background: "#eff6ff", borderBottom: "1px solid #bfdbfe", padding: "8px 24px", display: "flex", alignItems: "center", gap: "10px", fontSize: "12px", color: "#1e3a8a" }}>
      <Smartphone size={14} style={{ flexShrink: 0 }} />
      <span style={{ flex: 1 }}>
        <strong>{inspectorName} sent it in from the phone</strong> on {whenInMelbourne(at)}. It stays a draft until they send it for review from the website.
      </span>
      {onMove && <MoveToReviewButton onClick={onMove} />}
    </div>
  );
}
