import { headingText } from "../components/SectionHeading";
import { descriptionWords } from "../descriptionWords";
import type { FormSection, Inspection } from "../mockData";
import type { InspectionOriginal, OriginalUpdate } from "../postDilapApi";
import type { BaselineMeta, BaselineParagraph, BaselineParagraphKind, BaselinePhoto, BaselineSection, PostDilapAnswers } from "../postDilapTypes";
import { printsPoolSpaDisclaimer } from "../poolSpaPresence";
import { isSingleStorey, POOL_SPA_DISCLAIMER_TITLE, withExcludedPhotosRemoved, withoutDeletedPhotos, withoutRetiredSentences, type ReportHeader } from "../report";
import { POOL_SPA_DISCLAIMER_NOV2026, printsAgreement } from "../reportAgreement";
import { describeDamage, parseReportLines, unplacedPhotos } from "../reportItems";
import { bodyPieces, markedPhotos, photoKey, type ReportPiece } from "../reportParts";
import { plainText } from "../textEdits";
import { SURVEY_HEADINGS } from "../wording/dilapidation.public_assets";
import { reportProfileOf } from "../wording/profile";
import { wordingFor } from "../wording/registry";
import { printedHeading } from "../wording/types";
import { bandOf, baselineIdOf, dated, DESCRIPTION_ID, groupOf, introductionOf, isInternalArea, isNotes, isPostDilapKey, limitationsText, modelFor, scopeDifference, SURVEY_WALK, typedSentences, type ObservationBlock } from "./wording";

