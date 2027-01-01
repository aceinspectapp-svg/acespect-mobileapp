import { useEffect, useRef, useState } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router";
import { ArrowLeft, Plus, Camera, Save, Send, CheckCircle, MessageSquare } from "lucide-react";
import { STATUS_CONFIG, statusConfigOf } from "../../mockData";
import { useAppData, useInspectionDetail } from "../../data";
import { AuditHistoryButton } from "../../components/AuditHistoryButton";
import { resolveMediaUrl } from "../../api";
import { StatusBadge } from "../../components/WebLayout";
import { SectionFieldEditor, PhotoUploadContext, AreaContext } from "../../components/SectionFieldEditor";
import { PreviousStageSection } from "../../components/PreviousStageSection";
import { unanswered, withoutOwnRequirements } from "../../previousStage/logic";
import {
  ActiveTemplate,
  AnswerTree,
  AnswerValue,
  fetchActiveTemplate,
  flattenSectionToDraft,
  meetsAllRequireWhen,
  listMissingItems,
  meetsAllRequiredFields,
} from "../../templateFields";
import { startedOnOlderForm, withConstructionAge } from "../../constructionAge";
import { markOlderForm, withAutoAnswers } from "../../defectQuestion";
import type { FormSection } from "../../mockData";
import type { PostDilapAnswers } from "../../postDilapTypes";
import { inspectionIdFromTitle, propertyIdFromTitle } from "../../constants/inspectionData";
import { reportProfileOf } from "../../wording/profile";
import { api } from "../../api";
import { isStarted, missingSections, sectionsWithMissing } from "../../missingSections";
import { useInspectionOriginal } from "../../postdilap/PostDilapReport";
import { isPostDilapKey, originalNames, recordedInWords } from "../../postdilap/wording";
import { MissingSectionsDialog } from "../../components/MissingSectionsDialog";
import { hasNoDateYet, oneLineAddress } from "../../officeJobs";

// Sections are deleted + recreated wholesale on every draft save (see
// inspections.service.ts `update`), so `section.id` is a new DB row id after
// each save/autosave. `key` (falling back to `id` for legacy/custom sections
// that predate it) is the stable identity that survives across saves -- used
// here to key selection + in-progress edits so autosaving mid-edit doesn't
// knock the inspector back out of the section they're editing.
function sectionKeyOf(s: Pick<FormSection, "id" | "key">): string {
  return s.key ?? s.id;
}

/**
 * The section open when an inspection is opened: its Job Information, so one click on the job shows the job's details. The dashboard's
 * "Notes" button (?tab=notes) opens on the note box instead, and an inspection without Job Information opens with nothing selected.
 */
export function openingSectionKey(sections: Pick<FormSection, "id" | "key">[], tab: string | null): string | null {
  if (tab === "notes") return null;
  const jobInfo = sections.find((s) => sectionKeyOf(s).startsWith("job-info"));
  return jobInfo ? sectionKeyOf(jobInfo) : null;
}

