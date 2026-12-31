/**
 * Sections an inspection should have but does not: never opened on the phone, so nothing was saved for them, or stored with nothing in
 * them. An inspection holds only the sections that were saved, so without this list a section nobody opened is invisible everywhere (job
 * V260731, Dec 2026, went for review with no Internal, Roof or Notes).
 *
 * The expected list is the one a new inspection of the same report type starts with (constants/sectionLayout.ts); for a post-dilapidation
 * made from an original report, that original's own sections, as the phone lists them (postDilapGroups in acespect-mobile).
 * Custom sections and sections of an older form are never "missing", and never hide one that is.
 */
import type { FormSection, Inspection } from "./mockData";
import type { InspectionOriginal } from "./postDilapApi";
import { INSPECTION_TYPES, PROPERTY_TYPES, TEMPLATABLE_SECTIONS } from "./constants/inspectionData";
import { CONSTRUCTION_STAGES, CONSTRUCTION_STAGE_BY_ID, sectionsForNewInspection, type SeedSection } from "./constants/sectionLayout";
import { onlyPrinted, originalSectionName, POST_DILAP_PREFIX } from "./postdilap/wording";
import { toSlug } from "./wording/profile";

type Listed = Pick<Inspection, "type" | "propertyType" | "sections" | "baselineReportId">;
type Original = Pick<InspectionOriginal, "sections">;

const plain = (s: string | undefined) => (s ?? "").trim().toLowerCase();

/** Anything answered in it, at any depth: text, a number, a tick, a photo. */
function hasContent(v: unknown): boolean {
  if (typeof v === "string") return v.trim() !== "";
  if (typeof v === "number" || v === true) return true;
  if (Array.isArray(v)) return v.some(hasContent);
  return !!v && typeof v === "object" && Object.values(v).some(hasContent);
}

/** Whether the inspector did anything in the section. One the app saved as complete counts even with nothing in it: it was opened and finished. */
export function isStarted(s: Pick<FormSection, "status" | "answers" | "fields" | "reportText" | "photos" | "damages" | "pendingPhotos">): boolean {
  if (s.status === "complete" || (s.photos ?? []).length > 0 || (s.damages ?? []).length > 0 || (s.pendingPhotos ?? 0) > 0) return true;
  // With the answers stored, only they count: the report fields and text are made from them and can hold standard words. Older inspections have no answers.
  return s.answers ? hasContent(s.answers) : hasContent(s.fields) || hasContent(s.reportText);
}

/** The Construction Stage of an inspection: recorded in Job Information, or else the stage its own sections belong to. */
function stageIdOf(sections: Listed["sections"]): string | undefined {
  const recorded = sections.find((s) => s.key === "job-info")?.answers?.constructionStage;
  if (typeof recorded === "string" && CONSTRUCTION_STAGE_BY_ID[recorded]) return recorded;
  const keys = new Set(sections.map((s) => s.key));
  return CONSTRUCTION_STAGES.find((stage) => stage.sections.some((s) => keys.has(s.id)))?.id;
}

/**
 * The sections this inspection should have, in order. Empty for a type or property the app does not know (an old record): nothing can be
 * said about those. `original` is the original report of a post-dilapidation; without it only the sections every such job has are listed.
 */
export function expectedSections(inspection: Listed, original?: Original | null): SeedSection[] {
  const type = toSlug(inspection.type ?? "");
  const property = toSlug(inspection.propertyType ?? "");
  if (inspection.baselineReportId) {
    const base = (key: string) => TEMPLATABLE_SECTIONS.find((s) => s.key === key)!;
    return [
      base("job-info"),
      { ...base("description"), key: `${POST_DILAP_PREFIX}description` },
      ...(original?.sections ?? []).filter((s) => !onlyPrinted(s)).map((s) => ({ key: `${POST_DILAP_PREFIX}${s.id}`, name: originalSectionName(s), icon: "📄" })),
      base("notes"),
    ];
  }
  if (!INSPECTION_TYPES.some((t) => t.id === type) || !PROPERTY_TYPES.some((p) => p.id === property)) return [];
  return sectionsForNewInspection(type, property, type === "construction_stage" ? stageIdOf(inspection.sections) : undefined);
}

/** The section in the inspection that `e` stands for. Records from before sections had keys are matched by their name. */
const storedFor = (e: SeedSection, sections: FormSection[]) =>
  sections.find((s) => s.key === e.key) ?? sections.find((s) => !s.key && (s.id === e.key || plain(s.name) === plain(e.name)));

const notStarted = (e: SeedSection): FormSection => ({
  id: e.key, key: e.key, name: e.name, icon: e.icon, status: "pending", reviewStatus: "pending", reviewComment: "", reportText: "", fields: {}, damages: [], photos: [],
});

/**
 * The inspection's sections as the inspector should see them: the stored ones in their own order, with each expected one that is not
 * stored put in its place (after the section it follows on the phone's list). `stored` is false for those: nothing is saved for them
 * until something is answered.
 */
export function sectionsWithMissing(inspection: Listed, original?: Original | null): { section: FormSection; stored: boolean }[] {
  const list = inspection.sections.map((section) => ({ section, stored: true }));
  let at = 0;
  for (const e of expectedSections(inspection, original)) {
    const stored = storedFor(e, inspection.sections);
    if (!stored) list.splice(at, 0, { section: notStarted(e), stored: false });
    at = stored ? list.findIndex((x) => x.section === stored) + 1 : at + 1;
  }
  return list;
}

/** The expected sections with nothing in them, in order. */
export function missingSections(inspection: Listed, original?: Original | null): SeedSection[] {
  return expectedSections(inspection, original).flatMap((e) => {
    const s = storedFor(e, inspection.sections);
    return s && isStarted(s) ? [] : [{ ...e, key: s ? s.key || s.id : e.key }];
  });
}
