import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import {
  ArrowLeft, CheckCircle, RotateCcw, Send, ChevronRight, ChevronDown,
  Image as ImageIcon, Images, FileText, AlertTriangle, Layers, Save, Plus, X,
} from "lucide-react";
import {
  statusConfigOf,
  isReturned,
  sentFromPhoneAt,
  REVIEW_STATUS_CONFIG,
  type FormSection,
  type Inspection,
  type SectionReviewStatus,
  type User,
} from "../../mockData";
import { canEditInspection, canMoveToReview, canReturnToInspector } from "../../reviewerQueue";
import { ReturnToInspectorDialog } from "../../components/ReturnToInspectorDialog";
import { MoveToReviewDialog } from "../../components/MoveToReviewDialog";
import { MoveToReviewButton, SentFromPhoneBanner } from "../../components/SentFromPhone";
import { NotStartedBanner } from "../../components/OfficeJobMark";
import { ChangeOfficeJobDialog } from "../../components/ChangeOfficeJobDialog";
import { canChangeOfficeJob, oneLineAddress } from "../../officeJobs";
import { getReportLock } from "../../finalReports";
import { useAppData, useInspectionDetail } from "../../data";
import { PostDilapPreview, PostDilapReviewPanel, isPostDilapKey, useInspectionOriginal } from "../../postdilap/PostDilapReport";
import { withOriginalNames } from "../../postdilap/wording";
import { AuditHistoryButton } from "../../components/AuditHistoryButton";
import { StatusBadge } from "../../components/WebLayout";
import { ReportCover } from "../../components/ReportCover";
import { isConstructionInspection, jobInfoFieldsFor } from "./jobInfoFields";
import { propertyLine } from "../../propertyLine";
import { ReportDescription } from "../../components/ReportDescription";
import { ReportScope } from "../../components/ReportScope";
import { ReportAgreement } from "../../components/ReportAgreement";
import { printsAgreement } from "../../reportAgreement";
import { ReportConditions } from "../../components/ReportConditions";
import { ReportSection } from "../../components/ReportSection";
import { ReportWordingStyleContext } from "../../components/reportKit";
import { wordingFor } from "../../wording/registry";
import { printedHeading } from "../../wording/types";
import { linesForEditing, printedLines, unprintedFixedLines } from "../../savedText";
import { isPrePurchaseCommercial, isPrePurchaseLayout, PPI_SECTION_ORDER } from "../../prepurchase/PrePurchaseReport";
import { attentionContacts, buildReportHeader, defaultPurposeFor, isSingleStorey, withExcludedPhotosRemoved, withoutDeletedPhotos, withoutNoDefectsSentence, type AttentionContact } from "../../report";
import { ReportHeadingsContext } from "../../components/SectionHeading";
import { SectionFieldEditor, PhotoUploadContext, AreaContext } from "../../components/SectionFieldEditor";
import { constructionSectionText, isConstructionKey } from "../../construction/sectionText";
import { Cover as ConstructionCover, ConstructionSectionPreview, useConstructionReport } from "../../construction/ConstructionReport";
import { constructionPhotoGroups, withPhotoAdded, type PhotoGroup } from "../../construction/photoGroups";
import { ConstructionPhotoPicker } from "../../components/ConstructionPhotoPicker";
import { ReviewerPhotoPanel } from "../../components/ReviewerPhotoPanel";
import { InspectionPhotosWindow } from "../../components/InspectionPhotosWindow";
import { withoutPhotos, withPhotosBack } from "../../deletedPhotos";
import { PhotoLightbox } from "../../components/PhotoLightbox";
import { inspectionPhotoSources, photosAfterAnswers } from "../../photoGallery";
import { toolGroups, withPhotoAdded as withPhotoPutBack } from "../../photoToolGroups";
import { answerPhotoUrls, photoKey } from "../../reportParts";
import { REMOVED_PHOTOS_KEY, removedAfterSave, removedNow, removedPhotosOf, restoredNow, restorePlace, type RemovedNow } from "../../removedPhotos";
import { RemovedPhotosBox } from "../../components/RemovedPhotosBox";
import { FRONT_PHOTOS_KEY } from "../../photoChoices";
import { PreviousStageSection } from "../../components/PreviousStageSection";
import { unanswered, withoutOwnRequirements } from "../../previousStage/logic";
import { ActiveTemplate, AnswerTree, AnswerValue, TemplateFieldOption, flattenSectionToDraft, fetchActiveTemplate, incompleteDefects, listMissingItems } from "../../templateFields";
import { startedOnOlderForm, withConstructionAge } from "../../constructionAge";
import { markOlderForm, withAutoAnswers } from "../../defectQuestion";
import { missingSections } from "../../missingSections";
import { inspectionIdFromTitle, propertyIdFromTitle } from "../../constants/inspectionData";
import { reportProfileOf } from "../../wording/profile";
import { api, resolveMediaUrl } from "../../api";
import { openReportPage, reportPagePath, requestReport } from "../../reportPage";
import { whenInMelbourne } from "../../when";
import { ReportNotReviewedDialog, type NotReviewed } from "../../components/ReportNotReviewed";
import { ChangedBadge, ChangedSectionCompare, ResubmittedBanner } from "../../components/ReviewRound";
import { SendToDialog } from "../../components/SendToDialog";
import { ComparedWith } from "../../components/ComparedWith";
import { InspectionPeople } from "../../components/InspectionPeople";
import { changeMark, latestResubmission, previousFor, type InspectionHistory } from "../../reviewRound";
import { anatomy, applyEdits, diffEdits, hasEdits, joinLines, type TextEdits } from "../../textEdits";
import { EditableText, ReportEditContext, type ReportEditApi } from "../../components/EditableText";
import { ReportTextEditor } from "../../components/ReportTextEditor";
import { InlineText } from "../../components/InlineText";
import { useDescriptionContent } from "../../components/ReportDescription";

/* ─── helpers ─────────────────────────────────────────────────────── */
function formatFieldKey(key: string): string {
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, s => s.toUpperCase())
    .trim();
}

function formatFieldValue(val: unknown): string {
  if (val === null || val === undefined) return "—";
  // a list of people (Job Information's attention names and emails) reads as "Jane Smith jane@example.com, ..."
  if (Array.isArray(val)) return val.map((x) => (x && typeof x === "object" ? Object.values(x).filter(Boolean).join(" ") : String(x))).join(", ");
  if (typeof val === "boolean") return val ? "Yes" : "No";
  return String(val);
}

/* ─── column 1: section list item ───────────────────────────────────*/
function SectionListItem({
  section,
  isSelected,
  onClick,
  pendingItems = [],
  mark = null,
  round = 0,
  wholeName = false,
}: {
  section: FormSection;
  isSelected: boolean;
  onClick: () => void;
  /** The name over as many lines as it needs: the parts of an original report differ only at the end ("Warehouse - walls ... (First Floor)"). */
  wholeName?: boolean;
  /** Changed / added by the inspector in the current review round (reviewRound.ts). */
  mark?: "changed" | "new" | null;
  round?: number;
  /** Required answers the inspector still hasn't given (see listMissingItems) -- empty when there's nothing outstanding. */
  pendingItems?: string[];
}) {
  const rc = REVIEW_STATUS_CONFIG[section.reviewStatus];
  return (
    <button
      onClick={onClick}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        gap: "10px",
        padding: "11px 14px",
        background: isSelected ? "#f0f4ff" : "transparent",
        border: "none",
        borderLeft: isSelected ? "3px solid #2563eb" : "3px solid transparent",
        borderBottom: "1px solid #f9fafb",
        cursor: "pointer",
        textAlign: "left",
        transition: "background 0.12s",
        boxSizing: "border-box",
      }}
      onMouseEnter={e => {
        if (!isSelected) e.currentTarget.style.background = "#f8fafc";
      }}
      onMouseLeave={e => {
        if (!isSelected) e.currentTarget.style.background = "transparent";
      }}
    >
      <span style={{ fontSize: "18px", lineHeight: 1, flexShrink: 0 }}>{section.icon}</span>
      <div style={{ flex: 1, overflow: "hidden" }}>
        <p title={section.name} style={{
          fontSize: "13px",
          fontWeight: isSelected ? 600 : 500,
          color: isSelected ? "#2563eb" : "#1a2a4a",
          margin: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: wholeName ? "normal" : "nowrap",
          overflowWrap: wholeName ? "anywhere" : undefined, // "Garage/Carport/Loading Bay" has one long word
        }}>
          {section.name}
        </p>
        <span style={{
          fontSize: "10px",
          fontWeight: 700,
          padding: "1px 6px",
          borderRadius: "8px",
          background: rc.bg,
          color: rc.color,
          marginTop: "3px",
          display: "inline-block",
        }}>
          {rc.label}
        </span>
        {mark && <ChangedBadge mark={mark} round={round} />}
        {!!section.pendingPhotos && (
          <p data-photos-to-come="" style={{ fontSize: "10px", color: "#b45309", margin: "3px 0 0", lineHeight: 1.35 }} title="The phone sent this section's text first; these photos have not reached the server yet.">
            {section.pendingPhotos} photo{section.pendingPhotos === 1 ? "" : "s"} still to come from the phone
          </p>
        )}
        {pendingItems.length > 0 && (
          <p style={{ fontSize: "10px", color: "#dc2626", margin: "3px 0 0", lineHeight: 1.35, whiteSpace: "normal" }} title={pendingItems.join("\n")}>
            Pending: {pendingItems.slice(0, 2).join(", ")}
            {pendingItems.length > 2 ? ` +${pendingItems.length - 2} more` : ""}
          </p>
        )}
      </div>
      <ChevronRight size={13} color={isSelected ? "#2563eb" : "#94a3b8"} />
    </button>
  );
}