export function InspectorFormEditor() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { saveInspectionDraft, finalizeInspection, loading, currentUser, getUser } = useAppData();
  const { inspection: detailed, loadingDetail } = useInspectionDetail(id);
  const inspection = detailed ?? null;
  const [note, setNote] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [photoHover, setPhotoHover] = useState(false);
  const [searchParams] = useSearchParams();
  // undefined: nothing chosen yet (openingSectionKey decides); null: closed by the inspector.
  const [chosenSectionKey, setSelectedSectionKey] = useState<string | null | undefined>(undefined);
  const selectedSectionKey = chosenSectionKey === undefined ? openingSectionKey(inspection?.sections ?? [], searchParams.get("tab")) : chosenSectionKey;
  // sectionKey -> its current published template (or null once we know none
  // exists for that key, e.g. a legacy/custom section).
  const [templates, setTemplates] = useState<Record<string, ActiveTemplate | null>>({});
  // sectionKey -> its answers as edited here, not yet saved. Overrides
  // section.answers only for display/save purposes until Save Draft succeeds.
  // Keyed by the stable section key (not the DB row id -- see sectionKeyOf).
  const [answerEdits, setAnswerEdits] = useState<Record<string, AnswerTree>>({});
  // Off until the inspector actually tries to Submit an incomplete
  // inspection -- same "don't show errors on a fresh screen" rule mobile's
  // DynamicSectionScreen follows, just gated on Submit here instead of on
  // leaving each section (the web editor shows every section on one page,
  // not a linear per-section flow).
  const [showMissing, setShowMissing] = useState(false);
  // sectionKey -> its "additional photos" (not tied to any template field --
  // e.g. extra shots from an external camera), as edited here. Overrides
  // section.photos the same way answerEdits overrides section.answers.
  const [photoEdits, setPhotoEdits] = useState<Record<string, string[]>>({});
  // The sections named in the "not started" question before sending; null = not asked.
  const [askMissing, setAskMissing] = useState<string[] | null>(null);

  // Passed to another inspector with "Send to…": only they change it meanwhile; this inspector (who did it) reads it.
  const passedOn = !!inspection?.withInspectorId && inspection.withInspectorId !== currentUser?.id;
  const sentToMe = !!inspection?.withInspectorId && inspection.withInspectorId === currentUser?.id;
  const isDraft = inspection?.status === "draft" && !passedOn;
  const isCompleted = inspection ? (inspection.status === "approved" || inspection.status === "in-review") : false;
  // The stored sections, plus (while it is a draft) each one this report type should have that was never started, in its place. Those are
  // saved only once something is answered in them.
  const { original, error: originalError } = useInspectionOriginal(inspection);
  // Post-dilapidation: "Warehouse - floors (Ground Floor)". Only shown: a section is saved with the name the phone gave it.
  const names = original ? originalNames(original) : null;
  const nameOf = (s: FormSection) => names?.get(sectionKeyOf(s)) ?? s.name;
  const withEdits = (s: FormSection): FormSection => ({ ...s, answers: answerEdits[sectionKeyOf(s)] ?? s.answers, photos: photoEdits[sectionKeyOf(s)] ?? s.photos });
  const listed: { section: FormSection; stored: boolean }[] = !inspection ? []
    : inspection.status !== "draft" ? inspection.sections.map((section) => ({ section, stored: true }))
    : sectionsWithMissing({ ...inspection, sections: inspection.sections.map(withEdits) }, original)
        .map((x) => ({ ...x, section: (x.stored && inspection.sections.find((s) => s.id === x.section.id)) || x.section }));
  /** Not in the inspection yet, but something has been answered in it here: the next save adds it. */
  const isBeingAdded = (x: { section: FormSection; stored: boolean }) => !x.stored && isStarted(withEdits(x.section));
  const missing = inspection?.status === "draft"
    ? missingSections({ ...inspection, sections: listed.filter((x) => x.stored || isBeingAdded(x)).map((x) => withEdits(x.section)) }, original) : [];
  const isMissing = (section: FormSection) => missing.some((m) => m.key === sectionKeyOf(section));
  const selectedSection = listed.find((x) => sectionKeyOf(x.section) === selectedSectionKey)?.section ?? null;

  // A different inspection loaded (or none) -- drop any unsaved edits so
  // they can't bleed from one job into another.
  useEffect(() => {
    setSelectedSectionKey(undefined);
    setAnswerEdits({});
    setShowMissing(false);
    setPhotoEdits({});
    setAskMissing(null);
  }, [id]);

  // The form with the rules it had when this inspection was filled in (constructionAge.ts).
  const formOf = (section: FormSection, template: ActiveTemplate, answers: AnswerTree) => {
    const older = startedOnOlderForm(section, inspection!, template);
    return withoutOwnRequirements(sectionKeyOf(section), withConstructionAge(older ? markOlderForm(template.fields) : template.fields, answers, older), answers);
  };

  // Same required-field + mandatory-defect rules mobile's DynamicSectionScreen
  // enforces before letting the inspector leave a section, applied here to
  // every template-backed section before Submit is allowed to go through. A
  // section with no matching template (legacy/custom data) has nothing to
  // validate against, so it's never treated as incomplete.
  function isSectionComplete(section: FormSection): boolean {
    const template = templates[sectionKeyOf(section)];
    if (!template) return true;
    const answers = answerEdits[sectionKeyOf(section)] ?? (section.answers as AnswerTree | null | undefined) ?? {};
    const fields = formOf(section, template, answers);
    return meetsAllRequireWhen(fields, answers) && meetsAllRequiredFields(fields, answers) && unanswered(sectionKeyOf(section), answers).length === 0;
  }

  // Whether the section reads "Pending" (still being drafted, not marked
  // complete) and exactly which required items are still unanswered -- shown
  // on the section's row and, with red outlines, in its detail panel so an
  // admin can tell the inspector what to finish instead of just "Pending".
  function isSectionPending(section: FormSection): boolean {
    // One not in the inspection yet reads "Not started", with no list of its questions, until something is answered in it.
    if (listed.some((x) => x.section === section && !x.stored && !isBeingAdded(x))) return false;
    return isDraft && !readsComplete(section);
  }
  // A section reads Complete when the app saved it complete -- or when its saved answers meet every rule. The second covers a draft the
  // app saved as unfinished only because a "leave blank to keep the standard name" box was blank (an older app counted it as required),
  // so drafts like that show Complete without anything being changed in them.
  function readsComplete(section: FormSection): boolean {
    if (section.status === "complete") return true;
    const answers = answerEdits[sectionKeyOf(section)] ?? (section.answers as AnswerTree | null | undefined) ?? {};
    return !!templates[sectionKeyOf(section)] && Object.keys(answers).length > 0 && isSectionComplete(section);
  }
  function pendingItems(section: FormSection): string[] {
    const template = templates[sectionKeyOf(section)];
    if (!template || !isSectionPending(section)) return [];
    const answers = answerEdits[sectionKeyOf(section)] ?? (section.answers as AnswerTree | null | undefined) ?? {};
    return [...listMissingItems(formOf(section, template, answers), answers), ...unanswered(sectionKeyOf(section), answers)];
  }

  // Load each distinct section's active template once the inspection is
  // known, so the detail panel can show every field the inspector filled in
  // on mobile instead of a flat one-line-per-key summary.
  useEffect(() => {
    if (!inspection) return;
    const keys = Array.from(new Set(listed.map(x => sectionKeyOf(x.section))));
    const missing = keys.filter(k => !(k in templates));
    if (missing.length === 0) return;
    let cancelled = false;
    const inspectionTypeId = inspectionIdFromTitle(inspection.type);
    const propertyTypeId = propertyIdFromTitle(inspection.propertyType);
    Promise.all(missing.map(key => fetchActiveTemplate(inspectionTypeId, propertyTypeId, key).then(t => [key, t] as const)))
      .then(pairs => {
        if (cancelled) return;
        setTemplates(prev => {
          const next = { ...prev };
          for (const [key, t] of pairs) next[key] = t;
          return next;
        });
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspection, listed.map((x) => sectionKeyOf(x.section)).join()]);

  // Autosave: any unsaved answer/photo edit is written to the server ~1s
  // after the inspector stops typing/uploading, so a reload (or navigating
  // away without remembering to hit "Save Draft") never loses work the way
  // it did when Save Draft was the only path to persistence. Declared above
  // the early "not found" return so hook order stays stable across renders.
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasPendingEdits = Object.keys(answerEdits).length > 0 || Object.keys(photoEdits).length > 0;
  useEffect(() => {
    if (!isDraft || !hasPendingEdits) return;
    autosaveTimer.current = setTimeout(() => {
      saveDraft();
    }, 1000);
    return () => {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answerEdits, photoEdits, isDraft]);

  if (!inspection) {
    return (
      <div style={{ padding: "40px", textAlign: "center", color: "#94a3b8", fontFamily: "Inter, sans-serif", background: "#f5f6fa", minHeight: "100vh" }}>
        <p style={{ fontSize: "18px", fontWeight: 600, color: "#1a2a4a" }}>{loading || loadingDetail ? "Loading…" : "Inspection not found"}</p>
        <button
          onClick={() => navigate("/inspector/dashboard")}
          style={{ marginTop: "16px", padding: "8px 18px", borderRadius: "8px", background: "linear-gradient(135deg, #0f1d35, #1a2a4a)", color: "white", border: "none", cursor: "pointer", fontSize: "13px", fontWeight: 600 }}
        >
          ← Back to Dashboard
        </button>
      </div>
    );
  }

  const sc = statusConfigOf(inspection);

  function setAnswer(sectionKey: string, key: string, value: AnswerValue) {
    setAnswerEdits(prev => {
      const section = listed.find(x => sectionKeyOf(x.section) === sectionKey)?.section;
      const next = { ...(prev[sectionKey] ?? ((section?.answers as AnswerTree | undefined) ?? {})), [key]: value };
      const template = templates[sectionKey];
      // "Any damage / defects?" follows the condition (defectQuestion.ts).
      return { ...prev, [sectionKey]: section && template ? withAutoAnswers(formOf(section, template, next), next) : next };
    });
  }

  function setSectionPhotos(sectionKey: string, photos: string[]) {
    setPhotoEdits(prev => ({ ...prev, [sectionKey]: photos }));
  }

  // Sections are sent whole — the API replaces the stored set. Any
  // template-backed section has its report fields/damages/text re-derived
  // from its (possibly just-edited) answers, so the report view and the
  // damages list never drift out of sync with what was edited here.
  function buildSectionsPayload() {
    return listed.filter((x) => x.stored || isBeingAdded(x)).map(({ section: s }, idx) => {
      const sKey = sectionKeyOf(s);
      const template = templates[sKey];
      const answers = answerEdits[sKey] ?? (s.answers as AnswerTree | null | undefined) ?? undefined;
      const derived = template && answers ? flattenSectionToDraft(template.fields, answers, sKey, reportProfileOf(inspection!.type, inspection!.propertyType)) : null;
      return {
        key: sKey,
        name: s.name,
        icon: s.icon ?? "",
        order: idx,
        status: s.status ?? "pending",
        reportText: derived ? derived.reportText : s.reportText ?? "",
        fields: derived ? derived.fields : s.fields ?? {},
        answers: answers as Record<string, unknown> | undefined,
        photos: photoEdits[sKey] ?? s.photos ?? [],
        damages: (derived ? derived.damages : s.damages ?? []).map((dm, dIdx) => ({
          type: dm.type || "Damage",
          location: dm.location ?? "",
          direction: dm.direction ?? "",
          widthMm: Number(dm.widthMm) || 0,
          lengthMm: Number(dm.lengthMm) || 0,
          notes: dm.notes ?? "",
          photos: dm.photos ?? [],
          order: dIdx,
        })),
      };
    });
  }

  async function saveDraft(): Promise<boolean> {
    if (!isDraft) return true;
    // Snapshot what's being sent so success only clears edits that made it
    // to the server -- a keystroke/photo change that lands while this
    // request is in flight stays queued for the next autosave instead of
    // being silently discarded.
    const answerSnapshot = answerEdits;
    const photoSnapshot = photoEdits;
    setBusy(true);
    setSaveError(null);
    try {
      await saveInspectionDraft(inspection!.id, { sections: buildSectionsPayload(), baseSaveNumber: inspection!.saveNumber });
      setAnswerEdits(prev => {
        const next = { ...prev };
        for (const [k, v] of Object.entries(answerSnapshot)) if (next[k] === v) delete next[k];
        return next;
      });
      setPhotoEdits(prev => {
        const next = { ...prev };
        for (const [k, v] of Object.entries(photoSnapshot)) if (next[k] === v) delete next[k];
        return next;
      });
      return true;
    } catch (e) {
      // Saved on the inspector's phone since this page loaded it: nothing here overwrote it.
      setSaveError((e as { code?: string }).code === "STALE_COPY"
        ? "This inspection was saved on the phone since you opened it, so these changes were not saved. Reload the page to see the latest copy."
        : e instanceof Error ? e.message : "Failed to save");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveDraftClick() {
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    const ok = await saveDraft();
    if (ok) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    }
  }

  // Flush any pending edit immediately before leaving the page, rather than
  // relying on the debounce timer (which may not have fired yet).
  async function handleBack() {
    if (isDraft && hasPendingEdits) {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
      await saveDraft();
    }
    navigate("/inspector/dashboard");
  }

  async function handleSaveNote() {
    // `patchInspection` (PATCH /web/inspections/:id) is the reviewer/admin
    // endpoint and 403s for an inspector. The inspector's own draft-editing
    // endpoint (PATCH /inspections/:id, same one Save Draft uses) also
    // accepts `notes`, and is the one an inspector is actually allowed to
    // call on their own draft.
    if (!note.trim() || !inspection || !isDraft) return;
    setNoteBusy(true);
    setSaveError(null);
    try {
      const combined = inspection.notes ? `${inspection.notes}\n${note.trim()}` : note.trim();
      await saveInspectionDraft(inspection.id, { notes: combined, baseSaveNumber: inspection.saveNumber });
      setNote("");
      setNoteSaved(true);
      setTimeout(() => setNoteSaved(false), 2000);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Failed to save note");
    } finally {
      setNoteBusy(false);
    }
  }

  async function handleSubmit() {
    if (!isDraft) return;
    if (original === undefined) {
      setSaveError("The original report is still loading. Try again in a moment.");
      return;
    }

    // Same block mobile applies before letting the inspector leave a section
    // incomplete -- here, before Submit instead. Missing template (legacy/
    // custom sections) never blocks; only sections with an actual template
    // to validate against.
    const incomplete = listed.filter((x) => x.stored || isBeingAdded(x)).map((x) => x.section).filter((s) => !isSectionComplete(s));
    if (incomplete.length > 0) {
      setShowMissing(true);
      setSelectedSectionKey(sectionKeyOf(incomplete[0]));
      setSaveError(
        `${incomplete.length} section${incomplete.length > 1 ? "s" : ""} still ${incomplete.length > 1 ? "have" : "has"} required fields missing: ${incomplete.map((s) => s.name).join(", ")}. Fill these in before submitting.`,
      );
      return;
    }

    // Whole sections with nothing in them: named, and sent without them only when the inspector says so.
    if (missing.length > 0 || originalError) {
      setAskMissing(missing.map((m) => m.name));
      return;
    }
    if (!window.confirm("Send this inspection for review? You will not be able to edit it afterwards.")) return;
    await sendForReview();
  }

  function goBackToMissing() {
    setAskMissing(null);
    if (missing[0]) setSelectedSectionKey(missing[0].key);
  }

  async function sendForReview() {
    setAskMissing(null);
    const ok = await saveDraft();
    if (!ok) return;
    setBusy(true);
    setSaveError(null);
    try {
      await finalizeInspection(inspection!.id);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Failed to submit");
    } finally {
      setBusy(false);
    }
  }

  // Stays on the page with a section open (below it), so a note never needs the section closed first. Not for completed inspections.
  const noteCard = !isCompleted && (
    <div style={{ background: "white", borderRadius: "12px", border: "1px solid #e5e7eb", boxShadow: "0 1px 4px rgba(0,0,0,0.04)", padding: "20px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}>
        <MessageSquare size={16} color="#2563eb" />
        <h4 style={{ fontSize: "13px", fontWeight: 700, color: "#1a2a4a", margin: 0 }}>Add Inspector Note</h4>
      </div>
      <textarea
        value={note}
        onChange={e => setNote(e.target.value)}
        placeholder="Add additional notes or observations..."
        rows={4}
        style={{ width: "100%", padding: "10px 12px", borderRadius: "8px", border: "1.5px solid #e5e7eb", fontSize: "13px", color: "#1a2a4a", resize: "vertical", outline: "none", fontFamily: "inherit", boxSizing: "border-box" }}
      />
      <button
        onClick={handleSaveNote}
        disabled={noteBusy || !note.trim() || !isDraft}
        style={{ marginTop: "10px", width: "100%", padding: "9px", borderRadius: "8px", background: "#2563eb", color: "white", border: "none", fontSize: "13px", fontWeight: 600, cursor: noteBusy || !note.trim() || !isDraft ? "default" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px", opacity: !note.trim() || !isDraft ? 0.6 : 1 }}
      >
        {noteSaved ? <><CheckCircle size={14} /> Saved!</> : <><Plus size={14} /> {noteBusy ? "Saving…" : "Save Note"}</>}
      </button>
    </div>
  );

  /** The pill on a section's row and on its panel. */
  const sectionPill = (section: FormSection) => {
    // Once the inspection itself has been submitted, every section reads as Complete regardless of its own stored status -- "Pending"
    // only means anything while the inspector is still actively drafting.
    const [label, background, color] = isMissing(section) ? ["Not started", "#fef3c7", "#b45309"]
      : !isDraft || readsComplete(section) ? ["Complete", "#dcfce7", "#15803d"] : ["Pending", "#f1f5f9", "#64748b"];
    return <span style={{ fontSize: "10px", fontWeight: 700, padding: "3px 8px", borderRadius: "10px", background, color, whiteSpace: "nowrap" }}>{label}</span>;
  };

  return (
    <div style={{ fontFamily: "Inter, -apple-system, sans-serif", height: "calc(100vh - 56px)", display: "flex", flexDirection: "column", background: "#f5f6fa" }}>
      {askMissing && <MissingSectionsDialog names={askMissing} notChecked={!!originalError} onSendAnyway={sendForReview} onClose={goBackToMissing} />}
      {/* Header */}
      <div style={{ background: "white", borderBottom: "1px solid #e5e7eb", padding: "14px 24px", display: "flex", alignItems: "center", gap: "16px", flexShrink: 0 }}>
        <button
          onClick={handleBack}
          style={{ display: "flex", alignItems: "center", gap: "6px", padding: "6px 12px", borderRadius: "8px", border: "1px solid #e5e7eb", background: "white", cursor: "pointer", fontSize: "13px", color: "#374151", fontWeight: 500 }}
        >
          <ArrowLeft size={14} /> Back
        </button>
        <div style={{ flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <h2 style={{ fontSize: "16px", fontWeight: 700, color: "#1a2a4a", margin: 0 }}>
              {oneLineAddress(inspection)}
            </h2>
            <StatusBadge label={sc.label} color={sc.color} bg={sc.bg} />
            <AuditHistoryButton inspectionId={inspection.id} jobNo={inspection.jobNo} />
          </div>
          <p style={{ fontSize: "12px", color: "#94a3b8", margin: "2px 0 0" }}>
            Job No. {inspection.jobNo} · {inspection.type} · {hasNoDateYet(inspection) ? "No date yet" : inspection.date}
            {isDraft && (
              <span style={{ marginLeft: "10px", color: busy ? "#2563eb" : hasPendingEdits ? "#b45309" : "#16a34a", fontWeight: 600 }}>
                {busy ? "· Saving…" : hasPendingEdits ? "· Unsaved changes" : "· All changes saved"}
              </span>
            )}
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px" }}>
          <button
            onClick={handleSaveDraftClick}
            disabled={!isDraft || busy}
            style={{ display: "flex", alignItems: "center", gap: "6px", padding: "8px 16px", borderRadius: "8px", border: "1px solid #e5e7eb", background: "white", cursor: !isDraft || busy ? "default" : "pointer", fontSize: "13px", fontWeight: 600, color: "#374151", opacity: !isDraft ? 0.5 : 1 }}
          >
            {saved ? <><CheckCircle size={14} color="#16a34a" /> Saved!</> : <><Save size={14} /> {busy ? "Saving…" : "Save Draft"}</>}
          </button>
          <button
            onClick={handleSubmit}
            disabled={!isDraft || busy}
            style={{ display: "flex", alignItems: "center", gap: "6px", padding: "8px 16px", borderRadius: "8px", border: "none", background: "linear-gradient(135deg, #0f1d35, #1a2a4a)", cursor: !isDraft || busy ? "default" : "pointer", fontSize: "13px", fontWeight: 600, color: "white", opacity: !isDraft ? 0.5 : 1 }}
          >
            <Send size={14} /> Submit
          </button>
        </div>
      </div>

      {passedOn && inspection.status === "draft" && (
        <div data-passed-on-banner="" role="status" style={{ background: "#eff6ff", borderBottom: "1px solid #bfdbfe", color: "#1e3a8a", padding: "10px 24px", fontSize: "13px", flexShrink: 0 }}>
          <strong>This inspection was passed to {getUser(inspection.withInspectorId!)?.name ?? "another inspector"}.</strong> You can read it but not change it
          until they send it for review again. You stay its inspector on the report.
        </div>
      )}
      {sentToMe && isDraft && (
        <div data-sent-to-me-banner="" role="status" style={{ background: "#eff6ff", borderBottom: "1px solid #bfdbfe", color: "#1e3a8a", padding: "10px 24px", fontSize: "13px", flexShrink: 0 }}>
          <strong>Sent to you</strong> to change. {getUser(inspection.inspectorId)?.name ?? "The inspector who did it"} stays its inspector on the report.
        </div>
      )}
      {/* Sent back by the reviewer: what to fix. Submitting sends it straight back to the same reviewer. */}
      {inspection.returned && isDraft && (
        <div data-returned-banner="" role="status" style={{ background: "#fff7ed", borderBottom: "1px solid #fed7aa", color: "#7c2d12", padding: "10px 24px", fontSize: "13px", flexShrink: 0 }}>
          <strong>Returned for changes</strong> by your reviewer
          {` on ${new Date(inspection.returned.at).toLocaleString("en-AU", { timeZone: "Australia/Melbourne", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}.`}
          {" "}Make the changes, then press Submit: it goes straight back to the same reviewer.
          {inspection.returned.reason && <div style={{ marginTop: "6px" }}><b>Reason:</b> {inspection.returned.reason}</div>}
          {(inspection.returned.revisions ?? []).length > 0 && (
            <ul style={{ margin: "6px 0 0", paddingLeft: "18px" }}>
              {(inspection.returned.revisions ?? []).map((r) => <li key={r.key || r.name}><b>{r.name}</b>{r.comment ? `: ${r.comment}` : ""}</li>)}
            </ul>
          )}
        </div>
      )}

      {saveError && (
        <div style={{ background: "#fef2f2", borderBottom: "1px solid #fecaca", color: "#dc2626", padding: "10px 24px", fontSize: "13px", fontWeight: 600, flexShrink: 0 }}>
          {saveError}
        </div>
      )}

      {/* Body */}
      <div style={{ flex: 1, overflow: "auto", padding: "28px 32px" }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 360px", gap: "24px", maxWidth: "1200px" }}>

          {/* Left: Section list — clickable to show detail on right */}
          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
              <h3 style={{ fontSize: "15px", fontWeight: 700, color: "#1a2a4a", margin: 0 }}>Inspection Sections</h3>
              {selectedSection && (
                <button onClick={() => setSelectedSectionKey(null)} style={{ fontSize: "12px", color: "#64748b", background: "none", border: "none", cursor: "pointer" }}>
                  ✕ Close
                </button>
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {listed.length === 0 ? (
                <div style={{ background: "white", borderRadius: "12px", border: "1px solid #e5e7eb", boxShadow: "0 1px 4px rgba(0,0,0,0.04)", padding: "40px", textAlign: "center" }}>
                  <p style={{ fontSize: "14px", color: "#94a3b8", margin: 0 }}>No sections recorded yet.</p>
                  <p style={{ fontSize: "12px", color: "#94a3b8", margin: "6px 0 0" }}>Use the mobile app to fill in inspection sections.</p>
                </div>
              ) : (
                listed.map(({ section, stored }, idx) => {
                  const sKey = sectionKeyOf(section);
                  const isActive = selectedSectionKey === sKey;
                  // Red outline once the inspector has tried to Submit and
                  // this section is one of the ones still blocking it --
                  // the same "highlight what's incomplete" treatment mobile
                  // gives at its own Continue point.
                  const flagged = isDraft && showMissing && stored && !isSectionComplete(section);
                  return (
                    <button
                      key={sKey}
                      // Clicking the open section leaves it open ("Close" closes it), so a second or double click never hides what was just opened.
                      onClick={() => setSelectedSectionKey(sKey)}
                      style={{
                        width: "100%", background: "white", borderRadius: "12px",
                        border: `1.5px solid ${flagged ? "#dc2626" : isActive ? "#2563eb" : "#e5e7eb"}`,
                        boxShadow: "0 1px 4px rgba(0,0,0,0.04)",
                        padding: "14px 18px", display: "flex", alignItems: "center", gap: "14px",
                        cursor: "pointer", textAlign: "left",
                        transition: "border-color 0.15s",
                      }}
                      onMouseEnter={e => { if (!isActive) (e.currentTarget as HTMLButtonElement).style.background = "#f8fafc"; }}
                      onMouseLeave={e => { if (!isActive) (e.currentTarget as HTMLButtonElement).style.background = "white"; }}
                    >
                      <div style={{ width: "32px", height: "32px", borderRadius: "8px", background: isActive ? "#eff6ff" : "#f1f5f9", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "16px", flexShrink: 0 }}>
                        {section.icon}
                      </div>
                      <div style={{ flex: 1 }}>
                        <p style={{ fontSize: "13px", fontWeight: 600, color: isActive ? "#2563eb" : "#1a2a4a", margin: 0 }}>
                          {idx + 1}. {nameOf(section)}
                        </p>
                        <p style={{ fontSize: "11px", color: "#94a3b8", margin: "2px 0 0" }}>
                          {[
                            isMissing(section) ? "Nothing filled in yet"
                              : isPostDilapKey(sKey) ? recordedInWords(section.answers as PostDilapAnswers | undefined)
                              : section.damages.length > 0 ? `${section.damages.length} damage record${section.damages.length > 1 ? "s" : ""}` : "No damage recorded",
                            section.photos.length > 0 && `${section.photos.length} photo${section.photos.length > 1 ? "s" : ""}`,
                          ].filter(Boolean).join(" · ")}
                        </p>
                        {(() => {
                          const items = pendingItems(section);
                          if (items.length === 0) return null;
                          const shown = items.slice(0, 3).join(", ");
                          return (
                            <p style={{ fontSize: "11px", color: "#dc2626", margin: "3px 0 0" }}>
                              Pending: {shown}
                              {items.length > 3 ? ` +${items.length - 3} more` : ""}
                            </p>
                          );
                        })()}
                      </div>
                      {sectionPill(section)}
                      <span style={{ fontSize: "16px", color: isActive ? "#2563eb" : "#d1d5db", transform: isActive ? "rotate(90deg)" : "none", transition: "transform 0.15s" }}>›</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right panel: section detail OR add note/photo (for draft only) */}
          <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            {selectedSection ? (
              /* Section detail view — every field the inspector filled in on
                 mobile, in the same order/grouping, driven by the section's
                 actual template (not a hand-picked summary). */
              (() => {
                const selectedKey = sectionKeyOf(selectedSection);
                const template = templates[selectedKey];
                return (
                  <>
                    <div style={{ background: "white", borderRadius: "12px", border: "1px solid #e5e7eb", overflow: "hidden", boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
                      <div style={{ padding: "14px 18px", borderBottom: "1px solid #f1f5f9", display: "flex", alignItems: "center", gap: "10px", background: "#f8fafc" }}>
                        <span style={{ fontSize: "20px" }}>{selectedSection.icon}</span>
                        <div style={{ flex: 1 }}>
                          <h4 style={{ fontSize: "13px", fontWeight: 700, color: "#1a2a4a", margin: 0 }}>{nameOf(selectedSection)}</h4>
                          <p style={{ fontSize: "11px", color: "#94a3b8", margin: "2px 0 0" }}>{isMissing(selectedSection) ? "Nothing filled in yet" : "Inspector's recorded data"}</p>
                        </div>
                        {sectionPill(selectedSection)}
                      </div>
                      {template ? (
                        <div style={{ padding: "16px 18px" }}>
                          {(() => {
                            const items = pendingItems(selectedSection);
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
                          <PhotoUploadContext.Provider value={{ inspectionId: inspection.id, sectionKey: selectedKey }}>
                            <AreaContext.Provider value={{ section: selectedSection.name, sections: inspection.sections.map((s) => s.name) }}>
                            <PreviousStageSection
                              followOffice
                              inspectionId={inspection.id}
                              sectionKey={selectedKey}
                              answers={answerEdits[selectedKey] ?? (selectedSection.answers as AnswerTree | null | undefined) ?? {}}
                              onChange={(key, value) => setAnswer(selectedKey, key, value)}
                              readOnly={!isDraft}
                              showMissing={isDraft && (showMissing || isSectionPending(selectedSection))}
                              fallback={
                              <SectionFieldEditor
                                fields={formOf(selectedSection, template, answerEdits[selectedKey] ?? (selectedSection.answers as AnswerTree | null | undefined) ?? {})}
                                scope={answerEdits[selectedKey] ?? (selectedSection.answers as AnswerTree | null | undefined) ?? {}}
                                onChange={(key, value) => setAnswer(selectedKey, key, value)}
                                readOnly={!isDraft}
                                showMissing={isDraft && (showMissing || isSectionPending(selectedSection))}
                              />
                              }
                            />
                            </AreaContext.Provider>
                          </PhotoUploadContext.Provider>
                        </div>
                      ) : isMissing(selectedSection) ? (
                        <p style={{ fontSize: "12px", color: "#64748b", margin: 0, padding: "16px 18px" }}>
                          {template === undefined && !isPostDilapKey(selectedKey) ? "Loading the form…" : "This section can only be filled in on the phone app."}
                        </p>
                      ) : (
                        // No template for this section key (legacy/custom data) —
                        // fall back to the flat report fields, still better than nothing.
                        Object.entries(selectedSection.fields).map(([key, val], i, arr) => (
                          <div key={key} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", padding: "10px 18px", borderBottom: i < arr.length - 1 ? "1px solid #f1f5f9" : "none" }}>
                            <span style={{ fontSize: "11px", fontWeight: 600, color: "#94a3b8", minWidth: "120px" }}>
                              {key.replace(/([A-Z])/g, " $1").replace(/^./, s => s.toUpperCase())}
                            </span>
                            <span style={{ fontSize: "12px", color: "#1a2a4a", textAlign: "right" }}>
                              {Array.isArray(val) ? val.join(", ") : typeof val === "boolean" ? (val ? "Yes" : "No") : String(val)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                    {/* Damage records — shown as its own card only when there's no
                        template (a template-backed section already shows every
                        damage-list instance, in full, inside the card above). */}
                    {!template && selectedSection.damages.length > 0 && (
                      <div style={{ background: "white", borderRadius: "12px", border: "1px solid #e5e7eb", overflow: "hidden", boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
                        <div style={{ padding: "12px 18px", borderBottom: "1px solid #f1f5f9", background: "#fff5f5" }}>
                          <p style={{ fontSize: "11px", fontWeight: 700, color: "#dc2626", textTransform: "uppercase", letterSpacing: "0.04em", margin: 0 }}>
                            Damage Records ({selectedSection.damages.length})
                          </p>
                        </div>
                        {selectedSection.damages.map((d, i) => (
                          <div key={d.id} style={{ padding: "12px 18px", borderBottom: i < selectedSection.damages.length - 1 ? "1px solid #f1f5f9" : "none" }}>
                            <p style={{ fontSize: "12px", fontWeight: 700, color: "#1a2a4a", margin: "0 0 4px" }}>{d.type} — {d.direction}</p>
                            <p style={{ fontSize: "11px", color: "#64748b", margin: "0 0 4px" }}>{d.location}</p>
                            <p style={{ fontSize: "11px", color: "#94a3b8", margin: 0 }}>{d.widthMm}mm × {d.lengthMm}mm</p>
                          </div>
                        ))}
                      </div>
                    )}
                    {/* A section only the phone can fill in is not begun here with a photo alone: it would no longer read as not started. */}
                    {(template || !isMissing(selectedSection)) && <AdditionalPhotosCard
                      photos={photoEdits[selectedKey] ?? selectedSection.photos}
                      savedPhotos={selectedSection.photos}
                      sectionId={selectedSection.id}
                      inspectionId={inspection.id}
                      sectionKey={selectedKey}
                      readOnly={!isDraft}
                      onChange={(photos) => setSectionPhotos(selectedKey, photos)}
                    />}
                  </>
                );
              })()
            ) : (
              /* Default right panel */
              <>
                {noteCard}
                {/* Add photo — only for non-completed inspections */}
                {!isCompleted && (
                  <>
                    <div style={{ background: "white", borderRadius: "12px", border: "1px solid #e5e7eb", boxShadow: "0 1px 4px rgba(0,0,0,0.04)", padding: "20px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}>
                        <Camera size={16} color="#2563eb" />
                        <h4 style={{ fontSize: "13px", fontWeight: 700, color: "#1a2a4a", margin: 0 }}>Add Photos</h4>
                      </div>
                      <div
                        onMouseEnter={() => setPhotoHover(true)}
                        onMouseLeave={() => setPhotoHover(false)}
                        style={{ background: "white", border: `2px dashed ${photoHover ? "#2563eb" : "#e5e7eb"}`, borderRadius: "10px", padding: "28px 20px", textAlign: "center", cursor: "pointer", transition: "border-color 0.15s" }}
                      >
                        <Camera size={26} color="#94a3b8" style={{ margin: "0 auto 8px" }} />
                        <p style={{ fontSize: "13px", color: "#64748b", margin: 0, fontWeight: 500 }}>Upload photos</p>
                        <p style={{ fontSize: "11px", color: "#94a3b8", margin: "4px 0 0" }}>PNG, JPG up to 10MB each</p>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}

            {selectedSection && noteCard}

            {/* Job details — always shown */}
            <div style={{ background: "white", borderRadius: "12px", border: "1px solid #e5e7eb", boxShadow: "0 1px 4px rgba(0,0,0,0.04)", padding: "20px" }}>
              <h4 style={{ fontSize: "13px", fontWeight: 700, color: "#1a2a4a", margin: "0 0 12px" }}>Job Details</h4>
              {[
                ["Client", inspection.client],
                ["Address", oneLineAddress(inspection)],
                ["Date", hasNoDateYet(inspection) ? "Not set" : inspection.date],
                ["Type", inspection.type],
                ["Progress", `${inspection.overallProgress}%`],
                ["Status", sc.label],
              ].map(([label, value]) => (
                <div key={label} style={{ display: "flex", justifyContent: "space-between", padding: "7px 0", borderBottom: "1px solid #f1f5f9" }}>
                  <span style={{ fontSize: "12px", color: "#94a3b8" }}>{label}</span>
                  <span style={{ fontSize: "12px", fontWeight: 600, color: "#1a2a4a" }}>{value}</span>
                </div>
              ))}
            </div>

            {!selectedSection && listed.length > 0 && (
              <p style={{ fontSize: "12px", color: "#94a3b8", textAlign: "center", margin: 0 }}>
                ← Click any section to view its details
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Photos an inspector attaches to a section without tying them to any
 * specific template field -- e.g. extra shots from an external camera that
 * don't map cleanly onto a single "Photos" field. Rendered below the
 * template-driven fields for every section, not just ones that already
 * have some, so there's always a place to add the first one.
 *
 * The "download all" link points at the *saved* copy (the zip endpoint
 * reads straight from the database), so a hint appears when there are
 * unsaved local additions it wouldn't yet include.
 */
function AdditionalPhotosCard({
  photos,
  savedPhotos,
  sectionId,
  inspectionId,
  sectionKey,
  readOnly,
  onChange,
}: {
  photos: string[];
  savedPhotos: string[];
  sectionId: string;
  inspectionId: string;
  sectionKey: string;
  readOnly: boolean;
  onChange: (photos: string[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (readOnly && photos.length === 0) return null;

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const uploaded = await Promise.all(
        Array.from(files).map((f) => api.uploadInspectionPhoto(f, inspectionId, sectionKey)),
      );
      onChange([...photos, ...uploaded.map((u) => u.url)]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  const hasUnsaved = photos.length !== savedPhotos.length;

  return (
    <div style={{ background: "white", borderRadius: "12px", border: "1px solid #e5e7eb", padding: "16px 18px", boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
        <p style={{ fontSize: "11px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.04em", margin: 0 }}>
          Additional Photos {photos.length > 0 ? `(${photos.length})` : ""}
        </p>
        {savedPhotos.length > 0 && (
          <button
            type="button"
            onClick={() => { api.downloadSectionPhotos(sectionId).catch((e) => window.alert(e instanceof Error ? e.message : "Could not download the photos.")); }}
            style={{ fontSize: "11px", fontWeight: 600, color: "#2563eb", background: "none", border: "none", padding: 0, cursor: "pointer" }}
          >
            Download all
          </button>
        )}
      </div>
      {photos.length === 0 ? (
        <p style={{ fontSize: "12px", color: "#c1c9d4", margin: "0 0 10px" }}>No additional photos</p>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "6px", marginBottom: "10px" }}>
          {photos.map((url, i) => (
            <div key={i} style={{ position: "relative" }}>
              <img src={resolveMediaUrl(url)} alt="" style={{ width: "100%", aspectRatio: "4/3", objectFit: "cover", borderRadius: "8px", border: "1px solid #e5e7eb", display: "block" }} />
              {!readOnly && (
                <button
                  onClick={() => onChange(photos.filter((_, idx) => idx !== i))}
                  title="Remove photo"
                  style={{
                    position: "absolute", top: "3px", right: "3px", width: "18px", height: "18px", borderRadius: "50%",
                    background: "rgba(15,23,42,0.7)", color: "white", border: "none", cursor: "pointer",
                    fontSize: "11px", lineHeight: 1, display: "flex", alignItems: "center", justifyContent: "center",
                  }}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {!readOnly && (
        <>
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: "none" }}
            onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }}
          />
          <button
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            style={{
              fontSize: "11px", fontWeight: 600, color: "#2563eb", background: "#eff6ff", border: "1px dashed #93c5fd",
              borderRadius: "7px", padding: "7px 12px", cursor: uploading ? "wait" : "pointer",
            }}
          >
            {uploading ? "Uploading…" : "+ Add photos from device"}
          </button>
          {hasUnsaved && <p style={{ fontSize: "11px", color: "#b45309", margin: "6px 0 0" }}>Save draft to include new photos in the download link.</p>}
          {error && <p style={{ fontSize: "11px", color: "#dc2626", margin: "6px 0 0" }}>{error}</p>}
        </>
      )}
    </div>
  );
}
