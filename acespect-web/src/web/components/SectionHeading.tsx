import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ReportEditContext } from "./EditableText";

/**
 * The report's headings as the reviewer edited them for this inspection (item 13; Inspection.sectionHeadings): a section's own heading
 * under its key, one of the template's part headings under "PART::<heading>". The report page provides them, so the PDF and the Word file
 * (read from that page) print them too. No entry: the template's heading.
 */
export const ReportHeadingsContext = createContext<Record<string, string>>({});

export const PART_SLOT = "PART::";
/** Where a heading is kept: a section's own heading under its key; a template part heading (inside a section's text) by its text. */
export const partSlot = (title: string): string => `${PART_SLOT}${title}`;

/** A heading as printed: the reviewer's text, else the template's. */
export function headingText(headings: Record<string, string> | undefined, slot: string | undefined, template: string): string {
  return (slot && headings?.[slot]?.trim()) || template;
}

/** The headings of this report page (for headings printed outside a heading component, e.g. the Condition Summary's names). */
export function useHeadings(): Record<string, string> {
  return useContext(ReportHeadingsContext);
}

/**
 * One heading's text. In the reviewer's preview (a ReportEditContext with `saveHeading`), click it to type a heading of the inspection's
 * own; Enter or Save keeps it, Esc cancels, "Reset" goes back to the template's. It can never be empty. Anywhere else: the text alone.
 */
export function HeadingText({ slot, template }: { slot: string | undefined; template: string }) {
  const headings = useContext(ReportHeadingsContext);
  const edit = useContext(ReportEditContext);
  const shown = headingText(headings, slot, template);
  const changed = shown !== template;
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (draft !== null) input.current?.focus(); }, [draft !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!slot || !edit?.saveHeading) return <>{shown}</>;
  if (!edit.editable) {
    return <span title={edit.lockedReason ?? "This section is approved. Reopen it to edit its heading."} data-heading-slot={slot} data-heading-locked="">{shown}</span>;
  }
  const save = async (text: string | null) => {
    if (text !== null && !text.trim()) { setError("A heading cannot be empty."); return; }
    if (text !== null && text.trim() === shown) { setDraft(null); setError(null); return; }
    setBusy(true);
    setError(null);
    try {
      await edit.saveHeading!(slot, template, text === null ? null : text.trim());
      setDraft(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  if (draft === null) {
    return (
      <span
        data-heading-slot={slot}
        {...(changed ? { "data-heading-edited": "" } : {})}
        title={changed ? `Click to edit this heading (the template's: "${template}")` : "Click to edit this heading for this inspection"}
        style={{ cursor: "text", borderRadius: 3, boxShadow: changed ? "0 0 0 1px #c4b5fd" : undefined }}
        onClick={() => { setDraft(shown); setError(null); }}
      >
        {shown}
      </span>
    );
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); void save(draft); }
    if (e.key === "Escape") { e.preventDefault(); setDraft(null); setError(null); }
  };
  return (
    <span data-heading-editor={slot} style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontWeight: 400 }}>
      <input
        ref={input}
        value={draft}
        maxLength={200}
        aria-label="Heading"
        onChange={(e) => { setDraft(e.target.value); if (e.target.value.trim()) setError(null); }}
        onKeyDown={onKey}
        style={{ font: "inherit", fontWeight: 700, minWidth: 220, padding: "2px 6px", border: "1px solid #60a5fa", borderRadius: 4 }}
      />
      <button type="button" data-action="heading-save" disabled={busy || !draft.trim()} onClick={() => void save(draft)} style={{ fontSize: 12 }}>{busy ? "Saving…" : "Save"}</button>
      <button type="button" data-action="heading-cancel" disabled={busy} onClick={() => { setDraft(null); setError(null); }} style={{ fontSize: 12 }}>Cancel</button>
      {changed && (
        <button type="button" data-action="heading-reset" disabled={busy} title={`Back to the template's heading: "${template}"`} onClick={() => void save(null)} style={{ fontSize: 12 }}>
          Reset to “{template}”
        </button>
      )}
      {(error || !draft.trim()) && <span role="alert" style={{ color: "#b91c1c", fontSize: 12 }}>{error ?? "A heading cannot be empty."}</span>}
    </span>
  );
}