/* ─── column 2: form content renderers ──────────────────────────────*/
function FieldsView({ section }: { section: FormSection }) {
  // The reviewer's backup of removed photos and their front photo stars are kept in `fields` too (removedPhotos.ts, photoChoices.ts);
  // they are not recorded answers.
  const entries = Object.entries(section.fields).filter(([key]) => key !== REMOVED_PHOTOS_KEY && key !== FRONT_PHOTOS_KEY);
  if (entries.length === 0) return <EmptyState message="No fields recorded" />;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0" }}>
      {entries.map(([key, val], idx) => (
        <div key={key} style={{
          display: "flex",
          alignItems: "flex-start",
          gap: "12px",
          padding: "10px 16px",
          borderBottom: idx < entries.length - 1 ? "1px solid #f1f5f9" : "none",
        }}>
          <span style={{
            fontSize: "11px",
            fontWeight: 600,
            color: "#94a3b8",
            minWidth: "140px",
            flexShrink: 0,
            paddingTop: "1px",
          }}>
            {formatFieldKey(key)}
          </span>
          <span style={{ fontSize: "13px", fontWeight: 500, color: "#1a2a4a" }}>
            {formatFieldValue(val)}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ─── Job Information: editable field data (feeds the report header) ── */
// Keys deliberately match buildReportHeader's own field names (report.ts) --
// this form edits the report cover's override fields, not the inspector
// template's own answer keys, so a value entered here always lands exactly
// where the generated report reads it from.

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  borderRadius: "8px",
  border: "1.5px solid #e5e7eb",
  background: "white",
  fontSize: "13px",
  color: "#1a2a4a",
  fontFamily: "Inter, -apple-system, sans-serif",
  outline: "none",
  boxSizing: "border-box",
  transition: "border-color 0.12s",
};

function asDraftString(v: unknown, fallback = ""): string {
  if (v === undefined || v === null || v === "") return fallback;
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}
/** A Job Information draft value: text, a multi-select's choices, or the attention people. */
type JobInfoDraftValue = string | string[] | AttentionContact[];
const BLANK_CONTACT: AttentionContact = { name: "", email: "" };
const contactsOf = (v: JobInfoDraftValue | undefined): AttentionContact[] =>
  Array.isArray(v) && v.length && typeof v[0] === "object" ? (v as AttentionContact[]) : [BLANK_CONTACT];
/** What is saved: each name and email trimmed, and a pair left blank dropped. */
const contactsToSave = (v: JobInfoDraftValue | undefined): AttentionContact[] =>
  contactsOf(v).map((c) => ({ name: c.name.trim(), email: c.email.trim() })).filter((c) => c.name || c.email);

function asDraftArray(v: unknown, fallback: string[] = []): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
  if (typeof v === "string" && v.trim()) return [v];
  return fallback;
}

/**
 * A field this form edits as free text by default, but whose template
 * definition (job-info's own template, same one the inspector's app reads)
 * says it's actually a select/multiselect -- "Weather" is the only current
 * example. Detected generically, by key, rather than hardcoded, so any
 * future job-info select field picks up the same treatment automatically.
 */
const SELECT_TYPES = new Set(["chip-multiselect", "tile-multiselect", "pill-select", "select-tiles", "color-select"]);

function JobInfoFieldsForm({
  section,
  inspection,
  inspector,
  template,
  onSave,
  onDirtyChange,
}: {
  section: FormSection;
  inspection: Inspection;
  inspector: User | undefined;
  template: ActiveTemplate | null | undefined;
  onSave: (fields: Record<string, unknown>) => Promise<void>;
  /** Told whether there are edits not saved yet (the page's Approve waits for them). */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  // only the fields this report type's cover reads (Dilapidation and Construction differ)
  const JOB_INFO_FIELDS = jobInfoFieldsFor(inspection);
  const [draft, setDraft] = useState<Record<string, JobInfoDraftValue>>({});
  // Snapshot of what `draft` was seeded to, so "dirty" reflects the
  // reviewer's own edits rather than flipping true just because a fallback
  // (e.g. inspection.jobNo standing in for an unset report override) differs
  // from the literal, possibly-empty stored value.
  const [baseline, setBaseline] = useState<Record<string, JobInfoDraftValue>>({});
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // Same fallback chain buildReportHeader (report.ts) applies when rendering
  // the actual report, so what the reviewer sees here always matches what
  // would be printed right now if they hit Submit without changing anything.
  function seed(key: string): JobInfoDraftValue {
    const raw = (section.fields as Record<string, unknown>)[key];
    switch (key) {
      case "attention": {
        // one blank pair to start with, so the two fields are there to fill in
        const people = attentionContacts(section.fields as Record<string, unknown>);
        return people.length ? people : [BLANK_CONTACT];
      }
      case "date":
        return asDraftString(raw, inspection.date);
      case "clientName":
        return asDraftString(raw, inspection.client);
      case "yourReference":
      case "jobNo":
        return asDraftString(raw, inspection.jobNo);
      case "address":
        return asDraftString(raw, propertyLine(inspection));
      case "weather": {
        // `section.fields.weather` is a flattened *display* string ("sunny,
        // dry" -- built for the old plain-text report line), not the raw
        // option codes a multi-select needs -- treating it as one option
        // called "sunny, dry" left every checkbox unchecked. The raw codes
        // live in `section.answers.weather`. Once a reviewer saves through
        // this dropdown, `fields.weather` becomes a real array and takes
        // over, same override precedence every other field here follows.
        const fromAnswers = asDraftArray((section.answers as AnswerTree | null)?.weather);
        return Array.isArray(raw) ? asDraftArray(raw, fromAnswers) : fromAnswers;
      }
      case "inspector":
        return asDraftString(raw, inspector?.name ?? "");
      case "inspectorRegistration":
        return asDraftString(raw, inspector?.licenseNumber ?? "");
      case "purpose":
        return asDraftString(
          raw,
          defaultPurposeFor(
            inspection,
            asDraftString((section.fields as Record<string, unknown>).inspector, inspector?.name ?? ""),
            asDraftString((section.fields as Record<string, unknown>).inspectorRegistration, inspector?.licenseNumber ?? ""),
          ),
        );
      default:
        return asDraftString(raw);
    }
  }

  // Reseed the draft whenever the reviewer switches to a different section.
  useEffect(() => {
    const seeded = Object.fromEntries(JOB_INFO_FIELDS.map(({ key }) => [key, seed(key)]));
    setDraft(seeded);
    setBaseline(seeded);
    setSavedAt(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section.id, inspection.type]);

  const dirty = JOB_INFO_FIELDS.some(
    ({ key }) => JSON.stringify(draft[key] ?? "") !== JSON.stringify(baseline[key] ?? ""),
  );
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDirtyChange?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleSave() {
    setSaving(true);
    try {
      // a job number left as the inspection's own is no correction: nothing is kept, so the report keeps following the inspection's
      await onSave({
        ...draft,
        ...(JOB_INFO_FIELDS.some((f) => f.key === "jobNo") ? { jobNo: asDraftString(draft.jobNo).trim() === inspection.jobNo.trim() ? "" : asDraftString(draft.jobNo).trim() } : {}),
        ...(JOB_INFO_FIELDS.some((f) => f.key === "attention") ? { attention: contactsToSave(draft.attention) } : {}),
      });
      setBaseline(draft);
      setSavedAt(Date.now());
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "14px 16px" }}>
      {JOB_INFO_FIELDS.map(({ key, label, type }) => {
        if (type === "contacts") {
          return <AttentionContactsEditor key={key} value={contactsOf(draft[key])} onChange={(next) => setDraft((prev) => ({ ...prev, [key]: next }))} />;
        }
        const templateField = template?.fields.find((f) => f.key === key);
        const isSelect = !!templateField && SELECT_TYPES.has(templateField.type);
        return (
          <div key={key}>
            <label style={{ fontSize: "11px", fontWeight: 600, color: "#94a3b8", display: "block", marginBottom: "4px" }}>
              {label}
            </label>
            {isSelect ? (
              <MultiSelectDropdown
                options={templateField!.options ?? []}
                value={asDraftArray(draft[key])}
                onChange={(next) => setDraft((prev) => ({ ...prev, [key]: next }))}
              />
            ) : type === "textarea" ? (
              <textarea
                rows={3}
                value={asDraftString(draft[key])}
                onChange={(e) => setDraft((prev) => ({ ...prev, [key]: e.target.value }))}
                style={{ ...inputStyle, resize: "vertical" }}
                onFocus={(e) => (e.currentTarget.style.borderColor = "#2563eb")}
                onBlur={(e) => (e.currentTarget.style.borderColor = "#e5e7eb")}
              />
            ) : (
              <input
                type={type}
                value={asDraftString(draft[key])}
                onChange={(e) => setDraft((prev) => ({ ...prev, [key]: e.target.value }))}
                style={inputStyle}
                onFocus={(e) => (e.currentTarget.style.borderColor = "#2563eb")}
                onBlur={(e) => (e.currentTarget.style.borderColor = "#e5e7eb")}
              />
            )}
          </div>
        );
      })}
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginTop: "4px" }}>
        <button
          onClick={handleSave}
          disabled={!dirty || saving}
          style={{
            padding: "8px 16px",
            borderRadius: "8px",
            background: !dirty || saving ? "#94a3b8" : "#1a2a4a",
            color: "white",
            fontSize: "12px",
            fontWeight: 700,
            border: "none",
            cursor: !dirty || saving ? "not-allowed" : "pointer",
            display: "flex",
            alignItems: "center",
            gap: "6px",
          }}
        >
          <Save size={13} />
          {saving ? "Saving…" : "Save Changes"}
        </button>
        {!dirty && savedAt && (
          <span style={{ fontSize: "11px", color: "#16a34a", fontWeight: 600 }}>Saved</span>
        )}
      </div>
    </div>
  );
}

/**
 * Job Information's optional "Attention Name" / "Attention Email" (Dec 2026). A reviewer can add more people with "Add another attention";
 * each prints "Attn: <name>" then "Via email: <email>" under the client's name on the report's cover (report.ts clientNoteLines).
 */
function AttentionContactsEditor({ value, onChange }: { value: AttentionContact[]; onChange: (next: AttentionContact[]) => void }) {
  const many = value.length > 1;
  const change = (i: number, patch: Partial<AttentionContact>) => onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  // the last pair is cleared rather than removed, so the two fields stay on the form
  const remove = (i: number) => onChange(many ? value.filter((_, j) => j !== i) : [BLANK_CONTACT]);
  const labelStyle: React.CSSProperties = { fontSize: "11px", fontWeight: 600, color: "#94a3b8", display: "block", marginBottom: "4px" };
  const linkButton: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: "4px", padding: 0, border: "none", background: "none", fontSize: "12px", fontWeight: 600, cursor: "pointer" };
  return (
    <div data-attention-editor="" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {value.map((c, i) => {
        const n = many ? ` ${i + 1}` : "";
        return (
          <div key={i} data-attention-entry="" style={{ display: "flex", flexDirection: "column", gap: "12px", ...(many ? { padding: "10px", border: "1px dashed #e5e7eb", borderRadius: "8px" } : {}) }}>
            <div>
              <label style={labelStyle}>Attention Name{n}</label>
              <input type="text" aria-label={`Attention Name${n}`} value={c.name} onChange={(e) => change(i, { name: e.target.value })} style={inputStyle}
                onFocus={(e) => (e.currentTarget.style.borderColor = "#2563eb")} onBlur={(e) => (e.currentTarget.style.borderColor = "#e5e7eb")} />
            </div>
            <div>
              <label style={labelStyle}>Attention Email{n}</label>
              <input type="email" aria-label={`Attention Email${n}`} value={c.email} onChange={(e) => change(i, { email: e.target.value })} style={inputStyle}
                onFocus={(e) => (e.currentTarget.style.borderColor = "#2563eb")} onBlur={(e) => (e.currentTarget.style.borderColor = "#e5e7eb")} />
            </div>
            {(many || c.name || c.email) && (
              <button type="button" onClick={() => remove(i)} aria-label={`Remove attention${n}`} style={{ ...linkButton, color: "#dc2626", alignSelf: "flex-start" }}>
                <X size={12} /> {many ? "Remove" : "Clear"}
              </button>
            )}
          </div>
        );
      })}
      <button type="button" onClick={() => onChange([...value, BLANK_CONTACT])} style={{ ...linkButton, color: "#2563eb", alignSelf: "flex-start" }}>
        <Plus size={13} /> Add another attention
      </button>
    </div>
  );
}

/**
 * A checkbox-list dropdown for a multi-select template field -- lets the
 * reviewer change which of the template's own defined options are selected,
 * instead of free-editing a comma-joined text string. Options and labels
 * come straight from the field's template (the same one the inspector app
 * renders), so the values offered here always match what the report can
 * actually display.
 */