/**
 * An inspection done in the app as the prior report of a post-dilapidation ("New inspection": "It was done in this app").
 *
 * What the client got is the report PAGE: the template's order and headings, the sentences as they print today, each room and each defect
 * with its own photos. So the parts are read here with the page's own rules (reportParts.ts, reportItems.ts, descriptionWords.ts), and the
 * server stores what it is given. Each paragraph of that page becomes one paragraph to answer:
 *
 *  - a heading, a room or a side starts a section; the area it stands in ("Main structure") and its floor are kept with it. A heading in
 *    capitals inside a band ("OFFICES AND STAFF FACILITIES" of a Commercial report) is a group of its own there;
 *  - what the report prints on under the same heading (the retaining walls of "Fences and Retaining Walls") is part of that section;
 *  - the condition tags are left out: the sentence beside each says the condition, and the office's templates have no tags;
 *  - "The most significant items are:" stays with the paragraph before it, and each defect is a paragraph of its own with its own photos;
 *  - what stands right under a band, without a heading, is a section with the band's name: that name is not printed twice;
 *  - the disclaimer the page prints under a pool stays with the pool, with nothing to answer, as the server reads it from a PDF;
 *  - a part's photos go with the part's paragraph, and the photos the report prints last ("General photographs") stay together;
 *  - the NOTES the report ends with are a section too: an opinion is given on them as on everything else the client read;
 *  - public assets: the inspector's "Site sketch / map" is the marked-up picture of the site the template prints under the scope.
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
/** "OFFICES AND STAFF FACILITIES". */
const isCaps = (heading: string): boolean => /[A-Z]{4}/.test(heading) && heading === heading.toUpperCase();
/** "GROUND FLOOR" -> "Ground Floor", as the office's reports write a floor. */
const floorTitle = (band: string): string => band.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * The report body of an inspection, section by section and paragraph by paragraph, as its report page prints it. `postDilap`: the areas a
 * post-dilapidation inspection added itself, which its page prints one by one under their own names (PostDilapReport.tsx) -- not where the
 * ordinary report has them (an Apartment's all under "Any other free standing Structures", a room too).
 */
function sectionsOf(insp: Inspection, postDilap = false): BaselineSection[] {
  const profile = reportProfileOf(insp.type, insp.propertyType);
  const wording = wordingFor(profile);
  const singleStorey = isSingleStorey(insp);
  const publicAssets = profile.propertyType === "public_assets";
  const body = insp.sections.filter((s) => !/^(?:job-info|description|notes|pd_)/.test(slug(s)) && s.reportText.trim());
  const out: BaselineSection[] = [];
  let group = publicAssets ? "PUBLIC ASSETS" : "EXTERNAL";
  /** The band the group is a heading in; "" when it is the band itself. */
  let band = "";
  let area = "";
  let lastName = "";

  for (const piece of postDilap ? body.map((section): ReportPiece => ({ section })) : bodyPieces(body, wording, slug)) {
    const s = withExcludedPhotosRemoved(piece.section);
    // Some sections have no band of their own on the page (Commercial: "Offices & Staff Facilities"): those are told by their name.
    if (!publicAssets) [group, band] = [piece.band ?? (isInternalArea(s) ? "INTERNAL" : "EXTERNAL"), ""];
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
    type Place = Pick<BaselineSection, "title" | "parent" | "level" | "levelBelow">;
    let place: Place = { title: area };
    let tag = "";
    const here = (): BaselineSection => {
      if (!cur) made.push((cur = { id: newId(), group, ...(band ? { band } : {}), ...place, title: place.title || (publicAssets ? s.name : band || group), notInspected: false, photos: [], paragraphs: [], pages: [] }));
      return cur;
    };
    const go = (to: Place) => {
      // A part the report gives only a condition for: that is what there is to compare.
      if (tag && !cur) here().paragraphs.push(paragraph(`Condition: ${tag}.`, "overview"));
      cur = null;
      tag = "";
      place = to;
    };
    const inArea = (title: string, level?: string): Place => ({ title, ...(area && !band && area !== title ? { parent: area } : {}), ...(level ? { level } : {}) });
    const defects = new Set<number>();
    let room = "";

    items.forEach((it, i) => {
      if (it.kind === "heading") {
        area = headingText(insp.sectionHeadings, it.slot, it.text).trim();
        room = "";
        const to = publicAssets || !isCaps(it.text) || it.text === (band || group) ? null : { group: area, band: band || group };
        // (What stood under the heading before this one is finished in its own group.)
        go(to ? { title: area, ...(floor ? { level: floor } : {}) } : inArea(area, floor));
        if (to) ({ group, band } = to);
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
        } else if (room && (FLOOR_NAME.test(it.text) || (under && SAYS_FLOOR.test(it.text)))) go({ ...inArea(room, it.text), levelBelow: true });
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
    if (slug(s).startsWith("pool") && printsAgreement(profile) && printsPoolSpaDisclaimer(wording.poolSpaDisclaimer, s.answers)) {
      made[made.length - 1]?.paragraphs.push(paragraph(POOL_SPA_DISCLAIMER_TITLE, "info"), paragraph(POOL_SPA_DISCLAIMER_NOV2026, "info"));
    }
    const general = piece.generalPhotos?.filter((url) => s.photos.includes(url)) ?? unplacedPhotos(s);
    if (general.length && made.length > 1) {
      made.push({ id: newId(), group, ...(band ? { band } : {}), title: area && !band ? `${area}: general photographs` : "General photographs", notInspected: false, photos: general.map(photoOf), paragraphs: [], pages: [] });
    } else if (general.length) (made[0] ?? here()).photos.push(...general.map(photoOf));

    const [first] = made;
    const last = out[out.length - 1];
    if (piece.showHeading === false && first && last && last.title === first.title && groupOf(last) === groupOf(first) && last.parent === first.parent) {
      // Its own photos stay with its words: the section's are those of the piece before.
      (first.paragraphs[0] ?? last).photos.unshift(...first.photos);
      last.paragraphs.push(...first.paragraphs);
      made.shift();
    }
    // The app's own section, for the ones outside (a room's is found by its name on the server).
    out.push(...made.map((m) => ({ ...m, ...(bandOf(m) === "EXTERNAL" ? { app: { key: slug(s) } } : {}) })));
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
  ...sections.filter((s) => bandOf(s) !== "INTERNAL" && !isNotes(s)),
  ...sections.filter((s) => bandOf(s) === "INTERNAL"),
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
  let sections = [...sectionsOf(insp, !!earlier), ...notesOf(insp)];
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
    const about = insp.sections.find((s) => slug(s).startsWith("description"));
    const d = descriptionWords(insp, about?.reportText ?? "");
    const said = (texts: string[]) => texts.map((t) => plainText(t).trim()).filter(Boolean).join("\n\n");
    const overview = said([...d.paras, d.printed("property", d.propertyNote)]);
    const areas = d.printed("scope", d.scope) ? (d.areas ?? []).map((a, i) => `${i + 1}. ${a}`) : [];
    const scope = said([d.printed("works", d.works), d.printed("scope", d.scope), ...areas, d.printed("notApplicable", d.notApplicable)]);
    const sketch = reportProfileOf(insp.type, insp.propertyType).propertyType === "public_assets" ? about?.answers?.siteSketch : undefined;
    const kept = new Set(about ? withExcludedPhotosRemoved(about).photos.map(photoKey) : []);
    const siteImages = (Array.isArray(sketch) ? sketch : []).filter((url): url is string => typeof url === "string" && kept.has(photoKey(url))).map(photoOf);
    Object.assign(meta, { ...(overview ? { descriptionOverview: overview } : {}), ...(scope ? { scope } : {}), ...(siteImages.length ? { siteImages } : {}) });
  }
  const said = (v: string | undefined) => (v && v !== "—" ? v : null);
  return {
    originalJobNo: said(header.ourReference), originalDateText: said(header.inspectionDate), originalInspector: said(header.inspector),
    client: said(header.clientName), address: said(header.property), owner: said(header.propertyOwner), meta, sections,
  };
}
