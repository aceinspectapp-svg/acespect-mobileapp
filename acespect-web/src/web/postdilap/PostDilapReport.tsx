import { useContext, useEffect, useMemo, useState } from "react";
import type { FormSection, Inspection } from "../mockData";
import type { ReportHeader } from "../report";
import { withExcludedPhotosRemoved } from "../report";
import { resolveMediaUrl } from "../api";
import { getInspectionOriginal, type InspectionOriginal } from "../postDilapApi";
import type { BaselineSection, NewObservation, ParagraphAnswer, ParagraphStatus, PostDilapAnswers, PreExisting } from "../postDilapTypes";
import { ReportCover } from "../components/ReportCover";
import { ReportSection } from "../components/ReportSection";
import { ReportAgreement } from "../components/ReportAgreement";
import { Heading, Para, PhotoGrid, PhotoNumberContext, PhotoNumberProvider, ReportWordingStyleContext, reportTokens, SectionBand } from "../components/reportKit";
import { postDilapAgreementBlocks } from "../reportAgreement";
import { defaultPurposeFor, PHOTOGRAPHS_NOTE } from "../report";
import { reportProfileOf } from "../wording/profile";
import {
  PRE_EXISTING_LABEL,
  STATUS_LABEL,
  baselineIdOf,
  generatedIntro,
  generatedNow,
  generatedObservation,
  isPostDilapKey,
  originalReportPhrase,
  scopeParagraphs,
  sectionModel,
  sectionReportText,
  reportTitleFor,
  templateVariant,
  unanswered,
  withoutPhotoNumbers,
  type SectionModel,
} from "./wording";

/**
 * Post-dilapidation: the review page's panel for one section, and the report body. Both build the same sentences (wording.ts).
 */

const DESCRIPTION_ID = "description";
const slug = (s: Pick<FormSection, "id" | "key">) => s.key ?? s.id;

/** The original report for a post-dilapidation inspection: undefined while loading, null when the inspection is not one. */
export function useInspectionOriginal(inspection: Pick<Inspection, "id" | "baselineReportId"> | null | undefined) {
  const [original, setOriginal] = useState<InspectionOriginal | null | undefined>(inspection && !inspection.baselineReportId ? null : undefined);
  const [error, setError] = useState<string | null>(null);
  const id = inspection?.id;
  const linked = !!inspection?.baselineReportId;
  useEffect(() => {
    if (!id) return;
    if (!linked) {
      setOriginal(null);
      return;
    }
    let live = true;
    getInspectionOriginal(id).then(
      (o) => live && setOriginal(o),
      (e) => {
        if (!live) return;
        setError(e instanceof Error ? e.message : String(e));
        setOriginal(null);
      },
    );
    return () => {
      live = false;
    };
  }, [id, linked]);
  return { original, error };
}

/** The original section a `pd_` key answers (the Description is shaped as a one-paragraph section). */
export function originalSectionFor(original: InspectionOriginal, key: string): BaselineSection | undefined {
  const id = baselineIdOf(key);
  if (id === DESCRIPTION_ID) {
    const text = original.meta.descriptionOverview?.trim();
    const prior = original.meta.descriptionPriorUpdate?.trim();
    return { id, group: "DESCRIPTION", title: "Description and Overview", notInspected: false, photos: [], pages: [], paragraphs: text || prior ? [{ id, text: text ?? "", ...(prior ? { priorUpdate: prior } : {}), kind: "overview", photoRefs: [], photos: [] }] : [] };
  }
  return original.sections.find((s) => s.id === id);
}

const answersOf = (s: FormSection) => (s.answers ?? undefined) as PostDilapAnswers | undefined;
const excludedOf = (s: FormSection) => new Set((s.excludedPhotoUrls ?? []).map((u) => u.split("?")[0]!));

export function modelFor(original: InspectionOriginal, s: FormSection): SectionModel | null {
  const section = originalSectionFor(original, slug(s));
  if (!section) return null;
  return sectionModel(section, answersOf(s), { excluded: excludedOf(s) });
}