function MultiSelectDropdown({
  options,
  value,
  onChange,
}: {
  options: TemplateFieldOption[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  function toggle(optionValue: string) {
    onChange(value.includes(optionValue) ? value.filter((v) => v !== optionValue) : [...value, optionValue]);
  }

  const summary = value.length === 0
    ? "Select…"
    : value.map((v) => options.find((o) => o.value === v)?.label ?? v).join(", ");

  return (
    <div ref={rootRef} style={{ position: "relative" }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          ...inputStyle,
          display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px",
          cursor: "pointer", textAlign: "left",
          color: value.length === 0 ? "#94a3b8" : "#1a2a4a",
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{summary}</span>
        <ChevronDown size={14} color="#94a3b8" style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : "none", transition: "transform 0.12s" }} />
      </button>
      {open && (
        <div style={{
          position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, zIndex: 20,
          background: "white", border: "1.5px solid #e5e7eb", borderRadius: "8px",
          boxShadow: "0 8px 24px rgba(15,23,42,0.12)", padding: "6px", maxHeight: "240px", overflowY: "auto",
        }}>
          {options.map((opt) => {
            const checked = value.includes(opt.value);
            return (
              <label
                key={opt.value}
                style={{
                  display: "flex", alignItems: "center", gap: "8px", padding: "7px 8px", borderRadius: "6px",
                  fontSize: "13px", color: "#1a2a4a", cursor: "pointer",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "#f8fafc")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
              >
                <input type="checkbox" checked={checked} onChange={() => toggle(opt.value)} style={{ cursor: "pointer" }} />
                {opt.label}
              </label>
            );
          })}
          {options.length === 0 && (
            <p style={{ fontSize: "12px", color: "#94a3b8", padding: "6px 8px", margin: 0 }}>No options defined</p>
          )}
        </div>
      )}
    </div>
  );
}

function DamageCard({ damage }: { damage: FormSection["damages"][0] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div style={{
      background: "white",
      border: "1px solid #e5e7eb",
      borderRadius: "10px",
      overflow: "hidden",
      marginBottom: "12px",
      boxShadow: "0 1px 4px rgba(0,0,0,0.04)",
    }}>
      {/* red-tinted header */}
      <div style={{
        background: "#fff5f5",
        borderLeft: "3px solid #e63329",
        padding: "10px 14px",
        display: "flex",
        alignItems: "center",
        gap: "8px",
        borderBottom: "1px solid #fee2e2",
      }}>
        <AlertTriangle size={14} color="#e63329" />
        <span style={{ fontSize: "13px", fontWeight: 700, color: "#1a2a4a" }}>{damage.type}</span>
        <div style={{ display: "flex", gap: "6px", marginLeft: "auto" }}>
          <span style={{
            fontSize: "11px", fontWeight: 600,
            background: "#f1f5f9", color: "#64748b",
            padding: "2px 8px", borderRadius: "6px",
          }}>
            {damage.widthMm}mm
          </span>
          <span style={{
            fontSize: "11px", fontWeight: 600,
            background: "#f1f5f9", color: "#64748b",
            padding: "2px 8px", borderRadius: "6px",
          }}>
            {damage.lengthMm}mm
          </span>
        </div>
      </div>
      <div style={{ padding: "12px 14px" }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 16px", marginBottom: "8px" }}>
          <div>
            <p style={{ fontSize: "10px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 2px" }}>Location</p>
            <p style={{ fontSize: "12px", color: "#374151", margin: 0 }}>{damage.location}</p>
          </div>
          <div>
            <p style={{ fontSize: "10px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 2px" }}>Direction</p>
            <p style={{ fontSize: "12px", color: "#374151", margin: 0 }}>{damage.direction}</p>
          </div>
        </div>
        {damage.notes && (
          <p style={{ fontSize: "12px", color: "#64748b", background: "#f8fafc", padding: "8px 10px", borderRadius: "6px", margin: "8px 0 0" }}>
            {damage.notes}
          </p>
        )}
        {damage.photos.length > 0 && (
          <div style={{ display: "flex", gap: "6px", marginTop: "10px", flexWrap: "wrap" }}>
            {damage.photos.map((url, i) => (
              <img
                key={i}
                src={resolveMediaUrl(url)}
                alt={`Damage photo ${i + 1}`}
                onClick={() => setOpen(i)}
                title="Click to see it large"
                style={{ width: "80px", height: "60px", objectFit: "cover", borderRadius: "10px", border: "1px solid #e5e7eb", cursor: "zoom-in" }}
              />
            ))}
          </div>
        )}
        {open !== null && open < damage.photos.length && (
          <PhotoLightbox
            items={damage.photos.map((url, i) => ({ url, where: damage.type, number: i + 1, count: damage.photos.length }))}
            index={open}
            locked={false}
            busy={false}
            onIndex={setOpen}
            onClose={() => setOpen(null)}
          />
        )}
      </div>
    </div>
  );
}

/** Why the report text cannot be edited once the inspection's final report is uploaded. */
const TEXT_LOCKED_BY_FINAL_REPORT = "A final report has been uploaded for this inspection, so its report text can no longer be edited.";

/**
 * The section's photos as thumbnails; click one to enlarge it. When `onToggle` is given, each also has the same small remove button as
 * the Report Content panel's photos: the photo is left out of the report, not deleted, and "Add back" undoes it.
 */
function PhotosGrid({ photos, excluded = [], onToggle }: { photos: string[]; excluded?: string[]; onToggle?: (url: string) => void }) {
  const [open, setOpen] = useState<number | null>(null);
  if (photos.length === 0) return null;
  return (
    <div style={{ marginTop: "16px" }}>
      <p style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.06em", margin: "0 0 10px" }}>
        <ImageIcon size={12} style={{ display: "inline", marginRight: "5px" }} />
        Photos ({photos.length})
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))", gap: "6px" }}>
        {photos.map((url, i) => {
          const out = !!onToggle && excluded.includes(url);
          return (
            <div key={i} data-photo-thumb={onToggle ? (out ? "removed" : "included") : undefined} style={{ position: "relative" }}>
              <button
                type="button"
                data-readonly-ok=""
                onClick={() => setOpen(i)}
                title="Click to enlarge"
                style={{ padding: 0, border: "none", background: "none", cursor: "zoom-in", borderRadius: "10px", overflow: "hidden", display: "block", width: "100%" }}
              >
                <img
                  src={resolveMediaUrl(url)}
                  alt={`Photo ${i + 1}`}
                  style={{
                    width: "100%",
                    aspectRatio: "4/3",
                    objectFit: "cover",
                    borderRadius: "10px",
                    border: `1px solid ${out ? "#fca5a5" : "#e5e7eb"}`,
                    display: "block",
                    opacity: out ? 0.35 : 1,
                  }}
                />
              </button>
              {onToggle && (out ? (
                <button type="button" onClick={() => onToggle(url)} title="Put this photo back in the report" style={{ position: "absolute", inset: "auto 4px 4px 4px", fontSize: "10.5px", fontWeight: 700, color: "#1d4ed8", background: "rgba(255,255,255,0.92)", border: "1px solid #93c5fd", borderRadius: "6px", padding: "2px 0", cursor: "pointer" }}>
                  Add back
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onToggle(url)}
                  title="Remove from the report"
                  aria-label="Remove from the report"
                  style={{ position: "absolute", top: "3px", right: "3px", width: "18px", height: "18px", borderRadius: "50%", background: "rgba(15,23,42,0.7)", color: "white", border: "none", cursor: "pointer", fontSize: "11px", lineHeight: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}
                >
                  ×
                </button>
              ))}
            </div>
          );
        })}
      </div>
      {open !== null && open < photos.length && (
        <PhotoLightbox
          items={photos.map((url, i) => ({ url, where: "Additional photos", number: i + 1, count: photos.length, out: !!onToggle && excluded.includes(url) }))}
          index={open}
          locked={false}
          busy={false}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

/**
 * The same photos PhotosGrid shows, but every thumbnail is a checkbox: on
 * (default) means it's in the generated report, off means the reviewer has
 * left it out. `excludedPhotoUrls` is whichever list -- the section's own or
 * one damage record's -- this particular grid is toggling.
 */
function SelectablePhotoGrid({
  photos,
  excludedPhotoUrls,
  onToggle,
}: {
  photos: string[];
  excludedPhotoUrls: string[];
  onToggle: (url: string) => void;
}) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(100px, 1fr))", gap: "8px" }}>
      {photos.map((url, i) => {
        const included = !excludedPhotoUrls.includes(url);
        return (
          <button
            key={i}
            onClick={() => onToggle(url)}
            title={included ? "Included in report — click to exclude" : "Excluded from report — click to include"}
            style={{
              position: "relative",
              padding: 0,
              border: "none",
              background: "none",
              cursor: "pointer",
              borderRadius: "10px",
              overflow: "hidden",
            }}
          >
            <img
              src={resolveMediaUrl(url)}
              alt={`Photo ${i + 1}`}
              style={{
                width: "100%",
                aspectRatio: "4/3",
                objectFit: "cover",
                display: "block",
                border: `1.5px solid ${included ? "#e5e7eb" : "#fca5a5"}`,
                opacity: included ? 1 : 0.4,
              }}
            />
            <span
              style={{
                position: "absolute",
                top: "4px",
                right: "4px",
                width: "20px",
                height: "20px",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "12px",
                fontWeight: 700,
                background: included ? "#16a34a" : "rgba(15,23,42,0.55)",
                color: "white",
                boxShadow: "0 1px 3px rgba(0,0,0,0.3)",
              }}
            >
              {included ? "✓" : "✕"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * A small "+ Add Photo" pill that opens the device's file picker and hands
 * the chosen file to `onPick` -- the caller decides whether it lands on a
 * section or one specific damage. `busy` disables it and swaps the label
 * while that particular upload is in flight.
 */
function AddPhotoButton({ label = "+ Add Photo", busy, onPick }: { label?: string; busy: boolean; onPick: (file: File) => void }) {
  const inputId = `add-photo-${Math.random().toString(36).slice(2)}`;
  return (
    <label
      htmlFor={inputId}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        fontSize: "11px",
        fontWeight: 700,
        color: busy ? "#94a3b8" : "#2563eb",
        cursor: busy ? "default" : "pointer",
        padding: "4px 9px",
        border: `1px dashed ${busy ? "#cbd5e1" : "#93c5fd"}`,
        borderRadius: "999px",
        background: "#f8fafc",
      }}
    >
      {busy ? "Uploading…" : label}
      <input
        id={inputId}
        type="file"
        accept="image/*"
        disabled={busy}
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // let picking the same file again re-fire onChange
          if (file) onPick(file);
        }}
      />
    </label>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div style={{ padding: "32px", textAlign: "center", color: "#94a3b8", fontSize: "13px" }}>
      {message}
    </div>
  );
}

/* ─── column 3: review status badge pill ────────────────────────────*/
function ReviewStatusPill({ status }: { status: SectionReviewStatus }) {
  const rc = REVIEW_STATUS_CONFIG[status];
  return (
    <span style={{
      fontSize: "11px",
      fontWeight: 700,
      padding: "3px 10px",
      borderRadius: "12px",
      background: rc.bg,
      color: rc.color,
    }}>
      {rc.label}
    </span>
  );
}

/* ─── main component ─────────────────────────────────────────────── */
/** The three review columns can be dragged wider or narrower (down to closed); the widths are remembered on this computer. */
function usePersistedWidth(key: string, initial: number): [number, (w: number) => void] {
  const [w, setW] = useState<number>(() => {
    try { const v = Number(localStorage.getItem(key)); return Number.isFinite(v) && v >= 0 && localStorage.getItem(key) !== null ? v : initial; } catch { return initial; }
  });
  const set = (n: number) => { setW(n); try { localStorage.setItem(key, String(Math.round(n))); } catch { /* not saved */ } };
  return [w, set];
}

function ResizeHandle({ width, onChange, min, max, grows, initial }: { width: number; onChange: (w: number) => void; min: number; max: number; grows: "right" | "left"; initial: number }) {
  const [active, setActive] = useState(false);
  function start(e: React.PointerEvent) {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    setActive(true);
    const prevSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      const next = grows === "right" ? w0 + dx : w0 - dx;
      onChange(Math.min(max, Math.max(min, next < 60 ? 0 : next)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.userSelect = prevSelect;
      document.body.style.cursor = prevCursor;
      setActive(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      title="Drag to resize · double-click to reset"
      onPointerDown={start}
      onDoubleClick={() => onChange(initial)}
      style={{ width: "7px", flexShrink: 0, cursor: "col-resize", background: active ? "#93c5fd" : "transparent", margin: "0 -3px", zIndex: 5, position: "relative", touchAction: "none", transition: "background 0.15s" }}
      onMouseEnter={(e) => { if (!active) e.currentTarget.style.background = "#bfdbfe"; }}
      onMouseLeave={(e) => { if (!active) e.currentTarget.style.background = "transparent"; }}
    />
  );
}

export function ReviewerFormView() {
  const navigate = useNavigate();
  // The inspections list it was opened from, with its status and filters; opened any other way, the dashboard.
  const listBefore = (useLocation().state as { back?: string } | null)?.back;
  const { id } = useParams<{ id: string }>();
  const { currentUser, loading, getUser, patchSection, patchDamage, patchInspection, reloadInspection, refresh, deletePhotos, restorePhotos, setSectionHeading } = useAppData();
  // "Photos" at the top of the page: every photo of the inspection, and the deleted ones.
  const [photosOpen, setPhotosOpen] = useState(false);
  const [takeError, setTakeError] = useState<string | null>(null);
  const [returning, setReturning] = useState(false);
  const [movingToReview, setMovingToReview] = useState(false);
  const [changingJob, setChangingJob] = useState(false);
  const [sending, setSending] = useState(false);
  // The Report button on an inspection that is not reviewed yet (with the inspector, or sections not approved): the "can't be generated yet" dialog.
  const [notReviewed, setNotReviewed] = useState<NotReviewed | null>(null);
  const [returnNotice, setReturnNotice] = useState<string | null>(null);
  // Whether a final report has been uploaded (the report is locked): an inspection can no longer be returned to its inspector then.
  const [reportLocked, setReportLocked] = useState<boolean | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    getReportLock(id).then((l) => { if (live) setReportLocked(l); }).catch(() => { if (live) setReportLocked(null); });
    return () => { live = false; };
  }, [id]);
  const { inspection: loaded, loadingDetail } = useInspectionDetail(id);
  // Post-dilapidation made from an original report: its `pd_` sections are reviewed against the original's paragraphs (postdilap/).
  const { original: postDilapOriginal } = useInspectionOriginal(loaded);
  const inspection = useMemo(() => (loaded && postDilapOriginal ? withOriginalNames(loaded, postDilapOriginal) : loaded), [loaded, postDilapOriginal]);
  // Returned / sent back for review, round by round: the banner and the "New in round N" marks (reviewRound.ts).
  const [history, setHistory] = useState<InspectionHistory | null>(null);
  useEffect(() => {
    if (!inspection?.id) return;
    let live = true;
    api.inspectionHistory(inspection.id).then((h) => { if (live) setHistory(h); }, () => { if (live) setHistory(null); });
    return () => { live = false; };
  }, [inspection?.id, inspection?.status, inspection?.returnCount, inspection?.reviewerId, inspection?.withInspectorId]);
  // The Construction Report as it will print (every section counted), so each section's "Report Content" matches the final report.
  const [areasW, setAreasW] = usePersistedWidth("reviewer.areasWidth", 220);
  const [reportW, setReportW] = usePersistedWidth("reviewer.reportWidth", 360);
  const constructionModel = useConstructionReport(inspection, { includeUnapproved: true });

  const [selectedSectionId, setSelectedSectionId] = useState<string>("");
  const [reviewComments, setReviewComments] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  /** id of the section/damage a photo upload is currently in flight for -- disables just that one "Add Photo" button. */
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);
  // sectionKey -> its current published template (or null once we know none
  // exists for that key, e.g. a legacy/custom section).
  // Each section's form, cached by section key FOR ONE report type: the same key ("elevations") is a different form for an Apartment and
  // for Public Assets, so moving to an inspection of another type (without leaving this page) must not reuse the previous type's forms.
  const formFamily = inspection ? `${inspectionIdFromTitle(inspection.type)}|${propertyIdFromTitle(inspection.propertyType)}` : "";
  const [templateStore, setTemplateStore] = useState<{ family: string; byKey: Record<string, ActiveTemplate | null> }>({ family: "", byKey: {} });
  const templates = useMemo<Record<string, ActiveTemplate | null>>(
    () => (templateStore.family === formFamily ? templateStore.byKey : {}),
    [templateStore, formFamily],
  );
  // sectionId -> the inspector's answer tree as the reviewer has edited it
  // here, not yet saved -- same idea as the inspector's own web editor
  // (InspectorFormEditor's answerEdits), just scoped to the reviewer's
  // Field Data card instead of a whole-inspection draft save.
  const [answerEdits, setAnswerEdits] = useState<Record<string, AnswerTree>>({});
  // Removed photos the reviewer has restored into the section's own photos (their place in the answers is gone), by photo address --
  // staged with the Field Data edits until Save Changes (removedPhotos.ts).
  const [restoreEdits, setRestoreEdits] = useState<Record<string, string[]>>({});
  const [savingAnswersFor, setSavingAnswersFor] = useState<string | null>(null);
  // The Job Information section whose form has edits not saved yet.
  const [jobInfoDirty, setJobInfoDirty] = useState<string | null>(null);
  // Why the last Approve or Save Changes was refused, by section ("all": Approve All); sections whose incomplete defects are outlined.
  const [refusal, setRefusal] = useState<{ id: string; message: string } | null>(null);
  const [checkDefects, setCheckDefects] = useState<Record<string, true>>({});
  const [answersSavedAt, setAnswersSavedAt] = useState<Record<string, number>>({});
  // The section whose report text is open in the in-place editor (null: the printed preview is shown).
  const [textEditingFor, setTextEditingFor] = useState<string | null>(null);

  // Opened from the report page's "Edit text" (?section=<id>&edit=text): that section, with its text editor open -- once.
  const [searchParams] = useSearchParams();
  const openedFromLink = useRef(false);
  useEffect(() => {
    if (!inspection || openedFromLink.current) return;
    const wanted = searchParams.get("section");
    if (!wanted || !inspection.sections.some((s) => s.id === wanted)) return;
    openedFromLink.current = true;
    setSelectedSectionId(wanted);
    if (searchParams.get("edit") === "text") setTextEditingFor(wanted);
  }, [inspection, searchParams]);

  // Seed selection + comment drafts once the inspection is loaded.
  useEffect(() => {
    if (!inspection) return;
    setSelectedSectionId((prev) => prev || inspection.sections[0]?.id || "");
    setReviewComments((prev) =>
      Object.keys(prev).length
        ? prev
        : Object.fromEntries(inspection.sections.map((s) => [s.id, s.reviewComment])),
    );
  }, [inspection]);

  // Load each distinct section's active template, so the "Inspector's Form"
  // column can show every field captured on mobile instead of a flat
  // one-line-per-key summary.
  useEffect(() => {
    if (!inspection) return;
    const keys = Array.from(new Set(inspection.sections.map((s) => s.key ?? s.id)));
    const missing = keys.filter((k) => !(k in templates));
    if (missing.length === 0) return;
    let cancelled = false;
    const inspectionTypeId = inspectionIdFromTitle(inspection.type);
    const propertyTypeId = propertyIdFromTitle(inspection.propertyType);
    const family = formFamily;
    Promise.all(
      missing.map((key) => fetchActiveTemplate(inspectionTypeId, propertyTypeId, key).then((t) => [key, t] as const)),
    ).then((pairs) => {
      if (cancelled) return;
      setTemplateStore((prev) => {
        const next = { ...(prev.family === family ? prev.byKey : {}) };
        for (const [key, t] of pairs) next[key] = t;
        return { family, byKey: next };
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspection]);

  // A refused Approve's message is about the section it was pressed on: moving to another section clears it.
  useEffect(() => setRefusal(null), [selectedSectionId]);

  if (!inspection) {
    return (
      <div style={{ padding: "48px", textAlign: "center", color: "#94a3b8", fontSize: "16px" }}>
        {loading || loadingDetail || !currentUser ? "Loading…" : "Inspection not found."}
      </div>
    );
  }

  const sections = inspection.sections;
  const inspectorName = getUser(inspection.inspectorId)?.name ?? inspection.inspectorId;
  const sc = statusConfigOf(inspection);
  // Returned to the inspector: they are correcting it, so it is read-only here until they send it for review again.
  const returned = isReturned(inspection);
  const sentFromPhone = sentFromPhoneAt(inspection);
  // Whole sections this report type should have with nothing in them (missingSections.ts): named above the review until it is approved. Not
  // while its inspector is still doing it for the first time: those are only not done yet.
  const beingDone = inspection.status === "draft" && !returned && !sentFromPhone;
  const notFilledIn = inspection.status === "approved" || beingDone ? [] : missingSections(inspection, postDilapOriginal).map((m) => m.name);
  const canEdit = canEditInspection(currentUser, inspection) && !returned;
  const canReturn = reportLocked === false && canReturnToInspector(currentUser, inspection, reportLocked);
  const revisionNotes = inspection.sections.filter((s) => s.reviewStatus === "revision-requested").map((s) => ({ name: s.name, comment: s.reviewComment ?? "" }));
  // Read-only mode: swallow every attempt to click, type into or change a control, except in the areas list (data-readonly-ok), which only navigates.
  const blocked = (e: React.SyntheticEvent) => {
    const el = e.target as HTMLElement | null;
    if (!el || el.closest("[data-readonly-ok]")) return;
    if (el.closest("button, input, select, textarea, [contenteditable='true'], label")) { e.preventDefault(); e.stopPropagation(); }
  };
  const readOnlyGuards = {
    onClickCapture: blocked, onMouseDownCapture: blocked, onKeyDownCapture: (e: React.KeyboardEvent) => { if (e.key !== "Tab") blocked(e); },
    onPasteCapture: blocked, onCutCapture: blocked, onDropCapture: blocked,
  };
  const selectedSection = sections.find((s) => s.id === selectedSectionId) ?? sections[0];
  // A Construction Stage section shows the text the Construction Stage wording writes from its answers -- the same text the printed report is made from.
  const selectedKey = selectedSection ? (selectedSection.key ?? selectedSection.id) : "";
  const constructionView = selectedSection && isConstructionKey(selectedKey)
    ? constructionSectionText(selectedSection, templates[selectedKey]?.fields, reportProfileOf(inspection.type, inspection.propertyType))
    : null;
  const shownSection = selectedSection && constructionView ? { ...selectedSection, reportText: constructionView.reportText, damages: constructionView.damages, photos: [] } : selectedSection;
  // The report's own photo references ("Please refer to Photographs 9 to 12." or "…:", or ending the sentence before them), as the report
  // page prints them (ReportView / PrePurchaseReport), so the line a reviewer edits here reads as it will print.
  const profile = reportProfileOf(inspection.type, inspection.propertyType);
  const photoRefStyle = isPrePurchaseLayout(inspection) ? { nov2026: true } : { nov2026: printsAgreement(profile), inlineRefs: wordingFor(profile).photoRefsInline === true };
  const reviewedCount = sections.filter((s) => s.reviewStatus !== "pending").length;
  const resubmission = latestResubmission(history);
  // Changed by the inspector after the reviewer had it: the text from the new answers next to what the reviewer had (ChangedSectionCompare).
  const previousReview = selectedSection ? previousFor(selectedSection, inspection.returnCount) : null;
  const compareTexts = (() => {
    if (!previousReview || !selectedSection) return null;
    let newText = constructionView ? constructionView.reportText : selectedSection.reportText;
    const template = templates[selectedKey];
    const answers = selectedSection.answers as AnswerTree | null | undefined;
    if (!constructionView && template && answers) {
      try { newText = flattenSectionToDraft(template.fields, answers, selectedKey, reportProfileOf(inspection.type, inspection.propertyType)).reportText; } catch { /* keep the stored text */ }
    }
    return { newText, withEdits: hasEdits(selectedSection.textEdits) ? applyEdits(newText, selectedSection.textEdits).text : null };
  })();

  /* section mutations → backend (provider refreshes the inspection) */
  async function updateSectionReportText(sectionId: string, text: string) {
    setBusy(true);
    try {
      // A Construction Stage section's text is written from its answers; text typed over it is kept until the answers change.
      const section = inspection!.sections.find((x) => x.id === sectionId);
      const typedOver = section && isConstructionKey(section.key ?? section.id);
      await patchSection(inspection!.id, sectionId, typedOver ? { reportText: text, fields: { ...(section!.fields as Record<string, unknown>), reportTextOverride: true } } : { reportText: text });
    } finally {
      setBusy(false);
    }
  }

  async function updateSectionFields(sectionId: string, fields: Record<string, unknown>) {
    setBusy(true);
    try {
      await patchSection(inspection!.id, sectionId, { fields });
    } finally {
      setBusy(false);
    }
  }

  /** The external photo-archive link (e.g. a Dropbox/Drive folder) -- stored
   *  as an ordinary field on the Description & Overview section itself (see
   *  seed-description-photo-archive-url.ts), not a separate database
   *  column, so it's just another entry in that section's existing `fields`
   *  JSON and goes through the same `patchSection` save path as every other
   *  Field Data edit on this screen. Printed as a real clickable link in the
   *  report's Description section when set. */
  async function updatePhotoArchiveUrl(descriptionSection: FormSection) {
    const currentFields = (descriptionSection.fields as Record<string, unknown> | null | undefined) ?? {};
    const current = typeof currentFields.photoArchiveUrl === "string" ? currentFields.photoArchiveUrl : "";
    const next = prompt("Override the photo archive link (normally generated automatically from the job number). Paste a full link, or leave blank:", current);
    if (next === null) return;
    await updateSectionFields(descriptionSection.id, { ...currentFields, photoArchiveUrl: next.trim() });
  }

  async function setReviewStatus(sectionId: string, status: SectionReviewStatus) {
    setBusy(true);
    try {
      await patchSection(inspection!.id, sectionId, {
        reviewStatus: status,
        reviewComment: reviewComments[sectionId] ?? "",
      });
    } finally {
      setBusy(false);
    }
  }

  /** Flips one of this section's own photos between included/excluded in the generated report. */
  async function toggleSectionPhoto(section: FormSection, url: string) {
    const current = section.excludedPhotoUrls ?? [];
    const next = current.includes(url) ? current.filter((u) => u !== url) : [...current, url];
    setBusy(true);
    try {
      await patchSection(inspection!.id, section.id, { excludedPhotoUrls: next });
    } finally {
      setBusy(false);
    }
  }

  /** Same as toggleSectionPhoto, one level down -- one damage record's own photos. */
  async function toggleDamagePhoto(damage: FormSection["damages"][number], url: string) {
    const current = damage.excludedPhotoUrls ?? [];
    const next = current.includes(url) ? current.filter((u) => u !== url) : [...current, url];
    setBusy(true);
    try {
      await patchDamage(inspection!.id, damage.id, { excludedPhotoUrls: next });
    } finally {
      setBusy(false);
    }
  }

  /**
   * Reviewer attaches a new photo (from their own device) directly onto this
   * section -- e.g. a follow-up shot the inspector never took. Uploads it
   * through the same endpoint mobile uses for out-of-app photos, then adds
   * the returned URL onto the section's own photo list, so it appears in
   * that exact spot in the generated report, right alongside the
   * inspector's own photos.
   */
  async function addSectionPhoto(section: FormSection, file: File) {
    setUploadingFor(section.id);
    try {
      const { url } = await api.uploadInspectionPhoto(file, inspection!.id, section.key ?? section.id);
      await patchSection(inspection!.id, section.id, { photos: [...section.photos, url] });
    } finally {
      setUploadingFor(null);
    }
  }

  /** Same as addSectionPhoto, but pinned to one specific damage/defect -- it prints with that damage's own photos, not the section's general ones. */
  async function addDamagePhoto(section: FormSection, damage: FormSection["damages"][number], file: File) {
    setUploadingFor(damage.id);
    try {
      const { url } = await api.uploadInspectionPhoto(file, inspection!.id, section.key ?? section.id);
      await patchDamage(inspection!.id, damage.id, { photos: [...damage.photos, url] });
    } finally {
      setUploadingFor(null);
    }
  }

  /** One field edit inside a section's Field Data card -- staged locally until Save Changes. */
  function setSectionAnswer(section: FormSection, key: string, value: AnswerValue) {
    setAnswerEdits((prev) => {
      const next = { ...(prev[section.id] ?? ((section.answers as AnswerTree | null | undefined) ?? {})), [key]: value };
      const template = templates[section.key ?? section.id];
      // "Any damage / defects?" follows the condition (defectQuestion.ts).
      return { ...prev, [section.id]: template ? withAutoAnswers(formOf(section, template, next), next) : next };
    });
  }

  /**
   * Persists the reviewer's edits to the inspector's recorded answers.
   * Re-derives `fields`/`reportText`/`damages` from the edited answer tree
   * the same way the inspector's own web editor does on save, so the
   * printed report never drifts out of sync with what's shown here.
   *
   * `damages[].photos` IS included now (photo editing is on in the field
   * editor above) -- but this is a second write path onto the same
   * `Damage.photos` column the reviewer's separate "+ Add"/exclude-photo
   * controls also write to, so the backend merges rather than replaces
   * (see updateSection in web.service.ts): a photo added either way is
   * kept, never silently dropped by whichever save happens to land last.
   * `excludedPhotoUrls` changes here only for a photo the save takes out of
   * the answers (or one restored): it is left out of the report, and kept
   * in the section's backup of removed photos (removedPhotos.ts).
   */
  // The form with the rules it had when this inspection was filled in (constructionAge.ts).
  const formOf = (section: FormSection, template: ActiveTemplate, answers: AnswerTree) => {
    const older = startedOnOlderForm(section, inspection!, template);
    return withoutOwnRequirements(section.key ?? section.id, withConstructionAge(older ? markOlderForm(template.fields) : template.fields, answers, older), answers);
  };

  // What the inspector still has to complete in a section that isn't marked
  // complete -- shown on its list row and, outlined in red, in its Field
  // Data card, so a reviewer can say exactly what to finish instead of only
  // seeing "Pending". Uses the same required-field rules as the inspector's
  // Submit check; Job Information has its own form and isn't covered.
  function pendingItemsFor(section: FormSection): string[] {
    const key = section.key ?? section.id;
    const template = templates[key];
    if (!template || key.startsWith("job-info") || section.status === "complete") return [];
    const answers = answerEdits[section.id] ?? ((section.answers as AnswerTree | null | undefined) ?? {});
    return [...listMissingItems(formOf(section, template, answers), answers), ...unanswered(key, answers)];
  }

  /** True while the section has edits not saved yet: Field Data answers or restored photos, or the Job Information form. */
  function hasUnsavedEdits(section: FormSection): boolean {
    return section.id in answerEdits || (restoreEdits[section.id]?.length ?? 0) > 0 || jobInfoDirty === section.id;
  }

  /** Each recorded defect's missing description / photo (templateFields.ts incompleteDefects), in `answers` (default: the saved ones). */
  function defectGapsFor(section: FormSection, answers?: AnswerTree): string[] {
    const key = section.key ?? section.id;
    const template = templates[key];
    if (!template || key.startsWith("job-info")) return [];
    const a = answers ?? ((section.answers as AnswerTree | null | undefined) ?? {});
    return incompleteDefects(formOf(section, template, a), a);
  }

  const UNSAVED = "Save Changes (or undo your edits) first: Approve approves what is saved.";
  const defectsMessage = (gaps: string[]) =>
    `Each defect needs its description and photo. Still missing: ${gaps.slice(0, 4).join("; ")}${gaps.length > 4 ? ` (+${gaps.length - 4} more)` : ""}.`;

  /** Approve one section: refused while it has unsaved edits, or a defect without its description or photo (those are outlined). */
  async function approveSection(section: FormSection) {
    if (hasUnsavedEdits(section)) return setRefusal({ id: section.id, message: UNSAVED });
    const gaps = defectGapsFor(section);
    if (gaps.length) {
      setCheckDefects((c) => ({ ...c, [section.id]: true }));
      return setRefusal({ id: section.id, message: defectsMessage(gaps) });
    }
    setRefusal(null);
    await setReviewStatus(section.id, "approved");
  }

  /** The photos taken out of a section's answers in Field Data: the saved backup, then those of edits not saved yet (removedPhotos.ts). */
  function removedPhotosNow(section: FormSection): RemovedNow[] {
    const template = templates[section.key ?? section.id];
    if (!template) return [];
    const saved = (section.answers as AnswerTree | null | undefined) ?? {};
    return removedNow({
      savedGroups: toolGroups(template.fields, saved, section.photos),
      saved,
      staged: answerEdits[section.id] ?? saved,
      removed: removedPhotosOf(section),
      restore: restoreEdits[section.id],
    });
  }

  /** Deletes photos from the whole inspection; Field Data edits not saved yet lose them too. */
  async function removePhotos(urls: string[], reason?: string) {
    const done = await deletePhotos(inspection!.id, urls, reason);
    const gone = new Set(done.versions);
    setAnswerEdits((prev) => withoutPhotos(prev, gone));
    setRestoreEdits((prev) => withoutPhotos(prev, gone));
    return done;
  }

  /** Puts deleted photos back, into Field Data edits not saved yet as well: saving those would take them out again. */
  async function putPhotosBack(ids: string[]) {
    const done = await restorePhotos(inspection!.id, ids);
    const back = new Set(done.versions);
    setAnswerEdits((prev) => Object.fromEntries(Object.entries(prev).map(([sectionId, edits]) => {
      const section = done.inspection.sections.find((s) => s.id === sectionId);
      const template = section && templates[section.key ?? section.id];
      return [sectionId, template ? withPhotosBack(template.fields, edits, section, back) : edits];
    })));
    return done;
  }

  /** Removed photos restored in Field Data, not saved yet: Save Changes puts them back into the report (removedPhotos.ts). */
  function restoredPhotosNow(section: FormSection): string[] {
    const staged = answerEdits[section.id] ?? ((section.answers as AnswerTree | null | undefined) ?? {});
    return restoredNow({ staged, removed: removedPhotosOf(section), restore: restoreEdits[section.id] });
  }

  /**
   * Puts a removed photo back where it was -- the same photo list, at the same position -- or, when that place is gone (its defect or
   * room was deleted), into the section's own photos. Staged like any Field Data edit, so Save Changes keeps it.
   */
  function restoreRemovedPhoto(section: FormSection, photo: RemovedNow) {
    const template = templates[section.key ?? section.id];
    if (!template) return;
    const current = answerEdits[section.id] ?? ((section.answers as AnswerTree | null | undefined) ?? {});
    const place = restorePlace(photo, toolGroups(template.fields, current, section.photos));
    if (place?.path) {
      const next = withPhotoPutBack(current, place.path, photo.url, photo.index);
      setAnswerEdits((prev) => ({ ...prev, [section.id]: withAutoAnswers(formOf(section, template, next), next) }));
    } else {
      setRestoreEdits((prev) => ({ ...prev, [section.id]: [...(prev[section.id] ?? []).filter((k) => k !== photoKey(photo.url)), photoKey(photo.url)] }));
    }
  }

  /**
   * Saves a section's answers straight away (with any Field Data edits not yet saved), the same way Save Changes does -- used by the
   * Construction "Photos For Report" panel, whose "+ Add" puts a photo into one exact spot of the answers (a defect's or a row's photos).
   */
  async function writeSectionAnswers(section: FormSection, update: (answers: AnswerTree) => AnswerTree) {
    const template = templates[section.key ?? section.id];
    if (!template) return;
    const base = answerEdits[section.id] ?? ((section.answers as AnswerTree | null | undefined) ?? {});
    setAnswerEdits((prev) => ({ ...prev, [section.id]: update(base) }));
    await saveSectionAnswers(section, update(base));
  }

  async function addGroupPhoto(section: FormSection, group: PhotoGroup, file: File) {
    setUploadingFor(group.id);
    try {
      const { url } = await api.uploadInspectionPhoto(file, inspection!.id, section.key ?? section.id);
      await writeSectionAnswers(section, (a) => withPhotoAdded(a, group.path, url));
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Could not add the photo.");
    } finally {
      setUploadingFor(null);
    }
  }

  async function useAdditionalPhoto(section: FormSection, group: PhotoGroup, url: string) {
    setUploadingFor("additional");
    try {
      await writeSectionAnswers(section, (a) => withPhotoAdded(a, group.path, url));
    } finally {
      setUploadingFor(null);
    }
  }

  async function saveSectionAnswers(section: FormSection, given?: AnswerTree, extra?: { photos?: string[]; replaceDamagePhotos?: boolean }) {
    const saved = (section.answers as AnswerTree | null | undefined) ?? {};
    const restoring = restoreEdits[section.id] ?? [];
    const answers = given ?? answerEdits[section.id] ?? (restoring.length ? saved : undefined);
    const template = templates[section.key ?? section.id];
    if (!answers || !template) return;
    // A defect the edits leave without its description or photo is refused and outlined (the inspector's own gaps do not block a save;
    // Approve refuses those too).
    if (!given) {
      const before = defectGapsFor(section);
      const added = defectGapsFor(section, answers).filter((g) => !before.includes(g));
      if (added.length) {
        setCheckDefects((c) => ({ ...c, [section.id]: true }));
        throw new Error(defectsMessage(added));
      }
    }
    const derived = flattenSectionToDraft(template.fields, answers, section.key ?? section.id, reportProfileOf(inspection!.type, inspection!.propertyType));
    // The reviewer's own wording goes back into the freshly written text; an edit whose sentence changed is kept aside as "stale".
    const kept = hasEdits(section.textEdits) ? applyEdits(derived.reportText, section.textEdits) : null;
    // A photo put into an answer in the Field Data card (uploaded, or picked from "Photos from this inspection") joins the section's photo
    // list, which the report prints an answer's photos from; one picked from another section and taken out again leaves it (photoGallery.ts).
    // Construction and Post-dilapidation reports print their photos from the answers themselves.
    const key = section.key ?? section.id;
    let listed = extra?.photos ?? (isConstructionKey(key) || isPostDilapKey(key) ? undefined : photosAfterAnswers(section, answers, inspection!.sections));
    // A photo taken out of the answers (Field Data's ×, or a defect or room deleted with its photos) leaves the report and goes into the
    // section's backup, from which it can be restored; one back in the answers leaves the backup (removedPhotos.ts).
    const removedBefore = removedPhotosOf(section);
    const removal = removedAfterSave({
      savedGroups: toolGroups(template.fields, saved, section.photos),
      saved,
      staged: answerEdits[section.id] ?? saved,
      next: answers,
      removed: removedBefore,
      restore: restoring,
      at: new Date().toISOString(),
      excluded: section.excludedPhotoUrls ?? [],
      // An approved section's left-out photos are locked (the server refuses a change); its backup alone keeps a removed photo out.
      leaveOut: section.reviewStatus !== "approved",
    });
    const excludedChanged = !!removal && removal.excluded.map(photoKey).sort().join("\n") !== (section.excludedPhotoUrls ?? []).map(photoKey).sort().join("\n");
    // A photo restored into the section's own photos stays listed, even one first picked from another section (whose list it left).
    if (restoring.length) {
      const base = listed ?? section.photos;
      const known = [...removedBefore.map((e) => e.url), ...answerPhotoUrls(saved), ...section.photos];
      const missing = restoring
        .map((k) => known.find((u) => photoKey(u) === photoKey(k)))
        .filter((u): u is string => !!u && !base.some((x) => photoKey(x) === photoKey(u)));
      if (missing.length) listed = [...base, ...missing];
    }
    setSavingAnswersFor(section.id);
    try {
      await patchSection(inspection!.id, section.id, {
        answers,
        fields: removal ? { ...derived.fields, [REMOVED_PHOTOS_KEY]: removal.removed } : derived.fields,
        ...(removal && excludedChanged ? { excludedPhotoUrls: removal.excluded } : {}),
        reportText: kept ? kept.text : derived.reportText,
        ...(kept ? { textEdits: kept.edits } : {}),
        damages: derived.damages.map((d) => ({
          type: d.type,
          location: d.location,
          direction: d.direction,
          widthMm: d.widthMm,
          lengthMm: d.lengthMm,
          notes: d.notes,
          photos: d.photos,
        })),
        ...(extra ?? {}),
        ...(listed ? { photos: listed } : {}),
      });
      setAnswerEdits((prev) => {
        const next = { ...prev };
        delete next[section.id];
        return next;
      });
      setRestoreEdits((prev) => {
        if (!(section.id in prev)) return prev;
        const next = { ...prev };
        delete next[section.id];
        return next;
      });
      setAnswersSavedAt((prev) => ({ ...prev, [section.id]: Date.now() }));
      setRefusal((r) => (r?.id === section.id ? null : r));
    } finally {
      setSavingAnswersFor(null);
    }
  }

  /** The reviewer's photo panel for a section with its own page layout (Description, Notes), shown under its report text. */
  function ownLayoutPhotoPanel() {
    if (!selectedSection) return null;
    const key = selectedSection.key ?? selectedSection.id;
    const template = templates[key];
    if (!template) return null;
    return (
      <div style={{ marginTop: "14px" }}>
        <label style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "8px" }}>
          Select Photos For Report
        </label>
        <div style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: "10px", padding: "10px 16px 14px" }}>
          <ReviewerPhotoPanel
            inspection={inspection!}
            section={selectedSection}
            template={template}
            answers={answerEdits[selectedSection.id] ?? ((selectedSection.answers as AnswerTree | null | undefined) ?? {})}
            locked={selectedSection.reviewStatus === "approved"}
            onSaveAnswers={(next, extra) => saveSectionAnswers(selectedSection, next, { ...extra, replaceDamagePhotos: true })}
            onReopen={() => setReviewStatus(selectedSection.id, "pending")}
            gallery={inspectionPhotoSources(inspection!.sections, selectedSection.id)}
            removed={removedPhotosNow(selectedSection).map((p) => p.url)}
            restoring={restoredPhotosNow(selectedSection)}
            onDelete={removePhotos}
            onRestore={putPhotosBack}
          />
        </div>
      </div>
    );
  }

  /** The text the inspector's answers write for a section (without the reviewer's edits); null when it cannot be worked out here. */
  function generatedTextFor(section: FormSection): string | null {
    const key = section.key ?? section.id;
    const template = templates[key];
    if (!template || isConstructionKey(key)) return null;
    try {
      return flattenSectionToDraft(template.fields, (section.answers as AnswerTree | null | undefined) ?? {}, key, reportProfileOf(inspection!.type, inspection!.propertyType)).reportText;
    } catch {
      return null;
    }
  }

  /** Saves the in-place editor's text (and the reviewer's wording kept apart, so it survives a re-compose). */
  async function saveReportText(section: FormSection, text: string, edits: TextEdits | undefined) {
    const typedOver = isConstructionKey(section.key ?? section.id);
    await patchSection(inspection!.id, section.id, {
      reportText: text,
      ...(edits !== undefined ? { textEdits: edits } : {}),
      // A Construction Stage section's text is written from its answers; text typed over it is kept until the answers change.
      ...(typedOver ? { fields: { ...(section.fields as Record<string, unknown>), reportTextOverride: true } } : {}),
    });
  }

  /** Click-to-edit in the preview: one paragraph of the section's text, saved in place (an empty one is removed). */
  async function saveLineOf(section: FormSection, index: number, text: string) {
    // the sentences as they print today, so one the report no longer prints is not saved back as the reviewer's own (savedText.ts)
    const lines = linesForEditing(inspection!, section);
    if (index < 0 || index >= lines.length) return;
    const anat = anatomy(lines[index]!);
    if (!anat.editable) return;
    lines[index] = text.trim() ? `${anat.prefix}${text.trim()}` : "";
    const next = joinLines(lines);
    const generated = generatedTextFor(section);
    const keep: TextEdits = {
      ...(section.textEdits?.blocks && Object.keys(section.textEdits.blocks).length ? { blocks: section.textEdits.blocks } : {}),
      ...(section.textEdits?.stale?.length ? { stale: section.textEdits.stale } : {}),
    };
    await saveReportText(section, next, generated !== null ? diffEdits(generated, next, keep) : undefined);
  }

  /** Click-to-edit in the preview: one of the Description page's own sentences (its standard wording again = no override). */
  async function saveBlockOf(section: FormSection, key: string, text: string, standard: string) {
    const blocks = { ...(section.textEdits?.blocks ?? {}) };
    if (text.trim() === standard.trim() && standard.trim()) delete blocks[key];
    else blocks[key] = text.trim();
    const textEdits: TextEdits = { ...(section.textEdits ?? {}) };
    if (Object.keys(blocks).length) textEdits.blocks = blocks; else delete textEdits.blocks;
    await patchSection(inspection!.id, section.id, { textEdits });
  }

  /** What the preview of a section offers for click-to-edit: every sentence and photo reference, until the final report is uploaded. */
  function editApiFor(section: FormSection): ReportEditApi {
    return {
      editable: reportLocked !== true && section.reviewStatus !== "approved" && !isConstructionKey(section.key ?? section.id),
      ...(reportLocked === true ? { lockedReason: TEXT_LOCKED_BY_FINAL_REPORT } : {}),
      saveLine: (index, text) => saveLineOf(section, index, text),
      saveBlock: (key, text, standard) => saveBlockOf(section, key, text, standard),
      // The report's headings for this inspection (item 13): click a heading in the preview to edit it, or reset it to the template's.
      saveHeading: (slot, template, text) => setSectionHeading(inspection!.id, slot, template, text),
    };
  }

  /** The heading the report prints for a section (the template's, before any edit of the inspection's own), as the preview shows it. */
  function printedHeadingOf(section: FormSection): string {
    const key = section.key ?? section.id;
    if (isPrePurchaseLayout(inspection)) return isPrePurchaseCommercial(inspection) ? section.name : PPI_SECTION_ORDER.find((o) => o.key === key)?.heading ?? section.name;
    return printedHeading(wordingFor(reportProfileOf(inspection!.type, inspection!.propertyType)), section);
  }

  /** The editor for the selected section (the Description section gets its page's own sentences too). */
  function textEditorFor(section: FormSection, shown: FormSection) {
    const props = {
      section: shown,
      generated: generatedTextFor(section),
      locked: section.reviewStatus === "approved",
      onSave: (text: string, edits: TextEdits | undefined) => saveReportText(section, text, edits),
      onClose: () => setTextEditingFor(null),
      onReopen: () => setReviewStatus(section.id, "pending"),
    };
    const editor = (section.key ?? section.id).startsWith("description")
      ? <DescriptionTextEditor inspection={inspection!} {...props} />
      : <ReportTextEditor {...props} section={{ ...shown, reportText: joinLines(linesForEditing(inspection!, shown)) }} unprinted={unprintedFixedLines(inspection!, shown)} />;
    // A document window over the review page: a page-wide sheet, like a word processor's page view.
    return (
      <div data-text-window="" style={{ position: "fixed", inset: 0, zIndex: 950, background: "rgba(15,23,42,0.55)", overflow: "auto", padding: "24px 16px" }}>
        <div style={{ maxWidth: "860px", margin: "0 auto" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: "10px", color: "white", marginBottom: "10px" }}>
            <h3 style={{ margin: 0, fontSize: "16px" }}>{section.name}</h3>
            <span style={{ fontSize: "12px", opacity: 0.8 }}>{inspection!.jobNo ?? ""} · report text</span>
          </div>
          <div style={{ background: "white", borderRadius: "10px", boxShadow: "0 20px 60px rgba(0,0,0,0.35)" }}>{editor}</div>
        </div>
      </div>
    );
  }

  /** "Edit text" for the selected section, with a warning when some of the reviewer's edits need checking. */
  function editTextButton(section: FormSection) {
    const stale = section.textEdits?.stale?.length ?? 0;
    // Finalised: the text is as the uploaded final report has it.
    if (reportLocked === true) {
      return <p data-text-locked-final="" style={{ margin: "12px 0 0", fontSize: "11.5px", color: "#64748b" }}>{TEXT_LOCKED_BY_FINAL_REPORT}</p>;
    }
    return (
      <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "12px" }}>
        <button
          type="button"
          data-action="open-text-editor"
          onClick={() => setTextEditingFor(section.id)}
          style={{ fontSize: "12px", fontWeight: 700, color: "white", background: "#2563eb", border: "none", borderRadius: "8px", padding: "6px 12px", cursor: "pointer" }}
        >
          ✏ Edit text
        </button>
        {stale > 0 && (
          <span data-text-stale-badge="" style={{ fontSize: "11.5px", color: "#92400e", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "999px", padding: "2px 9px" }}>
            ⚠ {stale === 1 ? "1 edit needs checking" : stale + " edits need checking"}
          </span>
        )}
        {hasEdits(section.textEdits) && !stale && <span style={{ fontSize: "11px", color: "#64748b" }}>Includes your own wording</span>}
      </div>
    );
  }

  async function approveAll() {
    const open = sections.filter((s) => s.reviewStatus !== "approved");
    const unsaved = open.find(hasUnsavedEdits);
    if (unsaved) return setRefusal({ id: "all", message: `${unsaved.name}: ${UNSAVED}` });
    const withGaps = open.map((s) => [s, defectGapsFor(s)] as const).find(([, g]) => g.length);
    if (withGaps) {
      setCheckDefects((c) => ({ ...c, [withGaps[0].id]: true }));
      return setRefusal({ id: "all", message: `${withGaps[0].name}: ${defectsMessage(withGaps[1])}` });
    }
    setRefusal(null);
    setBusy(true);
    try {
      // One request approves every section; then the inspection is refreshed once (not once per section).
      await api.approveAllSections(inspection!.id);
      await patchInspection(inspection!.id, {});
    } catch (e) {
      alert((e as Error).message || "Could not approve the sections.");
    } finally {
      setBusy(false);
    }
  }

  /* layout constants */
  const HEADER_H    = 56;
  const PANEL_HDR_H = 52;
  const CONTENT_H   = `calc(100vh - ${HEADER_H}px - ${PANEL_HDR_H}px)`;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: `calc(100vh - ${HEADER_H}px)`, overflow: "hidden", fontFamily: "Inter, -apple-system, sans-serif" }}>

      {/* ── Page header bar ── */}
      <div style={{
        height: `${PANEL_HDR_H}px`,
        flexShrink: 0,
        background: "white",
        borderBottom: "1px solid #e5e7eb",
        display: "flex",
        alignItems: "center",
        gap: "12px",
        padding: "0 24px",
      }}>
        <button
          onClick={() => navigate(listBefore ?? "/reviewer/dashboard")}
          style={{
            height: "32px",
            padding: "0 12px",
            borderRadius: "8px",
            background: "white",
            border: "1px solid #e5e7eb",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: "6px",
            color: "#374151",
            fontSize: "12px",
            fontWeight: 600,
            transition: "background 0.12s",
            flexShrink: 0,
          }}
          onMouseEnter={e => (e.currentTarget.style.background = "#f8fafc")}
          onMouseLeave={e => (e.currentTarget.style.background = "white")}
          title={listBefore ? "Back to the list" : "Back to dashboard"}
        >
          <ArrowLeft size={15} color="#374151" />
          Back
        </button>

        <div style={{ width: "1px", height: "20px", background: "#e5e7eb" }} />

        <div style={{ flex: 1, overflow: "hidden" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: "8px" }}>
            <span style={{ fontSize: "11px", fontWeight: 600, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.06em" }}>
              Review
            </span>
            <h1 title={oneLineAddress(inspection)} style={{ fontSize: "16px", fontWeight: 700, color: "#1a2a4a", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {oneLineAddress(inspection)}
            </h1>
            <span style={{ fontSize: "12px", color: "#94a3b8", flexShrink: 0 }}>
              {inspection.jobNo}
            </span>
          </div>
        </div>

        <StatusBadge label={sc.label} color={sc.color} bg={sc.bg} />

        <button
          data-photos-open=""
          onClick={() => setPhotosOpen(true)}
          title={canEdit ? "See every photo of this inspection, delete photos and restore deleted ones" : "See every photo of this inspection"}
          style={{ height: "32px", padding: "0 12px", borderRadius: "8px", background: "white", border: "1px solid #e5e7eb", cursor: "pointer", display: "flex", alignItems: "center", gap: "6px", color: "#374151", fontSize: "12px", fontWeight: 600, flexShrink: 0 }}
        >
          <Images size={14} /> Photos
        </button>

        <AuditHistoryButton inspectionId={inspection.id} jobNo={inspection.jobNo} />

        {canReturn && (
          <button
            data-return-open=""
            onClick={() => { setReturnNotice(null); setReturning(true); }}
            style={{ height: "32px", padding: "0 12px", borderRadius: "8px", background: "white", border: "1.5px solid #fdba74", cursor: "pointer", display: "flex", alignItems: "center", gap: "6px", color: "#c2410c", fontSize: "12px", fontWeight: 600, flexShrink: 0 }}
            title="Send it back to the inspector to be corrected"
          >
            <RotateCcw size={14} />
            Return to inspector
          </button>
        )}
        {canReturn && (
          <button
            data-send-open=""
            onClick={() => { setReturnNotice(null); setSending(true); }}
            style={{ height: "32px", padding: "0 12px", borderRadius: "8px", background: "white", border: "1.5px solid #93c5fd", cursor: "pointer", display: "flex", alignItems: "center", gap: "6px", color: "#1d4ed8", fontSize: "12px", fontWeight: 600, flexShrink: 0 }}
            title="Pass it to another inspector (to change it) or another reviewer (to carry on the review)"
          >
            <Send size={14} />
            Send to…
          </button>
        )}

        <button
          onClick={() => {
            // The report page in a new tab, where the report can be read and downloaded as a PDF or a Word file.
            // If the browser blocks the new tab, the report page opens here instead.
            // Not reviewed yet (back with the inspector, or a section other than Job Information not approved): the report is not opened;
            // the dialog says why.
            requestReport(inspection, {
              open: (id) => { if (!openReportPage(id)) navigate(reportPagePath(id)); },
              blocked: setNotReviewed,
            });
          }}
          style={{
            height: "32px",
            padding: "0 12px",
            borderRadius: "8px",
            background: "#1a2a4a",
            border: "none",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: "6px",
            color: "white",
            fontSize: "12px",
            fontWeight: 600,
            flexShrink: 0,
          }}
          title={isConstructionInspection(inspection) ? "Generate Construction Report" : "Generate Dilapidation Report"}
        >
          <FileText size={14} />
          Report
        </button>

        {/* the line under this bar names the inspector and the reviewer once it has loaded */}
        {!history?.people && (
          <div style={{ fontSize: "12px", color: "#94a3b8", flexShrink: 0 }}>
            Inspector: <strong style={{ color: "#374151" }}>
              {inspectorName}
            </strong>
          </div>
        )}
      </div>

      {/* The photos' Egnyte folder needs the office's attention (job number not recognised, batch inconsistent, or Egnyte unreachable). */}
      {inspection.egnyte && inspection.egnyte.status !== "ok" && (
        <div style={{ flexShrink: 0, background: inspection.egnyte.status === "failed" ? "#fef2f2" : "#fffbeb", borderBottom: "1px solid #e5e7eb", padding: "8px 24px", display: "flex", alignItems: "center", gap: "12px", fontSize: "12px", color: "#374151" }}>
          <strong style={{ color: inspection.egnyte.status === "failed" ? "#b91c1c" : "#92400e" }}>
            {inspection.egnyte.status === "failed" ? "Photo folder not placed" : inspection.egnyte.status === "unassigned" ? "Photos waiting for a valid job number" : "Photo folder needs a look"}
          </strong>
          <span style={{ flex: 1 }}>{inspection.egnyte.message}</span>
          <button
            onClick={async () => {
              try {
                await api.resolveEgnyte(inspection.id);
                await patchInspection(inspection.id, {});
              } catch (e) {
                alert((e as Error).message || "Could not re-check the Egnyte folder.");
              }
            }}
            style={{ height: "28px", padding: "0 10px", borderRadius: "6px", border: "1px solid #d1d5db", background: "white", cursor: "pointer", fontSize: "12px", fontWeight: 600, flexShrink: 0 }}
          >
            Re-check folder
          </button>
        </div>
      )}

      {history?.people && <InspectionPeople history={history} also={inspection.priorReport ? <ComparedWith prior={inspection.priorReport} pdfUrl={postDilapOriginal?.pdfUrl} admin={currentUser?.role === "admin"} /> : null} />}

      {returned && inspection.returned && (
        <div data-returned-banner="" role="status" style={{ flexShrink: 0, background: "#fff7ed", borderBottom: "1px solid #fed7aa", padding: "8px 24px", display: "flex", alignItems: "flex-start", gap: "10px", fontSize: "12px", color: "#7c2d12" }}>
          <RotateCcw size={14} style={{ marginTop: "1px", flexShrink: 0 }} />
          <span style={{ flex: 1 }}>
            <strong>{inspection.withInspectorId ? `Sent to ${getUser(inspection.withInspectorId)?.name ?? "another inspector"}` : `Returned to ${inspectorName}`}</strong>
            {` on ${whenInMelbourne(inspection.returned.at)}`}
            {inspection.returned.byId ? ` by ${inspection.returned.byId === currentUser?.id ? "you" : getUser(inspection.returned.byId)?.name ?? "a reviewer"}` : ""}.
            {" "}Read only until they send it for review again{inspection.reviewerId ? "; it then comes back to its reviewer" : ""}.
            {sentFromPhone && <><br />They sent it in from the phone on {whenInMelbourne(sentFromPhone)}, but have not sent it for review from the website yet.</>}
            {inspection.returned.reason ? <><br /><b>Reason:</b> {inspection.returned.reason}</> : null}
          </span>
          {canMoveToReview(currentUser, inspection) && <MoveToReviewButton onClick={() => setMovingToReview(true)} />}
        </div>
      )}
      {!returned && sentFromPhone && (
        <SentFromPhoneBanner at={sentFromPhone} inspectorName={inspectorName} onMove={canMoveToReview(currentUser, inspection) ? () => setMovingToReview(true) : null} />
      )}
      {currentUser?.role === "admin" && canChangeOfficeJob(inspection) && <NotStartedBanner inspectorName={inspectorName} onChange={() => setChangingJob(true)} />}
      {!returned && resubmission && <ResubmittedBanner resubmission={resubmission} />}
      {notFilledIn.length > 0 && (
        <div data-missing-sections="" role="status" style={{ flexShrink: 0, background: "#fffbeb", borderBottom: "1px solid #fde68a", padding: "8px 24px", fontSize: "12px", color: "#92400e" }}>
          <strong>Not filled in by the inspector:</strong> {notFilledIn.join(", ")}.
        </div>
      )}
      {returnNotice && !returned && (
        <div role="alert" style={{ flexShrink: 0, background: "#fef2f2", borderBottom: "1px solid #fecaca", padding: "8px 24px", fontSize: "12px", color: "#991b1b" }}>{returnNotice}</div>
      )}

      {photosOpen && (
        <InspectionPhotosWindow
          inspectionId={inspection.id}
          sections={sections}
          firstId={selectedSection?.id}
          canEdit={canEdit}
          onDelete={removePhotos}
          onRestore={putPhotosBack}
          onClose={() => setPhotosOpen(false)}
        />
      )}

      {sending && (
        <SendToDialog
          jobNo={inspection.jobNo}
          originalInspector={inspectorName}
          loadTargets={() => api.sendTargets(inspection.id)}
          onClose={() => setSending(false)}
          onConfirm={async (target, reason) => {
            const res = await api.sendTo(inspection.id, target.id, reason);
            setSending(false);
            await refresh();
            // Passed to another reviewer: a reviewer can no longer open it, so back to their dashboard.
            if (!res.inspection) { navigate("/reviewer/dashboard"); return; }
            await reloadInspection(inspection.id);
          }}
        />
      )}

      {notReviewed && <ReportNotReviewedDialog review={notReviewed} onClose={() => setNotReviewed(null)} />}

      {changingJob && (
        <ChangeOfficeJobDialog
          inspection={inspection}
          onClose={() => setChangingJob(false)}
          onDone={(text, cancelled) => { setChangingJob(false); if (cancelled) navigate(listBefore ?? "/admin/inspections", { state: { notice: text } }); }}
        />
      )}
      {movingToReview && (
        <MoveToReviewDialog
          inspection={inspection}
          inspectorName={inspection.withInspectorId ? getUser(inspection.withInspectorId)?.name ?? "The inspector" : inspectorName}
          reviewerName={inspection.reviewerId ? getUser(inspection.reviewerId)?.name ?? "its reviewer" : null}
          onClose={() => setMovingToReview(false)}
          onConfirm={async () => {
            await api.moveToReview(inspection.id);
            setMovingToReview(false);
            await Promise.all([refresh(), reloadInspection(inspection.id)]);
          }}
        />
      )}

      {returning && (
        <ReturnToInspectorDialog
          jobNo={inspection.jobNo}
          inspectorName={inspectorName}
          revisions={revisionNotes}
          onClose={() => setReturning(false)}
          onConfirm={async (reason) => {
            await api.returnToInspector(inspection.id, reason);
            setReturning(false);
            await Promise.all([refresh(), reloadInspection(inspection.id)]);
          }}
        />
      )}

      {/* Only the assigned reviewer (or an admin) edits; anyone else reads. The server refuses the writes either way. */}
      {!canEdit && !returned && (
        <div role="status" style={{ flexShrink: 0, background: "#eff6ff", borderBottom: "1px solid #bfdbfe", padding: "8px 24px", display: "flex", alignItems: "center", gap: "12px", fontSize: "12px", color: "#1e3a8a" }}>
          <span style={{ flex: 1 }}>
            {inspection.reviewerId
              ? `Read only: this inspection is assigned to ${getUser(inspection.reviewerId)?.name ?? "another reviewer"}.`
              : "Read only: this inspection is unassigned. Assign it to yourself to review and approve it."}
            {takeError ? <b style={{ color: "#991b1b" }}> {takeError}</b> : null}
          </span>
          {!inspection.reviewerId && currentUser?.role === "reviewer" && (
            <button
              onClick={async () => {
                setTakeError(null);
                try { await api.assignInspection(inspection.id); await refresh(); await patchInspection(inspection.id, {}); }
                catch (e) { setTakeError((e as Error).message || "Could not assign it to you."); }
              }}
              style={{ padding: "5px 12px", borderRadius: "7px", background: "#2563eb", color: "white", fontSize: "12px", fontWeight: 600, border: "none", cursor: "pointer" }}
            >
              Assign to me
            </button>
          )}
        </div>
      )}

      {/* ── 3-column body ── */}
      <div
        style={{ display: "flex", flex: 1, overflow: "hidden", height: CONTENT_H }}
        {...(canEdit ? {} : readOnlyGuards)}
      >

        {/* ═══ Column 1 — Areas list (220px, white) ═══ */}
        <div data-readonly-ok style={{
          width: `${areasW}px`,
          flexShrink: 0,
          background: "white",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          borderRight: "1px solid #e5e7eb",
        }}>
          {/* col1 header */}
          <div style={{
            padding: "14px 16px",
            borderBottom: "1px solid #f1f5f9",
            flexShrink: 0,
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <Layers size={13} color="#94a3b8" />
              <span style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                Inspection Areas
              </span>
            </div>
          </div>

          {/* sections list */}
          <div style={{ flex: 1, overflowY: "auto" }}>
            {sections.length === 0 ? (
              <p style={{ padding: "20px 14px", fontSize: "12px", color: "#94a3b8", textAlign: "center" }}>
                No sections available
              </p>
            ) : (
              sections.map(s => (
                <SectionListItem
                  key={s.id}
                  section={s}
                  isSelected={s.id === selectedSectionId}
                  onClick={() => setSelectedSectionId(s.id)}
                  pendingItems={pendingItemsFor(s)}
                  mark={changeMark(s, inspection.returnCount, resubmission?.addedKeys)}
                  round={inspection.returnCount ?? 0}
                  wholeName={!!postDilapOriginal}
                />
              ))
            )}
          </div>

          {/* progress bar footer */}
          <div style={{
            padding: "12px 14px",
            borderTop: "1px solid #f1f5f9",
            flexShrink: 0,
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "6px" }}>
              <span style={{ fontSize: "11px", color: "#94a3b8" }}>Review Progress</span>
              <span style={{ fontSize: "11px", fontWeight: 700, color: "#1a2a4a" }}>
                {reviewedCount} / {sections.length}
              </span>
            </div>
            <div style={{ height: "4px", background: "#f1f5f9", borderRadius: "2px", overflow: "hidden" }}>
              <div style={{
                height: "100%",
                width: sections.length > 0 ? `${(reviewedCount / sections.length) * 100}%` : "0%",
                background: "#2563eb",
                borderRadius: "2px",
                transition: "width 0.3s ease",
              }} />
            </div>
            <p style={{ fontSize: "11px", color: "#94a3b8", margin: "6px 0 0", textAlign: "center" }}>
              {reviewedCount} of {sections.length} sections reviewed
            </p>
          </div>
        </div>

        <ResizeHandle width={areasW} onChange={setAreasW} min={0} max={520} grows="right" initial={220} />

        {/* ═══ Column 2 — Inspector's Form (flex:1) ═══ */}
        <div style={{
          flex: 1,
          minWidth: "240px",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          background: "#f5f6fa",
          borderRight: "1px solid #e5e7eb",
        }}>
          {/* col2 header — white card with icon + name + status */}
          <div style={{
            padding: "14px 20px",
            background: "white",
            borderBottom: "1px solid #e5e7eb",
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            gap: "10px",
          }}>
            {selectedSection ? (
              <>
                <span style={{ fontSize: "20px" }}>{selectedSection.icon}</span>
                <div>
                  <h2 style={{ fontSize: "14px", fontWeight: 700, color: "#1a2a4a", margin: 0 }}>
                    {selectedSection.name}
                  </h2>
                  <span style={{ fontSize: "11px", color: "#94a3b8" }}>
                    Inspector's recorded data
                  </span>
                </div>
                <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: "8px" }}>
                  {selectedSection.damages.length > 0 && (
                    <span style={{
                      fontSize: "11px", fontWeight: 600, color: "#d97706",
                      background: "#fef3c7", padding: "3px 8px", borderRadius: "6px",
                      display: "flex", alignItems: "center", gap: "4px",
                      border: "1px solid #fde68a",
                    }}>
                      <AlertTriangle size={11} />
                      {selectedSection.damages.length} damage{selectedSection.damages.length !== 1 ? "s" : ""}
                    </span>
                  )}
                  <ReviewStatusPill status={selectedSection.reviewStatus} />
                </div>
              </>
            ) : (
              <h2 style={{ fontSize: "14px", fontWeight: 700, color: "#94a3b8", margin: 0 }}>
                Select a section
              </h2>
            )}
          </div>

          {/* col2 scrollable body */}
          <div style={{ flex: 1, overflowY: "auto", padding: "20px" }}>
            {!selectedSection ? (
              <EmptyState message="Select an area from the list to view its data" />
            ) : (() => {
              const template = templates[selectedSection.key ?? selectedSection.id];
              const isJobInfo = (selectedSection.key ?? selectedSection.id).startsWith("job-info");
              return (
                <>
                  {/* Fields card — the full template-driven view of every field
                      the inspector filled in on mobile, not a flat summary.
                      Job Information keeps its editable form (feeds the report
                      header) since a reviewer can correct it directly. */}
                  {isPostDilapKey(selectedSection.key) ? (
                    postDilapOriginal ? (
                      <PostDilapReviewPanel
                        section={selectedSection}
                        original={postDilapOriginal}
                        locked={selectedSection.reviewStatus === "approved"}
                        onSave={async (patch) => { await patchSection(inspection.id, selectedSection.id, patch); }}
                      />
                    ) : (
                      <EmptyState message={postDilapOriginal === null ? "The original report could not be loaded." : "Loading the original report…"} />
                    )
                  ) : isJobInfo ? (
                    <div style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: "12px", overflow: "hidden", marginBottom: "16px", boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
                      <div style={{ padding: "12px 16px", borderBottom: "1px solid #f1f5f9" }}>
                        <p style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.06em", margin: 0, display: "flex", alignItems: "center", gap: "5px" }}>
                          <FileText size={12} /> Field Data — editable, feeds the report header
                        </p>
                      </div>
                      <JobInfoFieldsForm
                        section={selectedSection}
                        inspection={inspection}
                        inspector={getUser(inspection.inspectorId)}
                        template={template}
                        onSave={(fields) => updateSectionFields(selectedSection.id, fields)}
                        onDirtyChange={(d) => setJobInfoDirty(d ? selectedSection.id : null)}
                      />
                    </div>
                  ) : template ? (() => {
                    const currentAnswers = answerEdits[selectedSection.id] ?? ((selectedSection.answers as AnswerTree | null | undefined) ?? {});
                    const dirty = selectedSection.id in answerEdits || (restoreEdits[selectedSection.id]?.length ?? 0) > 0;
                    const removedHere = removedPhotosNow(selectedSection);
                    const photosLocked = selectedSection.reviewStatus === "approved" ? "This section is approved, so its photos are locked. Press Undo approval to add or remove photos." : undefined;
                    const saving = savingAnswersFor === selectedSection.id;
                    // Save Changes sits at the top and again at the bottom of the card, so a reviewer who has scrolled down the questions need not scroll back up to save.
                    const saveControls = (
                      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                        {!dirty && answersSavedAt[selectedSection.id] && (
                          <span style={{ fontSize: "11px", color: "#16a34a", fontWeight: 600 }}>Saved</span>
                        )}
                        <button
                          data-action="save-field-data"
                          onClick={() => { saveSectionAnswers(selectedSection).catch((e) => window.alert(e instanceof Error ? e.message : "Could not save the changes. Please try again.")); }}
                          disabled={!dirty || saving}
                          style={{
                            display: "flex", alignItems: "center", gap: "6px",
                            padding: "6px 13px", borderRadius: "7px",
                            background: !dirty || saving ? "#94a3b8" : "#1a2a4a",
                            color: "white", fontSize: "11px", fontWeight: 700, border: "none",
                            cursor: !dirty || saving ? "not-allowed" : "pointer",
                          }}
                        >
                          <Save size={12} />
                          {saving ? "Saving…" : "Save Changes"}
                        </button>
                      </div>
                    );
                    return (
                      <div style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: "12px", overflow: "hidden", marginBottom: "16px", boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
                        <div style={{ padding: "12px 16px", borderBottom: "1px solid #f1f5f9", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                          <p style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.06em", margin: 0, display: "flex", alignItems: "center", gap: "5px" }}>
                            <FileText size={12} /> Field Data — editable
                          </p>
                          {saveControls}
                        </div>
                        <div style={{ padding: "16px" }}>
                          {(() => {
                            const items = pendingItemsFor(selectedSection);
                            if (items.length === 0) return null;
                            return (
                              <div style={{ border: "1.5px solid #dc2626", background: "#fef2f2", borderRadius: "8px", padding: "10px 12px", marginBottom: "14px" }}>
                                <p style={{ fontSize: "12px", fontWeight: 700, color: "#b91c1c", margin: "0 0 4px" }}>
                                  Still to complete ({items.length})
                                </p>
                                <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "12px", color: "#7f1d1d" }}>
                                  {items.map((it, i) => (
                                    <li key={i}>{it}</li>
                                  ))}
                                </ul>
                              </div>
                            );
                          })()}
                          {/* Photo editing is ON here (unlike before) -- the reviewer
                              can now attach a photo straight into the same per-field
                              "Photos" slot the inspector filled in (a specific
                              damage's own photos, an item's own photos, etc.),
                              not just the generic section/damage sidecar lists
                              below. See saveSectionAnswers for how this is kept
                              from conflicting with that separate mechanism. */}
                          <PhotoUploadContext.Provider
                            value={{
                              inspectionId: inspection!.id,
                              sectionKey: selectedSection.key ?? selectedSection.id,
                              gallery: inspectionPhotoSources(sections, selectedSection.id),
                              ...(photosLocked ? { photosLocked } : {}),
                            }}
                          >
                            <AreaContext.Provider value={{ section: selectedSection.name, sections: sections.map((s) => s.name) }}>
                            <PreviousStageSection
                              inspectionId={inspection!.id}
                              sectionKey={selectedSection.key ?? selectedSection.id}
                              answers={currentAnswers}
                              onChange={(key, value) => setSectionAnswer(selectedSection, key, value)}
                              readOnly={false}
                              showMissing={pendingItemsFor(selectedSection).length > 0 || !!checkDefects[selectedSection.id]}
                              fallback={
                              <SectionFieldEditor
                                fields={formOf(selectedSection, template, currentAnswers)}
                                scope={currentAnswers}
                                onChange={(key, value) => setSectionAnswer(selectedSection, key, value)}
                                readOnly={false}
                                showMissing={pendingItemsFor(selectedSection).length > 0 || !!checkDefects[selectedSection.id]}
                              />
                              }
                            />
                            </AreaContext.Provider>
                          </PhotoUploadContext.Provider>
                          <RemovedPhotosBox photos={removedHere} locked={photosLocked} onRestore={(photo) => restoreRemovedPhoto(selectedSection, photo)} />
                        </div>
                        <div data-field-data-footer="" style={{ padding: "12px 16px", borderTop: "1px solid #f1f5f9", display: "flex", alignItems: "center", justifyContent: "flex-end" }}>
                          {saveControls}
                        </div>
                      </div>
                    );
                  })() : Object.keys(selectedSection.fields).length > 0 && (
                    <div style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: "12px", overflow: "hidden", marginBottom: "16px", boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
                      <div style={{ padding: "12px 16px", borderBottom: "1px solid #f1f5f9" }}>
                        <p style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.06em", margin: 0, display: "flex", alignItems: "center", gap: "5px" }}>
                          <FileText size={12} /> Field Data
                        </p>
                      </div>
                      <FieldsView section={selectedSection} />
                    </div>
                  )}

                  {/* Damages — shown as its own card only when there's no
                      template (a template-backed section already shows every
                      damage-list instance, in full, inside the Field Data card). */}
                  {!template && selectedSection.damages.length > 0 && (
                    <div style={{ marginBottom: "16px" }}>
                      <p style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.06em", margin: "0 0 10px", display: "flex", alignItems: "center", gap: "5px" }}>
                        <AlertTriangle size={12} /> Damage Records ({selectedSection.damages.length})
                      </p>
                      {selectedSection.damages.map(d => <DamageCard key={d.id} damage={d} />)}
                    </div>
                  )}

                  {/* Additional photos -- attached by the inspector outside any
                      specific template field (e.g. shots from an external
                      camera). Bulk-downloadable so a reviewer isn't stuck
                      opening them one at a time. A photo removed in Field Data is
                      not listed: it is restored from Field Data's "Removed photos". */}
                  {(() => {
                    const removedKeys = new Set(removedPhotosNow(selectedSection).map((p) => photoKey(p.url)));
                    const additional = selectedSection.photos.filter((u) => !removedKeys.has(photoKey(u)));
                    // A removed photo restored in Field Data shows as in the report already (Save Changes puts it back).
                    const restoringKeys = new Set(restoredPhotosNow(selectedSection).map(photoKey));
                    const leftOut = (selectedSection.excludedPhotoUrls ?? []).filter((u) => !restoringKeys.has(photoKey(u)));
                    return additional.length > 0 && (
                    <div style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: "12px", padding: "16px 20px", boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
                        <p style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.06em", margin: 0 }}>
                          Additional Photos ({additional.length})
                        </p>
                        <button type="button" onClick={() => { api.downloadSectionPhotos(selectedSection.id).catch((e) => window.alert(e instanceof Error ? e.message : "Could not download the photos.")); }} style={{ fontSize: "11px", fontWeight: 600, color: "#2563eb", background: "none", border: "none", padding: 0, cursor: "pointer" }}>
                          Download all
                        </button>
                      </div>
                      <PhotosGrid photos={additional} excluded={leftOut} onToggle={(url) => toggleSectionPhoto(selectedSection, url)} />
                    </div>
                    );
                  })()}

                  {!template && Object.keys(selectedSection.fields).length === 0 && selectedSection.damages.length === 0 && selectedSection.photos.length === 0 && (
                    <EmptyState message="No data recorded for this section" />
                  )}
                </>
              );
            })()}
          </div>
        </div>

        <ResizeHandle width={reportW} onChange={setReportW} min={0} max={900} grows="left" initial={360} />

        {/* ═══ Column 3 — Report Editor (360px, white) ═══ */}
        <div style={{
          width: `${reportW}px`,
          flexShrink: 0,
          background: "white",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          borderLeft: "1px solid #e5e7eb",
        }}>
          {/* col3 header */}
          <div style={{
            padding: "14px 18px",
            borderBottom: "1px solid #f1f5f9",
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            flexWrap: "wrap",
          }}>
            <span style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.06em" }}>
              Report Content
            </span>
            {/* The selected section's own Approve. Approve All is only on the last section of the list, after the reviewer has been
                through the others: on every section it was too easy to press by mistake. */}
            {selectedSection && (() => {
              const approved = selectedSection.reviewStatus === "approved";
              const isLast = selectedSection.id === sections[sections.length - 1]?.id;
              const allApproved = sections.every((s) => s.reviewStatus === "approved");
              const refused = refusal && (refusal.id === selectedSection.id || refusal.id === "all") ? refusal.message : null;
              return (
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {refused && (
                    <span data-approve-refused="" role="alert" style={{ flexBasis: "100%", textAlign: "right", fontSize: "11px", fontWeight: 600, color: "#b91c1c" }}>
                      {refused}
                    </span>
                  )}
                  <button
                    data-action="approve-section"
                    onClick={() => { approveSection(selectedSection).catch((e) => window.alert(e instanceof Error ? e.message : "Could not approve the section.")); }}
                    disabled={approved || busy || hasUnsavedEdits(selectedSection)}
                    title={approved ? "This section is approved" : hasUnsavedEdits(selectedSection) ? UNSAVED : `Approve ${selectedSection.name}`}
                    style={{
                      padding: "5px 11px",
                      borderRadius: "7px",
                      background: approved ? "#16a34a" : "#dcfce7",
                      color: approved ? "white" : "#16a34a",
                      fontSize: "11px",
                      fontWeight: 700,
                      border: `1.5px solid ${approved ? "#16a34a" : "#bbf7d0"}`,
                      cursor: approved || busy ? "default" : "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "5px",
                    }}
                  >
                    <CheckCircle size={12} />
                    {approved ? "Approved" : "Approve"}
                  </button>
                  {/* Approved by mistake: back to not reviewed, so it can be checked and approved again. */}
                  {approved && (
                    <button
                      data-action="undo-approve"
                      onClick={() => setReviewStatus(selectedSection.id, "pending")}
                      disabled={busy}
                      title={`Undo the approval of ${selectedSection.name} (it goes back to not reviewed)`}
                      style={{
                        padding: "5px 11px",
                        borderRadius: "7px",
                        background: "white",
                        color: "#92400e",
                        fontSize: "11px",
                        fontWeight: 700,
                        border: "1.5px solid #f59e0b",
                        cursor: busy ? "default" : "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: "5px",
                      }}
                    >
                      <RotateCcw size={12} />
                      Undo approval
                    </button>
                  )}
                  {isLast && (
                    <button
                      data-action="approve-all"
                      onClick={approveAll}
                      disabled={allApproved || busy}
                      title={allApproved ? "Every section is approved" : "Approve every section of this inspection"}
                      style={{
                        padding: "5px 11px",
                        borderRadius: "7px",
                        background: allApproved || busy ? "#94a3b8" : "#1a2a4a",
                        color: "white",
                        fontSize: "11px",
                        fontWeight: 700,
                        border: "none",
                        cursor: allApproved || busy ? "not-allowed" : "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: "5px",
                        transition: "background 0.12s",
                      }}
                      onMouseEnter={e => { if (!allApproved && !busy) e.currentTarget.style.background = "#0f1d35"; }}
                      onMouseLeave={e => { if (!allApproved && !busy) e.currentTarget.style.background = "#1a2a4a"; }}
                    >
                      <CheckCircle size={12} />
                      Approve All
                    </button>
                  )}
                </div>
              );
            })()}
          </div>

          {/* col3 scrollable body */}
          <div style={{ flex: 1, overflowY: "auto", padding: "16px 18px", display: "flex", flexDirection: "column", gap: "16px" }}>
            {!selectedSection ? (
              <p style={{ color: "#94a3b8", fontSize: "13px", textAlign: "center", paddingTop: "32px" }}>
                Select a section to edit its report
              </p>
            ) : (
              <>
                {/* ── Branch: Job Info & Description keep original style ── */}
                {isPostDilapKey(selectedSection.key) ? (
                  <div>
                    <label style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "8px" }}>
                      Report Content
                    </label>
                    <div style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: "10px", padding: "16px 18px", borderLeft: "3px solid #2563eb" }}>
                      {postDilapOriginal ? <PostDilapPreview section={selectedSection} original={postDilapOriginal} inspection={inspection} /> : <p style={{ fontSize: "12px", color: "#94a3b8", margin: 0 }}>Loading…</p>}
                    </div>
                  </div>
                ) : (selectedSection.key ?? selectedSection.id).startsWith("job-info") ? (
                  <div>
                    <label style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "8px" }}>
                      Report Text
                    </label>
                    {/* Generated report cover — exactly what prints on the official report */}
                    <div style={{
                      background: "white",
                      border: "1px solid #e5e7eb",
                      borderRadius: "10px",
                      padding: "16px 18px",
                      borderLeft: "3px solid #2563eb",
                    }}>
                      {/* a Construction report has its own cover (stage, purpose, general), which is what is shown here for one */}
                      {isConstructionInspection(inspection)
                        ? (constructionModel ? <ConstructionCover r={buildReportHeader(inspection, getUser(inspection.inspectorId))} model={constructionModel} inspection={inspection} compact /> : <p style={{ fontSize: "12px", color: "#94a3b8", margin: 0 }}>Loading the cover…</p>)
                        : <ReportCover header={buildReportHeader(inspection, getUser(inspection.inspectorId))} compact />}
                    </div>
                  </div>
                ) : (selectedSection.key ?? selectedSection.id).startsWith("description") ? (
                  <div>
                    <label style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "8px" }}>
                      Report Text
                    </label>
                    {/* Description & Overview — same template that prints on the report */}
                    <div style={{
                      background: "white",
                      border: "1px solid #e5e7eb",
                      borderRadius: "10px",
                      padding: "16px 18px",
                      borderLeft: "3px solid #2563eb",
                    }}>
                      {textEditingFor === selectedSection.id
                        ? textEditorFor(selectedSection, selectedSection)
                        : <ReportEditContext.Provider value={editApiFor(selectedSection)}><ReportDescription inspection={inspection} reportText={selectedSection.reportText} compact /></ReportEditContext.Provider>}
                      <div style={{ display: "flex", gap: "16px", alignItems: "center", marginTop: "12px" }}>
                        {textEditingFor !== selectedSection.id && editTextButton(selectedSection)}
                        <button
                          onClick={() => updatePhotoArchiveUrl(selectedSection)}
                          title="The 'Click here' photo link in the report is generated automatically from the job number. Use this only to override it."
                          style={{ fontSize: "11px", color: "#2563eb", background: "none", border: "none", cursor: "pointer", padding: 0, fontWeight: 600 }}
                        >
                          📎{" "}
                          {typeof (selectedSection.fields as Record<string, unknown> | null | undefined)?.photoArchiveUrl === "string" &&
                          (selectedSection.fields as Record<string, unknown>).photoArchiveUrl
                            ? "Edit photo link override"
                            : "Override photo link"}
                        </button>
                      </div>
                    </div>
                    {ownLayoutPhotoPanel()}
                  </div>
                ) : (selectedSection.key ?? selectedSection.id).startsWith("notes") ? (
                  <div>
                    <label style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "8px" }}>
                      Report Text
                    </label>
                    <div style={{
                      background: "white",
                      border: "1px solid #e5e7eb",
                      borderRadius: "10px",
                      padding: "16px 18px",
                      borderLeft: "3px solid #2563eb",
                    }}>
                      {textEditingFor === selectedSection.id ? textEditorFor(selectedSection, selectedSection) : (
                        <>
                          {/* As they print (savedText.ts), one for one with the saved lines. */}
                          {printedLines(inspection, selectedSection).map((p, j) => p && (
                            <p key={j} style={{ fontSize: "13px", lineHeight: 1.7, color: "#374151", margin: "0 0 10px", textAlign: "justify" }}>
                              <ReportEditContext.Provider value={editApiFor(selectedSection)}>
                                <EditableText text={p} onSave={(next) => saveLineOf(selectedSection, j, next)} />
                              </ReportEditContext.Provider>
                            </p>
                          ))}
                          {editTextButton(selectedSection)}
                        </>
                      )}
                      {/* Standard SCOPE + Conditions appendices that print with this section */}
                      <div style={{ marginTop: "16px", borderTop: "1px solid #f1f5f9", paddingTop: "14px" }}>
                        {printsAgreement(reportProfileOf(inspection.type, inspection.propertyType)) ? (
                          <ReportAgreement compact />
                        ) : (
                          <>
                            <ReportScope compact />
                            <div style={{ marginTop: "20px" }}>
                              <ReportConditions compact />
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                    {ownLayoutPhotoPanel()}
                  </div>
                ) : (
                  /* Every category: description → photographs → cracks (described + imaged).
                     The exact ReportSection that prints on the official report. */
                  <div>
                    <label style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "8px" }}>
                      Report Content
                    </label>
                    {selectedSection.reviewStatus !== "approved" && reportLocked !== true && !isConstructionKey(selectedKey) && (
                      <p data-click-edit-hint="" style={{ margin: "-4px 0 8px", fontSize: "11px", color: "#64748b" }}>Click any sentence (or a "Please refer to Photographs" line) to edit it in place, or use ✏ Edit text for the whole section.</p>
                    )}
                    <div style={{
                      background: "white",
                      border: "1px solid #e5e7eb",
                      borderRadius: "10px",
                      padding: "16px 18px",
                      borderLeft: "3px solid #2563eb",
                    }}>
                      {textEditingFor === selectedSection.id ? textEditorFor(selectedSection, shownSection) : (
                        <>
                          {constructionView && constructionModel
                            ? <ConstructionSectionPreview model={constructionModel} sectionKey={selectedKey} />
                            : (
                              <ReportWordingStyleContext.Provider value={photoRefStyle}>
                                <ReportEditContext.Provider value={editApiFor(selectedSection)}>
                                  <ReportHeadingsContext.Provider value={inspection.sectionHeadings ?? {}}>
                                    <ReportSection
                                      section={withExcludedPhotosRemoved(withoutDeletedPhotos({ deletedPhotoIds: inspection.deletedPhotoIds, sections: [shownSection] }).sections[0]!)}
                                      heading={printedHeadingOf(shownSection)}
                                      printLines={(lines) => printedLines(inspection, shownSection, lines).map(withoutNoDefectsSentence)}
                                      compact
                                      singleStorey={isSingleStorey(inspection)}
                                    />
                                  </ReportHeadingsContext.Provider>
                                </ReportEditContext.Provider>
                              </ReportWordingStyleContext.Provider>
                            )}
                          {editTextButton(selectedSection)}
                        </>
                      )}
                    </div>
                    {/* Every photo captured for this category, with a checkbox to
                        leave specific ones out of the report above -- unchecking
                        one here is exactly what the preview and the printed
                        report both reflect. The reviewer can also attach an
                        extra photo of their own here, either onto the
                        section generally or onto one specific crack/defect
                        below -- it then prints in that exact spot. */}
                    <div style={{ marginTop: "14px" }}>
                      {constructionView && templates[selectedKey] ? (
                        // A Construction section: its photos where they print -- each defect, each row with its own photos -- each with its own "+ Add".
                        <>
                          <label style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "8px" }}>
                            Photos For Report
                          </label>
                          <div style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: "10px", padding: "4px 16px 14px" }}>
                            <ConstructionPhotoPicker
                              groups={constructionPhotoGroups(templates[selectedKey]!.fields, answerEdits[selectedSection.id] ?? (selectedSection.answers as AnswerTree | null | undefined))}
                              additional={selectedSection.photos}
                              excluded={selectedSection.excludedPhotoUrls ?? []}
                              busyId={uploadingFor}
                              onToggle={(url) => toggleSectionPhoto(selectedSection, url)}
                              onAdd={(group, file) => addGroupPhoto(selectedSection, group, file)}
                              onUse={(group, url) => useAdditionalPhoto(selectedSection, group, url)}
                            />
                          </div>
                        </>
                      ) : templates[selectedKey] ? (
                        // Every other report type: the photo tools -- photos grouped where they print, with edit, resize, reorder, move, add, replace and delete.
                        <>
                          <label style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "8px" }}>
                            Select Photos For Report
                          </label>
                          <div style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: "10px", padding: "10px 16px 14px" }}>
                            <ReviewerPhotoPanel
                              inspection={inspection!}
                              section={selectedSection}
                              template={templates[selectedKey]!}
                              answers={answerEdits[selectedSection.id] ?? ((selectedSection.answers as AnswerTree | null | undefined) ?? {})}
                              locked={selectedSection.reviewStatus === "approved"}
                              onSaveAnswers={(next, extra) => saveSectionAnswers(selectedSection, next, { ...extra, replaceDamagePhotos: true })}
                              onReopen={() => setReviewStatus(selectedSection.id, "pending")}
                              gallery={inspectionPhotoSources(inspection!.sections, selectedSection.id)}
                              removed={removedPhotosNow(selectedSection).map((p) => p.url)}
                              restoring={restoredPhotosNow(selectedSection)}
                              onDelete={removePhotos}
                              onRestore={putPhotosBack}
                            />
                          </div>
                        </>
                      ) : (
                      <>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
                        <label style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                          Select Photos For Report
                        </label>
                        <AddPhotoButton
                          busy={uploadingFor === selectedSection.id}
                          onPick={(file) => addSectionPhoto(selectedSection, file)}
                        />
                      </div>
                      <div style={{ background: "white", border: "1px solid #e5e7eb", borderRadius: "10px", padding: "14px 16px" }}>
                        {selectedSection.photos.length > 0 ? (
                          <SelectablePhotoGrid
                            photos={selectedSection.photos}
                            excludedPhotoUrls={selectedSection.excludedPhotoUrls ?? []}
                            onToggle={(url) => toggleSectionPhoto(selectedSection, url)}
                          />
                        ) : (
                          <p style={{ fontSize: "12px", color: "#94a3b8", margin: 0 }}>No general photos for this section yet.</p>
                        )}
                        {selectedSection.damages.map((d) => (
                          <div key={d.id} style={{ marginTop: "14px", paddingTop: "12px", borderTop: "1px solid #f1f5f9" }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "6px" }}>
                              <p style={{ fontSize: "11px", fontWeight: 600, color: "#64748b", margin: 0 }}>{d.type} — {d.location}</p>
                              <AddPhotoButton
                                label="+ Add"
                                busy={uploadingFor === d.id}
                                onPick={(file) => addDamagePhoto(selectedSection, d, file)}
                              />
                            </div>
                            {d.photos.length > 0 && (
                              <SelectablePhotoGrid
                                photos={d.photos}
                                excludedPhotoUrls={d.excludedPhotoUrls ?? []}
                                onToggle={(url) => toggleDamagePhoto(d, url)}
                              />
                            )}
                          </div>
                        ))}
                      </div>
                      </>
                      )}
                    </div>
                  </div>
                )}

                {previousReview && compareTexts && selectedSection.reviewStatus !== "approved" && (
                  <ChangedSectionCompare
                    round={inspection.returnCount ?? 0}
                    previous={previousReview}
                    newText={compareTexts.newText}
                    newWithEdits={compareTexts.withEdits}
                    busy={busy || !canEdit}
                    onUse={(text) => updateSectionReportText(selectedSection.id, text)}
                  />
                )}

                {/* ── Divider before review controls ── */}
                <div style={{ height: "1px", background: "#e5e7eb", margin: "4px 0" }} />

                {/* Reviewer comment */}
                <div>
                  <label style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "6px" }}>
                    Reviewer Comment
                  </label>
                  <textarea
                    value={reviewComments[selectedSection.id] ?? ""}
                    onChange={e => setReviewComments(prev => ({ ...prev, [selectedSection.id]: e.target.value }))}
                    placeholder="Add a comment for the inspector…"
                    rows={3}
                    style={{
                      width: "100%",
                      padding: "12px 14px",
                      borderRadius: "10px",
                      border: "1.5px solid #e5e7eb",
                      background: "white",
                      fontSize: "13px",
                      lineHeight: 1.7,
                      color: "#1a2a4a",
                      resize: "vertical",
                      fontFamily: "Inter, -apple-system, sans-serif",
                      outline: "none",
                      boxSizing: "border-box",
                      transition: "border-color 0.12s",
                    }}
                    onFocus={e => (e.currentTarget.style.borderColor = "#2563eb")}
                    onBlur={e => (e.currentTarget.style.borderColor = "#e5e7eb")}
                  />
                </div>

                {/* Action buttons */}
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                    Section Decision
                  </div>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button
                      data-action="approve-section-decision"
                      onClick={() => { approveSection(selectedSection).catch((e) => window.alert(e instanceof Error ? e.message : "Could not approve the section.")); }}
                      disabled={hasUnsavedEdits(selectedSection)}
                      title={hasUnsavedEdits(selectedSection) ? UNSAVED : undefined}
                      style={{
                        flex: 1,
                        padding: "9px 8px",
                        borderRadius: "8px",
                        background: selectedSection.reviewStatus === "approved" ? "#16a34a" : "#dcfce7",
                        color: selectedSection.reviewStatus === "approved" ? "white" : "#16a34a",
                        fontSize: "12px",
                        fontWeight: 700,
                        border: `1.5px solid ${selectedSection.reviewStatus === "approved" ? "#16a34a" : "#bbf7d0"}`,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "5px",
                        transition: "all 0.12s",
                      }}
                    >
                      <CheckCircle size={13} />
                      Approve
                    </button>
                    <button
                      onClick={() => setReviewStatus(selectedSection.id, "revision-requested")}
                      style={{
                        flex: 1,
                        padding: "9px 8px",
                        borderRadius: "8px",
                        background: selectedSection.reviewStatus === "revision-requested" ? "#d97706" : "#fef3c7",
                        color: selectedSection.reviewStatus === "revision-requested" ? "white" : "#d97706",
                        fontSize: "12px",
                        fontWeight: 700,
                        border: `1.5px solid ${selectedSection.reviewStatus === "revision-requested" ? "#d97706" : "#fde68a"}`,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "5px",
                        transition: "all 0.12s",
                      }}
                    >
                      <RotateCcw size={13} />
                      Revision
                    </button>
                  </div>
                  {/* Current review status pill */}
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", paddingTop: "2px" }}>
                    <span style={{ fontSize: "11px", color: "#94a3b8" }}>Section status:</span>
                    <ReviewStatusPill status={selectedSection.reviewStatus} />
                  </div>
                </div>
              </>
            )}
          </div>

          {/* col3 footer — Submit Review */}
          <div style={{
            padding: "14px 18px",
            borderTop: "1px solid #e5e7eb",
            background: "white",
            flexShrink: 0,
          }}>
            <div style={{ marginBottom: "10px", padding: "8px 12px", background: "#f8fafc", borderRadius: "8px", display: "flex", justifyContent: "space-between", border: "1px solid #f1f5f9" }}>
              <span style={{ fontSize: "11px", color: "#94a3b8" }}>Sections reviewed</span>
              <span style={{ fontSize: "11px", fontWeight: 700, color: "#1a2a4a" }}>
                {reviewedCount} / {sections.length}
              </span>
            </div>
            <button
              onClick={() => {
                alert("Review submitted successfully!");
                navigate("/reviewer/dashboard");
              }}
              disabled={sections.length === 0}
              style={{
                width: "100%",
                padding: "13px",
                borderRadius: "10px",
                background: sections.length === 0 ? "#94a3b8" : "linear-gradient(135deg, #0f1d35, #1a2a4a)",
                color: "white",
                fontSize: "13px",
                fontWeight: 700,
                border: "none",
                cursor: sections.length === 0 ? "not-allowed" : "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
                transition: "opacity 0.12s",
              }}
              onMouseEnter={e => {
                if (sections.length > 0) e.currentTarget.style.opacity = "0.9";
              }}
              onMouseLeave={e => {
                if (sections.length > 0) e.currentTarget.style.opacity = "1";
              }}
            >
              <Send size={14} />
              Submit Review
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}

/** The text editor for the Description section, with the page's own sentences (works, scope, ...) to edit as well. */
function DescriptionTextEditor({ inspection, ...props }: { inspection: Inspection } & Omit<Parameters<typeof ReportTextEditor>[0], "descriptionBlocks">) {
  const { blocks } = useDescriptionContent(inspection, props.section.reportText);
  return <ReportTextEditor {...props} descriptionBlocks={blocks} />;
}
