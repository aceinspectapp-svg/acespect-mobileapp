import { headingText } from "../components/SectionHeading";
import { descriptionWords } from "../descriptionWords";
import type { FormSection, Inspection } from "../mockData";
import type { InspectionOriginal, OriginalUpdate } from "../postDilapApi";
import type { BaselineMeta, BaselineParagraph, BaselineParagraphKind, BaselinePhoto, BaselineSection, PostDilapAnswers } from "../postDilapTypes";
import { isSingleStorey, withExcludedPhotosRemoved, withoutDeletedPhotos, withoutRetiredSentences, type ReportHeader } from "../report";
import { describeDamage, parseReportLines, unplacedPhotos } from "../reportItems";
import { bodyPieces, markedPhotos, photoKey } from "../reportParts";
import { plainText } from "../textEdits";
import { SURVEY_HEADINGS } from "../wording/dilapidation.public_assets";
import { reportProfileOf } from "../wording/profile";
import { wordingFor } from "../wording/registry";
import { printedHeading } from "../wording/types";
import { baselineIdOf, dated, DESCRIPTION_ID, introductionOf, isInternalArea, isNotes, isPostDilapKey, limitationsText, modelFor, scopeDifference, SURVEY_WALK, typedSentences, type ObservationBlock } from "./wording";

/**
 * An inspection done in the app as the prior report of a post-dilapidation ("New inspection": "It was done in this app").
 *
 * What the client got is the report PAGE: the template's order and headings, the sentences as they print today, each room and each defect
 * with its own photos. So the parts are read here with the page's own rules (reportParts.ts, reportItems.ts, descriptionWords.ts), and the
 * server stores what it is given. Each paragraph of that page becomes one paragraph to answer:
 *
 *  - a heading, a room or a side starts a section; the area it stands in ("Main structure") and its floor are kept with it;
 *  - the condition tags are left out: the sentence beside each says the condition, and the office's templates have no tags;
 *  - "The most significant items are:" stays with the paragraph before it, and each defect is a paragraph of its own with its own photos;
 *  - a part's photos go with the part's paragraph, and the photos the report prints last ("General photographs") stay together;
 *  - the NOTES the report ends with are a section too: an opinion is given on them as on everything else the client read.
 *
 * An inspection that is itself a post-dilapidation makes the new job the 3rd inspection: its sections are the first report's, each paragraph
 * with the second inspection's update beside it.
 */

export const newId = (): string => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

const slug = (s: Pick<FormSection, "id" | "key">): string => s.key ?? s.id;
const photoOf = (url: string): BaselinePhoto => ({ id: photoKey(url).split("/").pop() || url, url, page: 0 });
const paragraph = (text: string, kind: BaselineParagraphKind, photos: readonly string[] = []): BaselineParagraph => ({
  id: newId(), text: plainText(text).replace(/[^\S\n]+/g, " ").trim(), kind, photoRefs: [], photos: photos.map(photoOf),
});