// ───────────────────────────── Printing one section ─────────────────────────────

const refLabel = (start: number | undefined, count: number) =>
  start === undefined || count === 0 ? "" : count === 1 ? `Please refer to Photograph ${start}.` : `Please refer to Photographs ${start} to ${start + count - 1}.`;

function ComparisonPhotos({ photos, compact, caption }: { photos: string[]; compact: boolean; caption: string }) {
  if (photos.length === 0) return null;
  return (
    <div style={{ margin: "0 0 8px" }}>
      <PhotoGrid photos={photos} compact={compact} caption={<Para style={{ margin: "0 0 4px", fontSize: "0.92em", color: reportTokens.inkMuted }}>{caption}</Para>} />
    </div>
  );
}

/**
 * One original section as the office template lays it out: the heading, "Please refer to Photographs X to Y." for all its new photos,
 * then each original paragraph (its photo numbers removed) followed by the update in bold and its new photos. Also the review page's
 * preview (without a PhotoNumberProvider there are no numbers).
 */
export function PostDilapSectionPrint({ model, compact = false, showTitle = true }: { model: SectionModel; compact?: boolean; showTitle?: boolean }) {
  const { section } = model;
  const ctx = useContext(PhotoNumberContext);
  // One block of numbers for the whole section, handed out in print order.
  const first = ctx && model.allPhotos.length ? ctx.next(`pd:${section.id}\u0001${model.allPhotos.join("\u0001")}`, model.allPhotos.length) : undefined;
  let at = first;
  const take = (n: number) => {
    const start = at;
    if (at !== undefined) at += n;
    return start;
  };
  const grid = (photos: string[], start: number | undefined) =>
    photos.length > 0 && <div style={{ margin: "0 0 10px" }}><PhotoGrid photos={photos} compact={compact} startNumber={start} /></div>;

  const sectionStart = take(model.sectionPhotos.length);
  return (
    <div data-postdilap-section={section.id}>
      {showTitle && <Heading compact={compact}>{section.title}</Heading>}
      {model.allPhotos.length > 0 && <Para style={{ margin: "0 0 6px" }}>{refLabel(first, model.allPhotos.length) || "Please refer to Photographs."}</Para>}
      {model.intro && <Para><strong>{model.intro}</strong></Para>}
      {grid(model.sectionPhotos, sectionStart)}
      {model.paragraphs.map((b) => {
        const start = take(b.newPhotos.length);
        return (
          <div key={b.paragraph.id} style={{ margin: "0 0 10px" }}>
            <Para style={{ margin: "0 0 6px" }}>
              {b.original} {b.prior && <em>{b.prior}</em>} <strong>{b.now}{b.newPhotos.length ? ` ${refLabel(start, b.newPhotos.length) || "Please refer to Photographs."}` : ""}</strong>
            </Para>
            <ComparisonPhotos photos={b.originalPhotos.map((p) => p.url)} compact={compact} caption={`Photograph${b.originalPhotos.length > 1 ? "s" : ""} from the previous report, for comparison:`} />
            {grid(b.newPhotos, start)}
          </div>
        );
      })}
      {model.observations.map((o) => {
        const start = take(o.photos.length);
        return (
          <div key={o.observation.id} style={{ margin: "0 0 10px" }}>
            <Para style={{ margin: "0 0 6px" }}>
              <strong>{o.text}{o.photos.length ? ` ${refLabel(start, o.photos.length) || "Please refer to Photographs."}` : ""}</strong>
            </Para>
            {grid(o.photos, start)}
            <ComparisonPhotos photos={o.originalPhotos.map((p) => p.url)} compact={compact} caption="The same area in the previous report, for comparison:" />
          </div>
        );
      })}
    </div>
  );
}

// ───────────────────────────── The report body ─────────────────────────────

