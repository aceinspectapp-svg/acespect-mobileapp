/**
 * The reviewer choosing which of several photos print.
 *
 * The front-of-property photo. The Dilapidation report prints it on its Description page (ReportDescription), the Pre-Purchase Apartment
 * and Commercial reports on their General Description page (PrePurchaseReport). The report has always printed one photo: the first of the
 * Description's front photo question. The reviewer can star photos of that question instead (in the photo panel and its large viewer), up
 * to MAX_FRONT_PHOTOS: the starred ones print, side by side, in the question's order. A starred photo that is left out of the report,
 * removed from the answers (removedPhotos.ts) or moved to another question no longer prints; with none of them left, the report's own pick
 * prints again. A photo left out of the report is never that pick either.
 *
 * The stars are kept in the Description section's `fields` under "frontPhotoPicks" (fields already hold the reviewer's own report state,
 * such as removedPhotos), so the server needs no change: it signs and unsigns photo links inside fields, and moves them when a photo is
 * edited, replaced or deleted.
 *
 * "Keep only selected" (every other section): the photos the reviewer ticked stay in the report and the other photos of the same groups
 * are left out, in one go.
 *
 * Pure functions; tested in tests/photo-choices.test.mjs.
 */
import { photoKey } from "./reportParts";
import { removedPhotoKeys } from "./removedPhotos";
import { reportProfileOf } from "./wording/profile";

export const FRONT_PHOTOS_KEY = "frontPhotoPicks";
export const MAX_FRONT_PHOTOS = 4;

/**
 * The Description answers the front photo comes from, in the order the report looks for them: the Residential form's "Front of property",
 * the Apartment form's "Building & street overview pics", Public Assets' "Site & Assets Overview" sequence, then "Street views"
 * (Commercial, and Pre-Purchase House).
 */
export const FRONT_PHOTO_FIELDS = ["front_elevation", "overviewPhotos", "siteAssetsOverview", "streetViews"] as const;

/** What these functions read of a section. */
export interface ChoiceSection {
  key?: string;
  id?: string;
  answers?: unknown;
  fields?: unknown;
  excludedPhotoUrls?: string[] | null;
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);
/** Each photo once (by its address, ignoring any signing query), in order. */
const unique = (list: string[]): string[] => {
  const seen = new Set<string>();
  return list.filter((u) => {
    const k = photoKey(u);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/** True for the Description & Overview section (its key starts "description"). */
export function isDescriptionSection(s: { key?: string; id?: string } | null | undefined): boolean {
  return !!s && String(s.key ?? s.id ?? "").startsWith("description");
}

/** The front photo question among a Description section's `answers`: the first of FRONT_PHOTO_FIELDS holding a photo; null when none does. */
export function frontPhotoField(answers: unknown): string | null {
  const a = record(answers);
  return FRONT_PHOTO_FIELDS.find((k) => Array.isArray(a[k]) && typeof (a[k] as unknown[])[0] === "string") ?? null;
}

/** The photos of the front photo question, in its order. */
export function frontPhotoList(answers: unknown): string[] {
  const field = frontPhotoField(answers);
  return field ? strings(record(answers)[field]) : [];
}

/** The photos the reviewer starred, as saved (any order: the question's order is the one that prints). */
export function frontPhotoPicks(section: { fields?: unknown } | null | undefined): string[] {
  return strings(record(section?.fields)[FRONT_PHOTOS_KEY]);
}

/** The section's photos that are out of the report, by photo key: left out, or removed from the answers (removedPhotos.ts). */
function outOfReport(section: ChoiceSection): Set<string> {
  return new Set([...(section.excludedPhotoUrls ?? []).map(photoKey), ...removedPhotoKeys(section)]);
}

/**
 * What prints as the front-of-property photo: the starred photos of the front photo question that are still in the report, in the
 * question's order (at most MAX_FRONT_PHOTOS); with none, one photo -- the first of `standard` (the report's own pick: the question's
 * photos when not given) that is not out of the report. Empty when there is nothing to print.
 */
export function frontPhotosToPrint(section: ChoiceSection | null | undefined, standard?: string[]): string[] {
  if (!section) return [];
  const out = outOfReport(section);
  const inReport = (list: string[]) => unique(list).filter((u) => !out.has(photoKey(u)));
  const picks = new Set(frontPhotoPicks(section).map(photoKey));
  if (picks.size) {
    const starred = inReport(frontPhotoList(section.answers)).filter((u) => picks.has(photoKey(u))).slice(0, MAX_FRONT_PHOTOS);
    if (starred.length) return starred;
  }
  return inReport(standard ?? frontPhotoList(section.answers)).slice(0, 1);
}

/**
 * The stars after the reviewer stars (`on`) or unstars `url`, with `answers` as they have them now: the list to save, or why not. A
 * star past MAX_FRONT_PHOTOS of the starred photos still printing is refused. (Starring a photo also puts it back in the report: the
 * caller saves that with the stars.)
 */
export function withFrontPick(section: ChoiceSection, answers: unknown, url: string, on: boolean, page = "Description"): { picks: string[] } | { error: string } {
  const key = photoKey(url);
  const current = frontPhotoPicks(section);
  if (!on) return { picks: current.filter((u) => photoKey(u) !== key) };
  if (current.some((u) => photoKey(u) === key)) return { picks: current };
  const starred = new Set(current.map(photoKey));
  const out = outOfReport({ ...section, answers });
  const printing = unique(frontPhotoList(answers)).filter((u) => starred.has(photoKey(u)) && !out.has(photoKey(u)));
  if (printing.length >= MAX_FRONT_PHOTOS) {
    return { error: `Up to ${MAX_FRONT_PHOTOS} photos print on the ${page} page. Unstar one of them first.` };
  }
  return { picks: [...current, url] };
}

/** The page the front photo prints on, as the reviewer knows it: "General Description" (Pre-Purchase Apartment and Commercial), else "Description". */
export function frontPhotoPage(inspection: { type?: string; propertyType?: string } | null | undefined): string {
  const p = reportProfileOf(inspection?.type ?? "", inspection?.propertyType ?? "");
  return p.inspectionType === "pre_purchase" && (p.propertyType === "apartment" || p.propertyType === "commercial_properties") ? "General Description" : "Description";
}

/**
 * "Keep only selected": in every group holding a selected photo, the selected photos stay in the report (put back when they were left
 * out) and the group's other photos are left out. Groups with no selected photo are not touched. A photo selected anywhere is never left
 * out: the same photo can sit in two groups, and a photo is left out of the whole section. Returns the section's new left-out list,
 * the photos it leaves out and the ones it puts back.
 */
export function keptOnly(
  groups: { id: string; photos: string[] }[],
  selected: { url: string; groupId: string }[],
  excluded: string[],
): { excluded: string[]; leftOut: string[]; putBack: string[] } {
  const keep = new Set(selected.map((s) => photoKey(s.url)));
  const touched = new Set(selected.map((s) => s.groupId));
  const wasOut = new Set(excluded.map(photoKey));
  const leftOut = unique(groups.filter((g) => touched.has(g.id)).flatMap((g) => g.photos)).filter((u) => !keep.has(photoKey(u)) && !wasOut.has(photoKey(u)));
  const putBack = excluded.filter((u) => keep.has(photoKey(u)));
  return { excluded: [...excluded.filter((u) => !keep.has(photoKey(u))), ...leftOut], leftOut, putBack };
}