/** A floor's name as a heading: "Ground Floor", "1st Floor", "Level 7", "Mezzanine" ... */
const FLOOR_NAME = /^(?:ground|first|second|third|fourth|fifth|\d+(?:st|nd|rd|th)|upper|lower|top) (?:floor|level)$|^(?:level \d+|lower ground(?: floor)?|basement|mezzanine(?: floor| level)?)$/i;
/** ... or one the inspector typed, right under its room ("Rear mezzanine level"). */
const SAYS_FLOOR = /\b(?:floor|level|storey|basement|mezzanine)\b/i;
/** "GROUND FLOOR" -> "Ground Floor", as the office's reports write a floor. */
const floorTitle = (band: string): string => band.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** The report body of an inspection, section by section and paragraph by paragraph, as its report page prints it. */
function sectionsOf(insp: Inspection): BaselineSection[] {
  const profile = reportProfileOf(insp.type, insp.propertyType);
  const wording = wordingFor(profile);
  const singleStorey = isSingleStorey(insp);
  const publicAssets = profile.propertyType === "public_assets";
  const body = insp.sections.filter((s) => !/^(?:job-info|description|notes|pd_)/.test(slug(s)) && s.reportText.trim());
  const out: BaselineSection[] = [];
  let group = publicAssets ? "PUBLIC ASSETS" : "EXTERNAL";
  let area = "";
  let lastName = "";

  for (const piece of bodyPieces(body, wording, slug)) {
    const s = withExcludedPhotosRemoved(piece.section);
    // Some sections have no band of their own on the page (Commercial: "Offices & Staff Facilities"): those are told by their name.
    if (!publicAssets) group = piece.band ?? (isInternalArea(s) ? "INTERNAL" : "EXTERNAL");
    const heading = piece.showHeading === false ? "" : printedHeading(wording, s);
    // Printed under its band alone (INTERNAL), it has no heading of its own; a piece of the same section as the one before carries on under its.
    if (!heading && lastName !== s.name) area = "";
    lastName = s.name;
    const items = parseReportLines(s.reportText.split(/\n+/).map((l) => l.trim()).filter(Boolean), {
      heading,
      headingSlot: piece.headingSlot ?? s.key,
      singleStorey,
      inlineRefs: wording.photoRefsInline === true,
    });

    const made: BaselineSection[] = [];
    let cur: BaselineSection | null = null;
    let floor = ""; // the floor band the rooms after it stand under
    let place: { title: string; parent?: string; level?: string } = { title: area };
    let tag = "";
    const here = (): BaselineSection => {
      if (!cur) made.push((cur = { id: newId(), group, ...place, title: place.title || s.name, notInspected: false, photos: [], paragraphs: [], pages: [] }));
      return cur;
    };
    const go = (to: typeof place) => {
      // A part the report gives only a condition for: that is what there is to compare.
      if (tag && !cur) here().paragraphs.push(paragraph(`Condition: ${tag}.`, "overview"));
      cur = null;
      tag = "";
      place = to;
    };
    const inArea = (title: string, level?: string) => ({ title, ...(area && area !== title ? { parent: area } : {}), ...(level ? { level } : {}) });
    const defects = new Set<number>();
    let room = "";

    items.forEach((it, i) => {
      if (it.kind === "heading") {
        area = headingText(insp.sectionHeadings, it.slot, it.text).trim();
        room = "";
        go(inArea(area, floor));
      } else if (it.kind === "floorband") {
        floor = floorTitle(it.text);
        room = "";
        go(inArea(area, floor));
      } else if (it.kind === "roomhead") {
        const under = items[i - 1]?.kind === "roomhead";
        if (publicAssets && !SURVEY_HEADINGS.has(it.text)) {
          // A survey part ("Part A: Frontage to project site"): the heading its footpaths, kerbs and road stand under.
          area = "";
          group = it.text.toUpperCase();
          go({ title: it.text });
        } else if (room && (FLOOR_NAME.test(it.text) || (under && SAYS_FLOOR.test(it.text)))) go(inArea(room, it.text));
        else {
          room = it.text;
          go(publicAssets ? { title: room } : inArea(room, floor));
        }
      } else if (it.kind === "cond") tag = it.label;
      else if (it.kind === "photos") {
        const photos = markedPhotos(s, it.keys).map(photoOf);
        if (!photos.length) return;
        const to = here();
        ([...to.paragraphs].reverse().find((p) => p.kind !== "item") ?? to).photos.push(...photos);
      } else if (it.kind === "defect") {
        defects.add(it.index);
        here().paragraphs.push(paragraph(it.text, "item", s.damages[it.index]?.photos));
      } else {
        const text = it.kind === "item" ? `${it.heading}: ${it.text}` : it.text;
        const said = here().paragraphs;
        const last = said[said.length - 1];
        if (/:$/.test(text) && last && last.kind === "overview") last.text = `${last.text} ${plainText(text).trim()}`;
        else said.push(paragraph(text, (publicAssets && SURVEY_WALK.test(text)) || !introductionOf(text).words ? "info" : "overview")); // nothing to compare
      }
    });
    go(place);

    // Defects no sentence names (a text saved before defects were tagged): their photos, with a sentence where the text has none.
    if (piece.untaggedDefects !== false) {
      s.damages.forEach((d, i) => {
        if (defects.has(i)) return;
        if (!(slug(s) in wording.composers)) here().paragraphs.push(paragraph(describeDamage(d), "item", d.photos));
        else if (d.photos.length) (made[made.length - 1] ?? here()).photos.push(...d.photos.map(photoOf));
      });
    }
    const general = piece.generalPhotos?.filter((url) => s.photos.includes(url)) ?? unplacedPhotos(s);
    if (general.length && made.length > 1) {
      made.push({ id: newId(), group, title: `${area || printedHeading(wording, s) || s.name}: general photographs`, notInspected: false, photos: general.map(photoOf), paragraphs: [], pages: [] });
    } else if (general.length) (made[0] ?? here()).photos.push(...general.map(photoOf));

    // The app's own section, for the ones outside (a room's is found by its name on the server).
    const app = group === "EXTERNAL" ? { app: { key: slug(s) } } : {};
    out.push(...made.map((m) => ({ ...m, ...app })));
  }
  return publicAssets ? withLeadIns(out) : byGroup(out);
}