/**
 * The cover, as the templates print it: "Post Dilapidation Report" (or "… - Public Assets") alone in the title box, and the template's
 * purpose -- the standard one ("… insofar as a licensed builder / building consultant / building practitioner …", chosen from the
 * inspector's registration as on every other report) or the Public Assets one. A purpose typed into Job Information still wins.
 */
export function postDilapHeader(r: ReportHeader, original: InspectionOriginal, inspection: Pick<Inspection, "type" | "propertyType" | "sections">): ReportHeader {
  const v = templateVariant(original, reportProfileOf(inspection.type ?? "", inspection.propertyType ?? "").propertyType);
  const jobInfo = inspection.sections.find((s) => slug(s).startsWith("job-info"));
  const typedPurpose = typeof jobInfo?.fields?.purpose === "string" ? jobInfo.fields.purpose.trim() : "";
  const title = reportTitleFor(v);
  return {
    ...r,
    reportTitle: title,
    reportType: title,
    reportKicker: "",
    propertyOwner: r.propertyOwner ?? original.owner ?? undefined,
    purpose: typedPurpose || defaultPurposeFor({ type: "Dilapidation", propertyType: v.publicAssets ? "public_assets" : "residential_house" }, r.inspector, r.inspectorRegistration ?? ""),
  };
}

const PHOTOGRAPHS_TEXT = [
  "Selected photographs are included in the body of this report. For a full download please ",
  " to access. We recommend that you download the digital photographs immediately and save in a secure folder on your device, as the link will remain active for only a few months from the date of this report.",
];

/** An area the inspector added that the original did not have (custom section): inside or outside? */
const isInternal = (s: FormSection) => /internal|room|kitchen|bath|bed|laundry|living|toilet|ensuite|hall|office|gym|stair|lounge|dining|study/i.test(`${s.key ?? ""} ${s.name ?? ""}`);

/** Description photos: the street view the template puts under the Description, numbered first. */
function DescriptionPhotos({ photos }: { photos: string[] }) {
  const ctx = useContext(PhotoNumberContext);
  const start = ctx && photos.length ? ctx.next(`pd:description\u0001${photos.join("\u0001")}`, photos.length) : undefined;
  if (photos.length === 0) return null;
  return (
    <div style={{ margin: "4px 0 12px" }}>
      <PhotoGrid photos={photos} compact={false} startNumber={start} />
    </div>
  );
}

