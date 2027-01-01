import type { ReactNode } from "react";
import { useAppData } from "../data";
import { placeText, type NumberCheck, type NumberPlace } from "../jobNumbers";
import { Field, input, Note } from "./Dialog";

/** How many places are named. */
const SHOWN = 3;
const link: React.CSSProperties = { border: "none", background: "transparent", padding: 0, color: "#2563eb", fontSize: "13px", fontWeight: 600, cursor: "pointer" };

/** Where a job number is used already, each with its client and address to copy when there is a form to copy them into. */
export function NumberPlaces({ places, disabled = false, onCopy }: { places: NumberPlace[]; disabled?: boolean; onCopy?: (from: NumberPlace) => void }) {
  return (
    <>
      {places.slice(0, SHOWN).map((p) => (
        <span key={p.kind + p.id} data-number-place={p.kind} style={{ display: "block", marginTop: "6px" }}>
          <b>{p.jobNo}</b> · {placeText(p)}{" "}
          {onCopy && p.client && p.address && <button type="button" data-copy-job="" disabled={disabled} onClick={() => onCopy(p)} style={link}>Copy client and address</button>}
        </span>
      ))}
      {places.length > SHOWN && <span style={{ display: "block", marginTop: "6px" }}>{places.length - SHOWN} more with this number.</span>}
    </>
  );
}

const day = (at: string) => new Date(at).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * Under a job number that has been used: where, and that somebody else has to approve using it again. `children`: the box for the reason and
 * the button, while there is something to ask. Nothing when the number is free.
 */
export function NumberUsedNote({ check, disabled, later, onCopy, children }: {
  check: NumberCheck | null;
  disabled?: boolean;
  /** Where approval is asked for, when that is not here. */
  later?: string;
  onCopy?: (from: NumberPlace) => void;
  children?: ReactNode;
}) {
  const { currentUser } = useAppData();
  if (!check) return null;
  const { places, needsApproval, request } = check;
  const waiting = request?.status === "pending";
  if (!needsApproval) {
    if (request?.status === "approved") return <Note data-number-used="approved">✓ {request.decidedBy} approved using {request.jobNo} again{request.note ? `: “${request.note}”` : "."}</Note>;
    // The job has the number already, or the other ones are stages of the same building.
    const stages = places.length > 0 && places.every((p) => p.stageId) && !waiting;
    return stages ? (
      <Note data-number-used="stages">
        This job number is already in the app, for another stage of the same building. You can use it for this stage too.
        <NumberPlaces places={places} disabled={disabled} onCopy={onCopy} />
      </Note>
    ) : null;
  }
  return (
    <Note tone="warning" data-number-used={waiting ? "waiting" : "used"}>
      <b>This job number has already been used.</b> {currentUser?.role === "admin" ? "Another admin" : "An admin"} has to approve using it again{later ? ` before the job can be sent. ${later}` : "."}
      <NumberPlaces places={places} disabled={disabled} onCopy={onCopy} />
      {waiting && <span data-number-waiting="" style={{ display: "block", marginTop: "8px" }}><b>Waiting for approval:</b> {request.mine ? "you" : request.askedBy} asked on {day(request.askedAt)}.</span>}
      {request?.status === "declined" && <span data-number-declined="" style={{ display: "block", marginTop: "8px" }}><b>Declined</b> by {request.decidedBy}. Use another number, or ask again.{request.note && <span style={{ display: "block" }}>Reason: {request.note}</span>}</span>}
      {!waiting && children && <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "8px", alignItems: "flex-start" }}>{children}</div>}
    </Note>
  );
}

/** Why the number is used again: the admin reads it. */
export function NumberReason({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (reason: string) => void }) {
  return (
    <div style={{ width: "100%" }}>
      <Field label="Why use it again? (optional, the admin reads it)">
        <input data-number-reason="" value={value} disabled={disabled} maxLength={500} placeholder="e.g. a second visit to the same property" onChange={(e) => onChange(e.target.value)} style={{ ...input, background: "white" }} />
      </Field>
    </div>
  );
}