/** The lines that say where a survey starts go with the first heading after them: nobody has to open a section with nothing to answer. */
function withLeadIns(sections: BaselineSection[]): BaselineSection[] {
  return sections.filter((s, i) => {
    const next = sections[i + 1];
    if (!next || next.group !== s.group || !s.paragraphs.length || s.paragraphs.some((p) => p.kind !== "info" || !SURVEY_WALK.test(p.text))) return true;
    next.paragraphs.unshift(...s.paragraphs);
    next.photos.unshift(...s.photos);
    return false;
  });
}

/** The notes at the end of the report, one paragraph each, with the photos taken for them. */
function notesOf(insp: Inspection): BaselineSection[] {
  return insp.sections.filter((s) => slug(s).startsWith("notes")).map(withExcludedPhotosRemoved).flatMap((s) => {
    // "This is a pre-project inspection." is about that inspection, not about the property.
    const notes = s.reportText.split(/\n+/).map((t) => t.trim()).filter((t) => t && !/^This is a (?:pre|post)-project inspection\b/i.test(t));
    const photos = new Map([...s.photos, ...s.damages.flatMap((d) => d.photos)].map((url) => [photoKey(url), url]));
    return notes.length ? [{ id: newId(), group: "NOTES", title: "Notes", notInspected: false, photos: [...photos.values()].map(photoOf), paragraphs: notes.map((t) => paragraph(t, "item")), pages: [] }] : [];
  });
}

/** What is outside before what is inside, then the notes; each in its own order (a shed the inspector added is listed after the rooms in the app). */
const byGroup = (sections: BaselineSection[]): BaselineSection[] => [
  ...sections.filter((s) => s.group !== "INTERNAL" && !isNotes(s)),
  ...sections.filter((s) => s.group === "INTERNAL"),
  ...sections.filter(isNotes),
];

/** The sections of a post-dilapidation inspection: the first report's, each paragraph with this inspection's update and photos. */
function sectionsOfPost(insp: Inspection, earlier: InspectionOriginal): BaselineSection[] {
  return earlier.sections.map((os) => {
    const s = insp.sections.find((x) => isPostDilapKey(slug(x)) && baselineIdOf(slug(x)) === os.id);
    const m = s ? modelFor(earlier, s) : null;
    if (!m) return { ...os, id: newId(), photos: [], pages: [], paragraphs: os.paragraphs.map((p) => ({ ...p, id: newId(), text: initialWording(p, earlier), priorUpdate: undefined, photos: [], page: undefined })) };
    /** What the 2nd inspection was the first to say. */
    const update = (said: string, kind: BaselineParagraphKind, photos: string[] = []): BaselineParagraph => ({ id: newId(), text: "", priorUpdate: said, kind, photoRefs: [], photos: photos.map(photoOf) });
    const newItem = (o: ObservationBlock) => update(o.text, "item", o.photos);
    const paragraphs = [
      ...(m.obscured ? [update(m.obscured, "overview")] : []),
      ...m.paragraphs.flatMap((b): BaselineParagraph[] => [{
        id: newId(),
        text: initialWording(b.paragraph, earlier),
        ...(b.update ? { priorUpdate: b.update } : {}),
        kind: b.answer?.status === "not_accessible" ? "not_inspected" : b.paragraph.kind === "not_inspected" && b.answer?.status ? "overview" : b.paragraph.kind,
        photoRefs: [],
        photos: b.newPhotos.map(photoOf),
      }, ...b.newItems.map(newItem)]),
      ...m.observations.map(newItem),
    ];
    return { ...os, id: newId(), photos: m.sectionPhotos.map(photoOf), pages: [], paragraphs, photoRef: undefined };
  }).filter((s) => s.paragraphs.length || s.photos.length); // general photographs that were not taken again: the report says nothing of them
}

/** What the 2nd inspection was the first to see (an area or a note of its own): in the new report that is in italics, as its updates are. */
const asUpdate = (s: BaselineSection): BaselineSection => ({ ...s, paragraphs: s.paragraphs.map((p) => ({ ...p, text: "", priorUpdate: p.text })) });