export function PostDilapReportBody({ inspection, original, header }: { inspection: Inspection; original: InspectionOriginal; header: ReportHeader }) {
  const approved = inspection.sections.filter((s) => s.reviewStatus === "approved");
  const bySlug = new Map(approved.map((s) => [slug(s), s]));
  const description = bySlug.get(`pd_${DESCRIPTION_ID}`);
  const descriptionModel = description ? modelFor(original, description) : null;
  // The original's own sections, in its own order and groups.
  const ordered = original.sections.map((os) => ({ os, s: bySlug.get(`pd_${os.id}`) })).filter((x): x is { os: BaselineSection; s: FormSection } => !!x.s);
  // Extra structures / rooms the inspector added (custom sections): "New observations are included at the relevant sections" -- each
  // prints at the end of its own group (EXTERNAL / INTERNAL), with the usual section layout.
  const extras = approved.filter((s) => slug(s).startsWith("custom_") && s.reportText.trim());
  const notes = approved.find((s) => slug(s).startsWith("notes") && s.reportText.trim());
  const profile = reportProfileOf(inspection.type ?? "", inspection.propertyType ?? "");
  const v = templateVariant(original, profile.propertyType);
  // Every photo of this inspection: the usual sections' own, plus those inside the post-dilapidation answers.
  const photoCount = inspection.sections.reduce((n, s) => n + (s.photos?.length ?? 0), 0)
    + [descriptionModel, ...ordered.map(({ s }) => modelFor(original, s))].reduce((n, m) => n + (m?.allPhotos.length ?? 0), 0);
  const photoLink = inspection.photoArchiveUrl ?? null;

  // The body in print order: the original's groups, each followed by the added areas that belong in it.
  type Row = { kind: "pd"; os: BaselineSection; s: FormSection } | { kind: "extra"; group: string; s: FormSection };
  const rows: Row[] = ordered.map((x) => ({ kind: "pd" as const, ...x }));
  for (const s of extras) {
    const group = isInternal(s) ? "INTERNAL" : "EXTERNAL";
    let at = -1;
    rows.forEach((r, i) => {
      if ((r.kind === "pd" ? r.os.group : r.group).toUpperCase() === group) at = i;
    });
    if (at < 0) at = group === "EXTERNAL" ? rows.findIndex((r) => r.kind === "pd" && r.os.group.toUpperCase() === "INTERNAL") - 1 : rows.length - 1;
    rows.splice(at + 1, 0, { kind: "extra", group, s });
  }

  let lastGroup = "";
  let lastLevel = "";
  return (
    <>
      <ReportCover header={postDilapHeader(header, original, inspection)} />
      <PhotoNumberProvider>
        <ReportWordingStyleContext.Provider value={{ nov2026: true }}>
          <div className="report-page-break" style={{ marginTop: "40px" }}>
            <Heading>DESCRIPTION AND OVERVIEW</Heading>
            {descriptionModel?.paragraphs.length ? (
              descriptionModel.paragraphs.map((b) => (
                <Para key={b.paragraph.id}>
                  {b.original} {b.prior && <em>{b.prior}</em>} <strong>{b.now}</strong>
                </Para>
              ))
            ) : (
              <Para>{withoutPhotoNumbers(original.meta.descriptionOverview ?? "")}</Para>
            )}
            <DescriptionPhotos photos={descriptionModel?.allPhotos ?? []} />
            <Heading>PHOTOGRAPHS</Heading>
            <Para>
              {PHOTOGRAPHS_TEXT[0]}
              {photoLink ? <a href={photoLink} style={{ color: reportTokens.accent }}>Click here</a> : "Click here"}
              {PHOTOGRAPHS_TEXT[1]}
            </Para>
            <Para>{PHOTOGRAPHS_NOTE}</Para>
            <Heading>SCOPE OF INSPECTION AND COMMENTS</Heading>
            {scopeParagraphs(original, photoCount, v).map((p, i) => <Para key={i}>{p}</Para>)}
          </div>

          {rows.length > 0 && (
            <div className="report-page-break" style={{ marginTop: "40px" }}>
              {rows.map((r) => {
                const group = r.kind === "pd" ? r.os.group : r.group;
                const level = r.kind === "pd" ? r.os.level ?? "" : lastLevel;
                const groupChanged = group.toUpperCase() !== lastGroup.toUpperCase();
                const levelChanged = groupChanged || level !== lastLevel;
                lastGroup = group;
                lastLevel = level;
                const band = groupChanged && <SectionBand tone="peach" compact={false}>{group.toUpperCase()}</SectionBand>;
                if (r.kind === "extra") {
                  return (
                    <div key={r.s.id} id={`section-${r.s.id}`} style={{ marginTop: "16px" }}>
                      {band}
                      <ReportSection section={withExcludedPhotosRemoved(r.s)} untaggedDefects showHeading archiveUrl={null} />
                    </div>
                  );
                }
                const model = modelFor(original, r.s);
                if (!model) return null;
                return (
                  <div key={r.s.id} id={`section-${r.s.id}`} style={{ marginTop: "16px" }}>
                    {band}
                    {levelChanged && level && <Heading>{level.toUpperCase()}</Heading>}
                    <PostDilapSectionPrint model={model} />
                  </div>
                );
              })}
            </div>
          )}

          {notes && (
            <div style={{ marginTop: "24px", breakInside: "avoid" }}>
              <p style={{ fontWeight: 700, margin: "0 0 10px", color: reportTokens.ink }}>NOTES</p>
              <ol style={{ margin: "0 0 10px", paddingLeft: "20px" }}>
                {notes.reportText.split(/\n+/).map((t) => t.trim()).filter(Boolean).map((t, i) => (
                  <li key={i} style={{ margin: "0 0 6px", lineHeight: 1.45 }}>{t}</li>
                ))}
              </ol>
            </div>
          )}

          {rows.length === 0 && !descriptionModel && (
            <p className="screen-only" style={{ marginTop: "32px", fontStyle: "italic", color: reportTokens.inkFaint, fontSize: "13px" }}>
              No section has been approved yet. Once the reviewer approves a section, it appears here on the report.
            </p>
          )}

          <div className="report-page-break">
            <ReportAgreement blocks={postDilapAgreementBlocks(v.publicAssets)} />
          </div>
        </ReportWordingStyleContext.Provider>
      </PhotoNumberProvider>
    </>
  );
}

