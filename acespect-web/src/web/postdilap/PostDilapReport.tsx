import { Fragment, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { FormSection, Inspection } from "../mockData";
import type { ReportHeader } from "../report";
import { formatLongDate, withExcludedPhotosRemoved } from "../report";
import { resolveMediaUrl } from "../api";
import { mediaId } from "../deletedPhotos";
import { getInspectionOriginal, type InspectionOriginal } from "../postDilapApi";
import type { BaselinePhoto, BaselineSection, NewObservation, ParagraphAnswer, ParagraphStatus, PostDilapAnswers, PreExisting } from "../postDilapTypes";
import { ReportCover } from "../components/ReportCover";
import { ReportSection } from "../components/ReportSection";
import { ReportAgreement } from "../components/ReportAgreement";
import { Heading, Para, PhotoGrid, PhotoNumberContext, PhotoNumberProvider, ReportWordingStyleContext, reportTokens, SectionBand } from "../components/reportKit";
import { postDilapAgreementBlocks } from "../reportAgreement";
import { defaultPurposeFor, PHOTOGRAPHS_NOTE } from "../report";
import { reportProfileOf } from "../wording/profile";
import {
  DESCRIPTION_ID,
  PRE_EXISTING_LABEL,
  STATUS_LABEL,
  SURVEY_WALK,
  bandOf,
  baselineIdOf,
  dated,
  generatedObscured,
  generatedObservation,
  isInternalArea,
  isNotes,
  isPostDilapKey,
  limitationsText,
  modelFor,
  newItemName,
  newItemTitles,
  obscuredAnswer,
  onlyPrinted,
  originalReportPhrase,
  originalSectionFor,
  reportTitleFor,
  saysSomething,
  scopeDifference,
  scopeParagraphs,
  sectionModel,
  sectionReportText,
  showsOriginal,
  siteImageLines,
  templateVariant,
  unanswered,
  withObscured,
  withoutPhotoReferences,
  type ObservationBlock,
  type SectionModel,
} from "./wording";

/**
 * Post-dilapidation: the review page's panel for one section, and the report body. Both build the same sentences (wording.ts).
 */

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

// ───────────────────────────── Printing one section ─────────────────────────────

/** "Please refer to Photographs 8736 and 8737." (without the numbers on the review page, where there are none yet). */
const refLabel = (start: number | undefined, count: number) =>
  count === 0 ? "" : start === undefined ? "Please refer to Photographs."
    : count === 1 ? `Please refer to Photograph ${start}.` : `Please refer to Photographs ${start} ${count === 2 ? "and" : "to"} ${start + count - 1}.`;

/** 3rd inspection: the dates its template starts the 2nd inspection's updates and this one's with. */
export interface UpdateDates {
  prior: string | null;
  now: string;
}
/** An inspection's own date, as its report's first page gives it. */
const inspectionDateOf = (i: Pick<Inspection, "date" | "sections">): string => {
  const typed = i.sections.find((s) => slug(s).startsWith("job-info"))?.fields?.date;
  return formatLongDate(typeof typed === "string" && typed.trim() ? typed : i.date);
};
export const updateDates = (original: InspectionOriginal, i: Pick<Inspection, "date" | "sections">): UpdateDates | undefined =>
  original.meta.firstReport ? { prior: original.originalDateText, now: inspectionDateOf(i) } : undefined;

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
 * then each original paragraph (without its photo numbers) followed by the update in bold and its new photos, and the new items, in bold, each
 * after what it was recorded with or at the end. The section's own photos stand under its first paragraph. Also the review page's preview (without a PhotoNumberProvider there are no
 * numbers). `sameArea`: another floor of the area above ("Warehouse", "Ground Floor", "First Floor"), whose heading stands there already.
 */
export function PostDilapSectionPrint({ model, compact = false, dates, sameArea = false }: { model: SectionModel; compact?: boolean; dates?: UpdateDates; sameArea?: boolean }) {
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

  const newItem = (o: ObservationBlock) => {
    const start = take(o.photos.length);
    return (
      <div key={o.observation.id} style={{ margin: "0 0 10px" }}>
        <Para style={{ margin: "0 0 6px" }}>
          <strong>{[dated(dates?.now, o.text), refLabel(start, o.photos.length)].filter(Boolean).join(" ")}</strong>
        </Para>
        {grid(o.photos, start)}
        <ComparisonPhotos photos={o.originalPhotos.map((p) => p.url)} compact={compact} caption="The same area in the previous report, for comparison:" />
      </div>
    );
  };

  const sectionStart = take(model.sectionPhotos.length);
  // Where a survey starts and which way it goes: above the first heading of its part, as the Public Assets template has it.
  const walk = model.paragraphs.findIndex((b) => b.paragraph.kind !== "info" || !SURVEY_WALK.test(b.original));
  const lead = model.paragraphs.slice(0, walk < 0 ? undefined : walk);
  const body = model.paragraphs.slice(lead.length);
  // Words that stand right under a part's heading have that heading for a title: it is not printed twice.
  const titled = !sameArea && section.title.toUpperCase() !== section.group.toUpperCase();
  return (
    <div data-postdilap-section={section.id}>
      {lead.map((b) => <Para key={b.paragraph.id}>{b.original}</Para>)}
      {/* A side of the main structure is underlined under that heading, as the office's reports set it; everything else is a bold heading. */}
      {titled && (section.parent ? <Para style={{ margin: "0 0 4px", textDecoration: "underline", breakAfter: "avoid" }}>{section.title}</Para> : <Heading compact={compact}>{section.title}</Heading>)}
      {section.levelBelow && section.level && <Heading compact={compact}>{section.level}</Heading>}
      {/* (Kept with the words after it, like the headings: not left alone at the end of a page.) */}
      {model.allPhotos.length > 0 && <Para style={{ margin: "0 0 6px", breakAfter: "avoid" }}><strong>{refLabel(first, model.allPhotos.length)}</strong></Para>}
      {model.obscured && <Para><strong>{model.obscured}</strong></Para>}
      {body.length === 0 && grid(model.sectionPhotos, sectionStart)}
      {body.map((b, i) => {
        const start = take(b.newPhotos.length);
        // The line under the heading already names them when they are all the section has.
        const ref = b.newPhotos.length < model.allPhotos.length ? refLabel(start, b.newPhotos.length) : "";
        const now = [b.update ? dated(dates?.now, b.now) : b.now, ref].filter(Boolean).join(" ");
        // "The most significant items are:" stands right above them: after the photos, where there are any.
        const photosFirst = (i === 0 && model.sectionPhotos.length > 0) || b.originalPhotos.length > 0 || b.newPhotos.length > 0;
        return (
          <Fragment key={b.paragraph.id}>
            <div style={{ margin: "0 0 10px" }}>
              <Para style={{ margin: "0 0 6px" }}>
                {b.original} {b.prior && <em>{dated(dates?.prior, b.prior)}</em>} {now && <strong>{now}</strong>} {!photosFirst && b.introduces}
              </Para>
              {i === 0 && grid(model.sectionPhotos, sectionStart)}
              <ComparisonPhotos photos={b.originalPhotos.map((p) => p.url)} compact={compact} caption={`Photograph${b.originalPhotos.length > 1 ? "s" : ""} from the previous report, for comparison:`} />
              {grid(b.newPhotos, start)}
              {photosFirst && b.introduces && <Para style={{ margin: "0 0 6px", breakAfter: "avoid" }}>{b.introduces}</Para>}
            </div>
            {b.newItems.map(newItem)}
          </Fragment>
        );
      })}
      {model.observations.map(newItem)}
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

/** The original's description, paragraph by paragraph; what the later inspections add to it stands after the last one. */
function DescriptionWords({ text, children }: { text: string; children?: ReactNode }) {
  const lines = text.split(/\n+/).map((t) => t.trim()).filter(Boolean);
  return <>{(lines.length ? lines : [""]).map((line, i, all) => <Para key={i}>{line}{i === all.length - 1 && children}</Para>)}</>;
}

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
  /** The scope and the limitations, answered with the description. */
  const about = (description?.answers ?? undefined) as PostDilapAnswers | undefined;
  // The original's own sections, in its own order and groups. One that is only printed has no answers that could be approved.
  type Own = { os: BaselineSection; s?: FormSection; model: SectionModel };
  const own = original.sections.flatMap((os): Own[] => {
    const s = bySlug.get(`pd_${os.id}`);
    const model = s ? modelFor(original, s) : onlyPrinted(os) ? sectionModel(os, undefined, { third: !!original.meta.firstReport }) : null;
    return model && saysSomething(model) ? [{ os, s, model }] : [];
  });
  const earlierNotes = own.filter((x) => isNotes(x.os));
  // Extra structures / rooms the inspector added (custom sections): "New observations are included at the relevant sections" -- each
  // prints at the end of its own group (EXTERNAL / INTERNAL), with the usual section layout.
  const extras = approved.filter((s) => slug(s).startsWith("custom_") && s.reportText.trim());
  // What limited the inspection first ("the Notes … may state that there was no access due to locked room or shed").
  const newNotes = [limitationsText(about), ...approved.filter((s) => slug(s).startsWith("notes")).flatMap((s) => s.reportText.split(/\n+/))].map((t) => t.trim()).filter(Boolean);
  const profile = reportProfileOf(inspection.type ?? "", inspection.propertyType ?? "");
  const v = templateVariant(original, profile.propertyType);
  // Every photo of this inspection, each once: a section's own list holds the photos of its post-dilapidation answers as well.
  const photoCount = new Set(
    [...inspection.sections.map((s) => s.photos ?? []), ...[descriptionModel, ...own.map((x) => x.model)].map((m) => m?.allPhotos ?? [])].flat().map((url) => mediaId(url) || url),
  ).size;
  const photoLink = inspection.photoArchiveUrl ?? null;
  const dates = updateDates(original, inspection);
  const siteImages = v.publicAssets ? original.meta.siteImages ?? [] : [];

  // The body in print order: what is outside, then inside, each followed by the added areas that belong in it (public assets: at the end).
  type Row = ({ kind: "pd"; band: string } & Own) | { kind: "extra"; band: string; s: FormSection };
  const rows: Row[] = own.filter((x) => !isNotes(x.os)).map((x) => ({ kind: "pd" as const, band: bandOf(x.os), ...x }));
  for (const s of extras) {
    const band = !v.publicAssets && isInternalArea(s) ? "INTERNAL" : "EXTERNAL";
    const bands = rows.map((r) => r.band);
    const inside = bands.indexOf("INTERNAL");
    const at = bands.includes(band) ? bands.lastIndexOf(band) + 1 : band === "EXTERNAL" && inside >= 0 ? inside : rows.length;
    rows.splice(at, 0, { kind: "extra", band, s });
  }

  let last = { band: "", group: "", level: "", parent: "", title: "", below: "" };
  return (
    <>
      <ReportCover header={postDilapHeader(header, original, inspection)} />
      <PhotoNumberProvider>
        <ReportWordingStyleContext.Provider value={{ nov2026: true }}>
          <div className="report-page-break" style={{ marginTop: "40px" }}>
            <Heading>DESCRIPTION AND OVERVIEW</Heading>
            {descriptionModel?.paragraphs.length ? (
              descriptionModel.paragraphs.map((b) => (
                <DescriptionWords key={b.paragraph.id} text={b.original}>
                  {" "}{b.prior && <em>{dated(dates?.prior, b.prior)}</em>} {b.now && <strong>{b.update ? dated(dates?.now, b.now) : b.now}</strong>}
                </DescriptionWords>
              ))
            ) : (
              <DescriptionWords text={withoutPhotoReferences(original.meta.descriptionOverview ?? "")} />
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
            {scopeParagraphs(original, photoCount, v, scopeDifference(about)).map((p, i) => <Para key={i}>{p.text}{p.bold && <> <strong>{p.bold}</strong></>}</Para>)}
            {siteImages.length > 0 && (
              <div data-postdilap-site-image="" style={{ marginTop: "18px" }}>
                {siteImageLines(header.property).map((line) => <Para key={line} style={{ breakAfter: "avoid" }}><strong>{line}</strong></Para>)}
                {siteImages.map((p) => <img key={p.id} src={resolveMediaUrl(p.url)} alt="The site, with the inspector's mark-up" style={{ display: "block", maxWidth: "100%", maxHeight: "560px", margin: "0 0 10px" }} />)}
              </div>
            )}
          </div>

          {rows.length > 0 && (
            <div className="report-page-break" style={{ marginTop: "40px" }}>
              {rows.map((r) => {
                const above = last;
                const newBand = r.band !== above.band;
                const now = r.kind === "pd"
                  ? { band: r.band, group: r.os.group.toUpperCase(), level: r.os.levelBelow ? "" : r.os.level ?? "", parent: r.os.parent ?? "", title: r.os.title, below: r.os.levelBelow ? r.os.level ?? "" : "" }
                  : { ...(newBand ? { band: r.band, group: r.band, level: "" } : above), parent: "", title: "", below: "" };
                last = now;
                const newGroup = newBand || now.group !== above.group;
                const newLevel = newGroup || now.level !== above.level;
                const newParent = newLevel || now.parent !== above.parent;
                // The Public Assets template has no EXTERNAL band: its parts ("PART A: FRONTAGE TO PROJECT SITE") are headings.
                const band = newBand && (!v.publicAssets ? <SectionBand tone="peach" compact={false}>{r.band}</SectionBand> : !/^(?:EXTERNAL|PUBLIC ASSETS)$/.test(r.band) && <Heading>{r.band}</Heading>);
                return (
                  <div key={r.kind === "pd" ? r.os.id : r.s.id} id={r.s && `section-${r.s.id}`} style={{ marginTop: "16px" }}>
                    {band}
                    {/* A heading of its own inside the band: "OFFICES AND STAFF FACILITIES" of a Commercial report. */}
                    {newGroup && now.group !== now.band && <Heading>{now.group}</Heading>}
                    {/* (Not again under a floor's own words: "First Floor", then the rooms on it.) */}
                    {newLevel && now.level && (newGroup || now.level !== above.title) && <Heading>{now.level}</Heading>}
                    {newParent && now.parent && <Heading>{now.parent}</Heading>}
                    {/* An area the earlier report did not have is new: in bold, as every new observation. */}
                    {r.kind === "extra"
                      ? <div style={{ fontWeight: 700 }}><ReportSection section={withExcludedPhotosRemoved(r.s)} untaggedDefects showHeading archiveUrl={null} /></div>
                      : <PostDilapSectionPrint model={r.model} dates={dates} sameArea={!newParent && !!now.below && now.below !== above.below && now.title === above.title} />}
                  </div>
                );
              })}
            </div>
          )}

          {(earlierNotes.length > 0 || newNotes.length > 0) && (
            <div data-postdilap-notes="" style={{ marginTop: "24px", ...(earlierNotes.length ? {} : { breakInside: "avoid" }) }}>
              <p style={{ fontWeight: 700, margin: "0 0 10px", color: reportTokens.ink, breakAfter: "avoid" }}>NOTES</p>
              {earlierNotes.map((x) => <div key={x.os.id} id={x.s && `section-${x.s.id}`}><PostDilapSectionPrint model={x.model} dates={dates} /></div>)}
              {/* After the previous report's notes, this inspection's are in bold like every other update. */}
              {earlierNotes.length > 0 ? newNotes.map((t, i) => <Para key={i}><strong>{dated(dates?.now, t)}</strong></Para>) : (
                <ol style={{ margin: "0 0 10px", paddingLeft: "20px" }}>
                  {newNotes.map((t, i) => <li key={i} style={{ margin: "0 0 6px", lineHeight: 1.45 }}>{t}</li>)}
                </ol>
              )}
            </div>
          )}

          {!rows.some((r) => r.s) && !descriptionModel && (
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

const Thumb = ({ url }: { url: string }) => (
  <a href={resolveMediaUrl(url)} target="_blank" rel="noreferrer">
    <img src={resolveMediaUrl(url)} alt="" loading="lazy" style={{ width: 72, height: 54, objectFit: "cover", borderRadius: 4, border: "1px solid #e5e7eb" }} />
  </a>
);

function Thumbs({ urls, title }: { urls: string[]; title: string }) {
  if (urls.length === 0) return null;
  return (
    <div style={{ marginTop: "6px" }}>
      <div style={{ fontSize: "10px", color: "#94a3b8", marginBottom: "3px" }}>{title}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>{urls.map((u, i) => <Thumb key={`${u}-${i}`} url={u} />)}</div>
    </div>
  );
}

/** Each original photo beside the ones that repeat it; then the originals that were not taken again, and the new photos without an original. */
function PhotoPairs({ originals, after, others }: { originals: BaselinePhoto[]; after: Record<string, string[]> | undefined; others: string[] | undefined }) {
  const paired = originals.filter((p) => after?.[p.id]?.length);
  const known = new Set(originals.map((p) => p.id));
  const loose = Object.entries(after ?? {}).flatMap(([id, urls]) => (known.has(id) ? [] : urls));
  return (
    <>
      {paired.length > 0 && (
        <div data-before-after="" style={{ marginTop: "6px" }}>
          <div style={{ fontSize: "10px", color: "#94a3b8", marginBottom: "3px" }}>Before (original) → after (taken now)</div>
          {paired.map((p) => (
            <div key={p.id} style={{ display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center", marginBottom: "4px" }}>
              <Thumb url={p.url} />
              <span style={{ fontSize: "12px", color: "#94a3b8" }}>→</span>
              {after![p.id]!.map((u, i) => <Thumb key={`${u}-${i}`} url={u} />)}
            </div>
          ))}
        </div>
      )}
      <Thumbs urls={originals.filter((p) => !paired.includes(p)).map((p) => p.url)} title={paired.length ? "Original photos not taken again" : "Original photos"} />
      <Thumbs urls={[...loose, ...(others ?? [])]} title={paired.length ? "Other photos taken now" : "Photos taken now"} />
    </>
  );
}

const words: React.CSSProperties = { fontSize: "12px", color: "#334155", lineHeight: 1.5, margin: 0, whiteSpace: "pre-line" };

/** One new item, as the inspector recorded it and the reviewer corrects it. */
function NewItemBox({ o, title, locked, onChange }: { o: NewObservation; title: string; locked: boolean; onChange: (patch: Partial<NewObservation>) => void }) {
  return (
    <div data-new-item={title} style={{ ...box, borderLeft: "3px solid #f97316", ...(o.paragraphId ? { marginLeft: "14px" } : {}) }}>
      <p style={kicker}>{title}</p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
        <div><label style={label}>Where</label><input style={input} disabled={locked} value={o.location ?? ""} onChange={(e) => onChange({ location: e.target.value })} /></div>
        <div><label style={label}>Element</label><input style={input} disabled={locked} value={o.element ?? ""} onChange={(e) => onChange({ element: e.target.value })} /></div>
        <div><label style={label}>What it is</label><input style={input} disabled={locked} value={newItemName(o)} onChange={(e) => onChange({ defectType: e.target.value && `__other__:${e.target.value}` })} /></div>
        <div>
          <label style={label}>Visible in the original photos?</label>
          <select style={input} disabled={locked} value={o.preExisting ?? ""} onChange={(e) => onChange({ preExisting: (e.target.value || undefined) as PreExisting | undefined })}>
            <option value="">Not answered</option>
            {(Object.keys(PRE_EXISTING_LABEL) as PreExisting[]).map((k) => <option key={k} value={k}>{PRE_EXISTING_LABEL[k]}</option>)}
          </select>
        </div>
        <div><label style={label}>Width (mm)</label><input style={input} disabled={locked} type="number" min={0} step="any" value={o.widthMm ?? ""} onChange={(e) => onChange({ widthMm: e.target.value === "" ? undefined : Number(e.target.value) })} /></div>
        <div><label style={label}>Length (mm)</label><input style={input} disabled={locked} type="number" min={0} step="any" value={o.lengthMm ?? ""} onChange={(e) => onChange({ lengthMm: e.target.value === "" ? undefined : Number(e.target.value) })} /></div>
      </div>
      <label style={label}>Notes</label>
      <textarea style={{ ...input, minHeight: 36 }} disabled={locked} value={o.notes ?? ""} onChange={(e) => onChange({ notes: e.target.value })} />
      <Thumbs urls={o.photos ?? []} title="Photos" />
      <label style={{ fontSize: "11px", color: "#475569", display: "flex", gap: "5px", alignItems: "center", marginTop: "6px" }}>
        <input type="checkbox" disabled={locked} checked={showsOriginal(o)} onChange={(e) => onChange({ showOriginal: e.target.checked })} />
        {o.paragraphId ? "Print this paragraph's original photos with it" : "Print the original section photos with it"}
      </label>
      <label style={label}>Report wording (leave empty to use the sentence below)</label>
      <textarea style={{ ...input, minHeight: 36 }} disabled={locked} value={o.wording ?? ""} placeholder={generatedObservation(o)} onChange={(e) => onChange({ wording: e.target.value })} />
    </div>
  );
}

/** The scope and the limitations of this inspection, with what the office gave the inspector to go by. */
function ScopeBox({ original, edit, locked, onChange }: { original: InspectionOriginal; edit: PostDilapAnswers; locked: boolean; onChange: (patch: Partial<PostDilapAnswers>) => void }) {
  const { scope, extras } = original.meta;
  const given = (title: string, text: string | undefined) => text?.trim() && <><label style={label}>{title}</label><p style={words}>{text}</p></>;
  return (
    <div data-review-scope="" style={box}>
      <p style={kicker}>Scope and limitations</p>
      {given("Original scope", scope)}
      {given("Additions or variations to the scope (printed with it)", extras?.scopeChanges)}
      {given("Additional client concerns (not printed)", extras?.clientConcerns)}
      <label style={label}>Is the scope of this inspection the same?</label>
      <select style={input} disabled={locked} value={edit.scope ?? ""} onChange={(e) => onChange({ scope: (e.target.value || undefined) as PostDilapAnswers["scope"] })}>
        <option value="">Not answered</option>
        <option value="same">Same</option>
        <option value="different">Different</option>
      </select>
      {edit.scope === "different" && (
        <>
          <label style={label}>What is different (printed with the scope)</label>
          <textarea style={{ ...input, minHeight: 40 }} disabled={locked} value={edit.scopeNote ?? ""} onChange={(e) => onChange({ scopeNote: e.target.value })} />
        </>
      )}
      <label style={label}>Are there any limitations?</label>
      <select style={input} disabled={locked} value={edit.limitations ?? ""} onChange={(e) => onChange({ limitations: (e.target.value || undefined) as PostDilapAnswers["limitations"] })}>
        <option value="">Not answered</option>
        <option value="yes">Yes</option>
        <option value="no">No</option>
      </select>
      {edit.limitations === "yes" && (
        <>
          <label style={label}>Which limitations (printed under NOTES)</label>
          <textarea style={{ ...input, minHeight: 40 }} disabled={locked} value={edit.limitationsNote ?? ""} onChange={(e) => onChange({ limitationsNote: e.target.value })} />
        </>
      )}
    </div>
  );
}

/**
 * The reviewer's panel for one post-dilapidation section: each original paragraph beside the inspector's answer, which the reviewer can
 * correct (answer, comments, the original-photo switch) and reword (the report's sentence). Saving writes the answers and the section's report text.
 */
export function PostDilapReviewPanel({ section, original, locked, onSave }: {
  section: FormSection;
  original: InspectionOriginal;
  locked: boolean;
  onSave: (patch: { answers: Record<string, unknown>; reportText: string }) => Promise<void>;
}) {
  const os = originalSectionFor(original, slug(section));
  const isDescription = baselineIdOf(slug(section)) === DESCRIPTION_ID;
  const saved = useMemo(() => (section.answers as PostDilapAnswers | null | undefined) ?? { baselineSectionId: baselineIdOf(slug(section)) }, [section]);
  const [edit, setEdit] = useState<PostDilapAnswers>(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setEdit(saved), [saved]);
  const dirty = JSON.stringify(edit) !== JSON.stringify(saved);

  if (!os) return <p style={{ fontSize: "12px", color: "#b91c1c" }}>This section is no longer in the original report ({slug(section)}).</p>;

  const setPara = (id: string, patch: Partial<ParagraphAnswer>) => setEdit((e) => ({ ...e, paragraphs: { ...e.paragraphs, [id]: { ...e.paragraphs?.[id], ...patch } } }));
  const setObs = (i: number, patch: Partial<NewObservation>) => setEdit((e) => ({ ...e, newObservations: (e.newObservations ?? []).map((o, j) => (j === i ? { ...o, ...patch } : o)) }));
  const gaps = unanswered(os, edit);
  const model = modelFor(original, section, edit)!;
  const obscured = obscuredAnswer(edit);
  // On app 1.4.0 the description had an answer like every paragraph.
  const statusAsked = !isDescription || edit.form !== 2;
  const items = edit.newObservations ?? [];
  const titles = newItemTitles(os, items);
  const itemsOf = (mine: (o: NewObservation) => boolean) => items.map((o, i) => mine(o) && <NewItemBox key={o.id} o={o} title={titles[i]!} locked={locked} onChange={(patch) => setObs(i, patch)} />);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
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
          Compared with <strong>{originalReportPhrase(original)}</strong>. The report prints each original paragraph (photo numbers removed) with the update in bold{original.meta.firstReport ? ", each with the date of its inspection" : ""}. Correct an answer or reword an update, then save.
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

      {isDescription ? <ScopeBox original={original} edit={edit} locked={locked} onChange={(patch) => setEdit((e) => ({ ...e, ...patch }))} /> : (
        <div style={box}>
          <p style={kicker}>Section</p>
          <label style={label}>Is the area obscured now?</label>
          <div data-review-obscured="" style={{ display: "grid", gridTemplateColumns: obscured.state === "yes" ? "130px 1fr" : "1fr", gap: "6px" }}>
            <select style={input} disabled={locked} value={obscured.state} onChange={(e) => setEdit(withObscured(edit, e.target.value as typeof obscured.state, obscured.by))}>
              <option value="">Not answered</option>
              <option value="no">Not obscured</option>
              <option value="yes">Obscured by</option>
            </select>
            {obscured.state === "yes" && <input style={input} disabled={locked} value={obscured.by} onChange={(e) => setEdit(withObscured(edit, "yes", e.target.value))} />}
          </div>
          <label style={label}>Report wording, printed with the first update (leave empty to use: “{generatedObscured(edit) || "nothing"}”)</label>
          <textarea style={{ ...input, minHeight: 40 }} disabled={locked} value={edit.introWording ?? ""} onChange={(e) => setEdit({ ...edit, introWording: e.target.value })} />
          <PhotoPairs originals={os.photos} after={edit.after} others={edit.sectionPhotos} />
        </div>
      )}

      {os.paragraphs.map((p, i) => {
        const a = edit.paragraphs?.[p.id];
        if (p.kind === "info") {
          return (
            <div key={p.id} style={box}>
              <p style={kicker}>Paragraph {i + 1} · printed as it is, nothing to answer</p>
              <p style={{ fontSize: "12px", color: "#334155", lineHeight: 1.5, margin: 0 }}>{p.text}</p>
            </div>
          );
        }
        const options: ParagraphStatus[] = p.kind === "not_inspected" ? ["inspected_now", "not_accessible"] : isDescription ? ["no_change", "changed"] : ["no_change", "changed", "repaired", "removed", "not_accessible"];
        return (
          <Fragment key={p.id}>
          <div style={{ ...box, borderLeft: `3px solid ${a?.status || !statusAsked ? "#16a34a" : "#dc2626"}` }}>
            <p style={kicker}>{isDescription ? "Original description" : `Paragraph ${i + 1}${p.kind === "not_inspected" ? " · could not be inspected last time" : ""}`}</p>
            <p style={{ fontSize: "12px", color: "#334155", lineHeight: 1.5, margin: 0 }}>{p.text}</p>
            {p.priorUpdate && <p style={{ fontSize: "12px", color: "#475569", lineHeight: 1.5, margin: "4px 0 0", fontStyle: "italic" }}>2nd inspection: {p.priorUpdate}</p>}
            <PhotoPairs originals={p.photos} after={a?.after} others={a?.photos} />
            {statusAsked && <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "8px", alignItems: "end" }}>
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
            </div>}
            {statusAsked && [a?.note ?? "", ...(a?.moreNotes ?? [])].map((note, n) => (
              <Fragment key={n}>
                <label style={label}>{n ? `Comment ${n + 1}` : "Inspector's comment"}</label>
                <textarea style={{ ...input, minHeight: 36 }} disabled={locked} value={note} onChange={(e) => setPara(p.id, n ? { moreNotes: a!.moreNotes!.map((m, k) => (k === n - 1 ? e.target.value : m)) } : { note: e.target.value })} />
              </Fragment>
            ))}
            <label style={label}>{statusAsked ? "Report wording (leave empty to use the sentence below)" : "An update of the description, in bold after it (leave empty for none)"}</label>
            <textarea style={{ ...input, minHeight: 36 }} disabled={locked} value={a?.wording ?? ""} placeholder={!statusAsked ? "" : isDescription && a?.status === "no_change" && !a.note?.trim() ? "Nothing is added to the description when nothing changed." : model.paragraphs[i]!.generated} onChange={(e) => setPara(p.id, { wording: e.target.value })} />
          </div>
          {itemsOf((o) => o.paragraphId === p.id)}
          </Fragment>
        );
      })}

      {itemsOf((o) => !os.paragraphs.some((p) => p.id === o.paragraphId))}
    </div>
  );
}

/** The review page's right-hand preview for a post-dilapidation section: what prints. */
export function PostDilapPreview({ section, original, inspection }: { section: FormSection; original: InspectionOriginal; inspection: Pick<Inspection, "date" | "sections"> }) {
  const model = modelFor(original, section);
  if (!model) return null;
  return <PostDilapSectionPrint model={model} compact dates={updateDates(original, inspection)} />;
}

export { isPostDilapKey };