/** The initial wording of a paragraph. From the 4th inspection on, the earlier update joins it, with its date (the template has one italic step). */
function initialWording(p: Pick<BaselineParagraph, "text" | "priorUpdate">, earlier: Pick<InspectionOriginal, "originalDateText">): string {
  if (!p.priorUpdate) return p.text;
  const { words, introduces } = introductionOf(p.text);
  return [words, dated(earlier.originalDateText, p.priorUpdate), introduces].filter(Boolean).join(" ");
}

/** The prior report an inspection of the app makes, as "New inspection" sends it to the server. */
export type PriorFromApp = Required<Pick<OriginalUpdate, "originalJobNo" | "originalDateText" | "originalInspector" | "client" | "address" | "owner" | "meta" | "sections">>;

/**
 * `inspection`: in full, as the server gives it. `header`: what its report prints on the first page (report.ts buildReportHeader).
 * `earlier`: the report it was itself compared with, when it is a post-dilapidation. `reportDate`: the date of the report the client got
 * ("6 August 2024"), when a final version was uploaded.
 */
export function priorFromApp(inspection: Inspection, header: Pick<ReportHeader, "ourReference" | "inspectionDate" | "inspector" | "clientName" | "property" | "propertyOwner">, earlier: InspectionOriginal | null, reportDate?: string): PriorFromApp {
  const insp = withoutRetiredSentences(withoutDeletedPhotos(inspection));
  const meta: BaselineMeta = reportDate ? { reportDateText: reportDate } : {};
  let sections = [...sectionsOf(insp), ...notesOf(insp)];
  if (earlier) {
    const description = insp.sections.find((s) => isPostDilapKey(slug(s)) && baselineIdOf(slug(s)) === DESCRIPTION_ID);
    const answers = (description?.answers ?? undefined) as PostDilapAnswers | undefined;
    // What limited the inspection prints before its other notes.
    const limits = limitationsText(answers);
    if (limits) {
      const notes = sections.find(isNotes);
      if (notes) notes.paragraphs.unshift(paragraph(limits, "item"));
      else sections.push({ id: newId(), group: "NOTES", title: "Notes", notInspected: false, photos: [], pages: [], paragraphs: [paragraph(limits, "item")] });
    }
    const first = sectionsOfPost(insp, earlier);
    const notes = first.find(isNotes);
    for (const s of sections.map(asUpdate)) {
      if (notes && isNotes(s)) {
        notes.paragraphs.push(...s.paragraphs);
        notes.photos.push(...s.photos);
      } else first.push(s);
    }
    sections = byGroup(first);
    const update = description ? modelFor(earlier, description)?.paragraphs[0]?.update : "";
    const em = earlier.meta;
    // The scope as that report prints it: with what was added for the job, and what its inspector found different.
    const scope = [em.scope, typedSentences(em.extras?.scopeChanges), scopeDifference(answers)].filter(Boolean).join("\n\n");
    Object.assign(meta, {
      ...(scope ? { scope } : {}),
      ...(em.siteImages?.length ? { siteImages: em.siteImages } : {}),
      descriptionOverview: initialWording({ text: em.descriptionOverview ?? "", priorUpdate: em.descriptionPriorUpdate }, earlier) || undefined,
      ...(update ? { descriptionPriorUpdate: update } : {}),
      firstReport: { jobNo: earlier.originalJobNo ?? undefined, dateText: earlier.originalDateText ?? undefined, reportDateText: em.reportDateText },
    } satisfies BaselineMeta);
  } else {
    const d = descriptionWords(insp, insp.sections.find((s) => slug(s).startsWith("description"))?.reportText ?? "");
    const said = (texts: string[]) => texts.map((t) => plainText(t).trim()).filter(Boolean).join("\n\n");
    const overview = said([...d.paras, d.printed("property", d.propertyNote)]);
    const areas = d.printed("scope", d.scope) ? (d.areas ?? []).map((a, i) => `${i + 1}. ${a}`) : [];
    const scope = said([d.printed("works", d.works), d.printed("scope", d.scope), ...areas, d.printed("notApplicable", d.notApplicable)]);
    Object.assign(meta, { ...(overview ? { descriptionOverview: overview } : {}), ...(scope ? { scope } : {}) });
  }
  const said = (v: string | undefined) => (v && v !== "—" ? v : null);
  return {
    originalJobNo: said(header.ourReference), originalDateText: said(header.inspectionDate), originalInspector: said(header.inspector),
    client: said(header.clientName), address: said(header.property), owner: said(header.propertyOwner), meta, sections,
  };
}