// ───────────────────────────── Review page panel ─────────────────────────────

const box: React.CSSProperties = { background: "white", border: "1px solid #e5e7eb", borderRadius: "10px", padding: "12px 14px", marginBottom: "12px" };
const kicker: React.CSSProperties = { fontSize: "10px", fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 6px" };
const input: React.CSSProperties = { width: "100%", boxSizing: "border-box", border: "1px solid #e5e7eb", borderRadius: "7px", padding: "6px 8px", fontSize: "12px", fontFamily: "inherit", color: "#1a2a4a" };
const label: React.CSSProperties = { fontSize: "11px", fontWeight: 600, color: "#64748b", display: "block", margin: "8px 0 3px" };

function Thumbs({ urls, title }: { urls: string[]; title: string }) {
  if (urls.length === 0) return null;
  return (
    <div style={{ marginTop: "6px" }}>
      <div style={{ fontSize: "10px", color: "#94a3b8", marginBottom: "3px" }}>{title}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
        {urls.map((u, i) => (
          <a key={`${u}-${i}`} href={resolveMediaUrl(u)} target="_blank" rel="noreferrer">
            <img src={resolveMediaUrl(u)} alt="" loading="lazy" style={{ width: 72, height: 54, objectFit: "cover", borderRadius: 4, border: "1px solid #e5e7eb" }} />
          </a>
        ))}
      </div>
    </div>
  );
}

/**
 * The reviewer's panel for one post-dilapidation section: each original paragraph beside the inspector's answer, which the reviewer can
 * correct (answer, note, the original-photo switch) and reword (the report's sentence). Saving writes the answers and the section's report text.
 */
export function PostDilapReviewPanel({ section, original, locked, onSave }: {
  section: FormSection;
  original: InspectionOriginal;
  locked: boolean;
  onSave: (patch: { answers: Record<string, unknown>; reportText: string }) => Promise<void>;
}) {
  const os = originalSectionFor(original, slug(section));
  const isDescription = baselineIdOf(slug(section)) === DESCRIPTION_ID;
  const saved = useMemo(() => answersOf(section) ?? { baselineSectionId: baselineIdOf(slug(section)) }, [section]);
  const [edit, setEdit] = useState<PostDilapAnswers>(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setEdit(saved), [saved]);
  const dirty = JSON.stringify(edit) !== JSON.stringify(saved);

  if (!os) return <p style={{ fontSize: "12px", color: "#b91c1c" }}>This section is no longer in the original report ({slug(section)}).</p>;

  const setPara = (id: string, patch: Partial<ParagraphAnswer>) => setEdit((e) => ({ ...e, paragraphs: { ...e.paragraphs, [id]: { ...e.paragraphs?.[id], ...patch } } }));
  const setObs = (i: number, patch: Partial<NewObservation>) => setEdit((e) => ({ ...e, newObservations: (e.newObservations ?? []).map((o, j) => (j === i ? { ...o, ...patch } : o)) }));
  const gaps = unanswered(os, edit);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const model = sectionModel(os, edit, { excluded: excludedOf(section) });
      await onSave({ answers: edit as unknown as Record<string, unknown>, reportText: sectionReportText(model) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-postdilap-review={os.id}>
      <div style={{ ...box, display: "flex", alignItems: "center", gap: "10px", position: "sticky", top: 0, zIndex: 2 }}>
        <div style={{ flex: 1, fontSize: "12px", color: "#475569" }}>
          Compared with <strong>{originalReportPhrase(original)}</strong>. The report prints each original paragraph (photo numbers removed) with the update in bold. Correct an answer or reword an update, then save.
          {locked && <div style={{ color: "#b45309" }}>Approved: reopen the section to change it.</div>}
        </div>
        <button
          onClick={save}
          disabled={!dirty || saving || locked}
          style={{ padding: "6px 13px", borderRadius: "7px", background: !dirty || saving || locked ? "#94a3b8" : "#1a2a4a", color: "white", fontSize: "11px", fontWeight: 700, border: "none", cursor: !dirty || saving || locked ? "not-allowed" : "pointer" }}
        >
          {saving ? "Saving…" : dirty ? "Save changes" : "Saved"}
        </button>
      </div>
      {error && <p style={{ fontSize: "12px", color: "#b91c1c" }}>{error}</p>}
      {gaps.length > 0 && (
        <div style={{ border: "1.5px solid #dc2626", background: "#fef2f2", borderRadius: "8px", padding: "8px 12px", marginBottom: "12px", fontSize: "12px", color: "#7f1d1d" }}>
          <strong>Still to complete ({gaps.length})</strong>
          <ul style={{ margin: "4px 0 0", paddingLeft: "18px" }}>{gaps.map((g) => <li key={g}>{g}</li>)}</ul>
        </div>
      )}

      {!isDescription && (
        <div style={box}>
          <p style={kicker}>Section</p>
          <label style={label}>Obscured by</label>
          <input style={input} disabled={locked} value={edit.obscuredBy ?? ""} onChange={(e) => setEdit({ ...edit, obscuredBy: e.target.value })} />
          <label style={label}>Report wording (leave empty to use: “{generatedIntro(edit) || "nothing"}”)</label>
          <textarea style={{ ...input, minHeight: 40 }} disabled={locked} value={edit.introWording ?? ""} onChange={(e) => setEdit({ ...edit, introWording: e.target.value })} />
          <Thumbs urls={edit.sectionPhotos ?? []} title="Section photos taken now" />
          {os.photos.length > 0 && <Thumbs urls={os.photos.map((p) => p.url)} title="Original section photos" />}
        </div>
      )}

      {os.paragraphs.map((p, i) => {
        const a = edit.paragraphs?.[p.id];
        const options: ParagraphStatus[] = p.kind === "not_inspected" ? ["inspected_now", "not_accessible"] : isDescription ? ["no_change", "changed"] : ["no_change", "changed", "repaired", "removed", "not_accessible"];
        return (
          <div key={p.id} style={{ ...box, borderLeft: `3px solid ${a?.status ? "#16a34a" : "#dc2626"}` }}>
            <p style={kicker}>{isDescription ? "Original description" : `Paragraph ${i + 1}${p.kind === "not_inspected" ? " · could not be inspected last time" : ""}`}</p>
            <p style={{ fontSize: "12px", color: "#334155", lineHeight: 1.5, margin: 0 }}>{p.text}</p>
            {p.priorUpdate && <p style={{ fontSize: "12px", color: "#475569", lineHeight: 1.5, margin: "4px 0 0", fontStyle: "italic" }}>2nd inspection: {p.priorUpdate}</p>}
            <Thumbs urls={p.photos.map((x) => x.url)} title="Original photos" />
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "8px", alignItems: "end" }}>
              <div>
                <label style={label}>Inspector's answer</label>
                <select style={input} disabled={locked} value={a?.status ?? ""} onChange={(e) => setPara(p.id, { status: (e.target.value || undefined) as ParagraphStatus | undefined })}>
                  <option value="">No answer</option>
                  {options.map((o) => <option key={o} value={o}>{STATUS_LABEL[o]}</option>)}
                </select>
              </div>
              {!isDescription && p.photos.length > 0 && (
                <label style={{ fontSize: "11px", color: "#475569", display: "flex", gap: "5px", alignItems: "center", paddingBottom: "6px" }}>
                  <input type="checkbox" disabled={locked} checked={!!a?.showOriginal} onChange={(e) => setPara(p.id, { showOriginal: e.target.checked })} />
                  Print original photo
                </label>
              )}
            </div>
            <label style={label}>Inspector's note</label>
            <textarea style={{ ...input, minHeight: 36 }} disabled={locked} value={a?.note ?? ""} onChange={(e) => setPara(p.id, { note: e.target.value })} />
            <Thumbs urls={a?.photos ?? []} title="Photos taken now" />
            <label style={label}>Report wording (leave empty to use the sentence below)</label>
            <textarea style={{ ...input, minHeight: 36 }} disabled={locked} value={a?.wording ?? ""} placeholder={generatedNow(a)} onChange={(e) => setPara(p.id, { wording: e.target.value })} />
          </div>
        );
      })}

      {(edit.newObservations ?? []).map((o, i) => (
        <div key={o.id} style={{ ...box, borderLeft: "3px solid #f97316" }}>
          <p style={kicker}>New observation {i + 1}</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
            <div><label style={label}>Where</label><input style={input} disabled={locked} value={o.location ?? ""} onChange={(e) => setObs(i, { location: e.target.value })} /></div>
            <div><label style={label}>Element</label><input style={input} disabled={locked} value={o.element ?? ""} onChange={(e) => setObs(i, { element: e.target.value })} /></div>
            <div><label style={label}>What it is</label><input style={input} disabled={locked} value={(o.defectType ?? "").replace(/^__other__:/, "")} onChange={(e) => setObs(i, { defectType: e.target.value })} /></div>
            <div>
              <label style={label}>Visible in the original photos?</label>
              <select style={input} disabled={locked} value={o.preExisting ?? ""} onChange={(e) => setObs(i, { preExisting: (e.target.value || undefined) as PreExisting | undefined })}>
                <option value="">Not answered</option>
                {(Object.keys(PRE_EXISTING_LABEL) as PreExisting[]).map((k) => <option key={k} value={k}>{PRE_EXISTING_LABEL[k]}</option>)}
              </select>
            </div>
            <div><label style={label}>Width (mm)</label><input style={input} disabled={locked} type="number" value={o.widthMm ?? ""} onChange={(e) => setObs(i, { widthMm: e.target.value === "" ? undefined : Number(e.target.value) })} /></div>
            <div><label style={label}>Length (mm)</label><input style={input} disabled={locked} type="number" value={o.lengthMm ?? ""} onChange={(e) => setObs(i, { lengthMm: e.target.value === "" ? undefined : Number(e.target.value) })} /></div>
          </div>
          <label style={label}>Notes</label>
          <textarea style={{ ...input, minHeight: 36 }} disabled={locked} value={o.notes ?? ""} onChange={(e) => setObs(i, { notes: e.target.value })} />
          <Thumbs urls={o.photos ?? []} title="Photos" />
          <label style={{ fontSize: "11px", color: "#475569", display: "flex", gap: "5px", alignItems: "center", marginTop: "6px" }}>
            <input type="checkbox" disabled={locked} checked={o.showOriginal !== false} onChange={(e) => setObs(i, { showOriginal: e.target.checked })} />
            Print the original section photos with it
          </label>
          <label style={label}>Report wording (leave empty to use the sentence below)</label>
          <textarea style={{ ...input, minHeight: 36 }} disabled={locked} value={o.wording ?? ""} placeholder={generatedObservation(o)} onChange={(e) => setObs(i, { wording: e.target.value })} />
        </div>
      ))}
    </div>
  );
}

/** The review page's right-hand preview for a post-dilapidation section: what prints. */
export function PostDilapPreview({ section, original }: { section: FormSection; original: InspectionOriginal }) {
  const model = modelFor(original, section);
  if (!model) return null;
  return <PostDilapSectionPrint model={model} compact />;
}

export { isPostDilapKey };
