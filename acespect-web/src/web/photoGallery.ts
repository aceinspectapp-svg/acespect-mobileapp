/**
 * "Photos from this inspection": every photo already taken in an inspection, by section -- what the phone's photo picker offers, so a
 * reviewer can put a photo taken for one question (or section) into another without uploading it again.
 *
 * Also how the section's own photo list follows the Field Data card: the report prints an answer's photos only when the section lists
 * them (reportParts.ts `markedPhotos`), so a photo put into an answer there -- uploaded, or picked from this gallery -- joins the list.
 * Pure functions; tested in tests/photo-gallery.test.mjs.
 */
import type { FormSection } from "./mockData";
import { answerPhotoKeys, answerPhotoUrls, photoKey } from "./reportParts";

export interface PhotoSource {
  sectionId: string;
  /** The section's name, as the review page lists it ("Kitchen", "Driveway"). */
  name: string;
  photos: string[];
}

/** One section's photos: its own list, its defects' photos and its answers' photos, each once (by address, without the query). */
export function sectionPhotos(section: Pick<FormSection, "photos" | "damages" | "answers">): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (url: string) => {
    if (seen.has(photoKey(url))) return;
    seen.add(photoKey(url));
    out.push(url);
  };
  section.photos.forEach(add);
  section.damages.forEach((d) => d.photos.forEach(add));
  answerPhotoUrls(section.answers).forEach(add);
  return out;
}

/** Every section that has photos, `firstId`'s first (the section being reviewed), then the rest in the inspection's order. */
export function inspectionPhotoSources(sections: FormSection[], firstId?: string): PhotoSource[] {
  const all = sections.map((s) => ({ sectionId: s.id, name: s.name, photos: sectionPhotos(s) })).filter((g) => g.photos.length > 0);
  const first = all.filter((g) => g.sectionId === firstId);
  return [...first, ...all.filter((g) => g.sectionId !== firstId)];
}

/**
 * The section's photo list after the Field Data card's answers are saved as `next`, or undefined when it does not change:
 * a photo now in the answers that the list does not have is added at its end; a photo taken out of the answers that another
 * section lists too (one picked from this gallery) leaves the list again. The section's own photos stay listed when taken out of an
 * answer -- the inspector's photos are only ever left out of the report, never removed.
 */
export function photosAfterAnswers(section: Pick<FormSection, "id" | "photos" | "answers" | "damages">, next: unknown, others: Pick<FormSection, "id" | "photos">[]): string[] | undefined {
  const listed = new Set(section.photos.map(photoKey));
  const nowUrls = answerPhotoUrls(next);
  const now = new Set(nowUrls.map(photoKey));
  const added = nowUrls.filter((u) => !listed.has(photoKey(u)));
  const elsewhere = new Set(others.filter((o) => o.id !== section.id).flatMap((o) => o.photos.map(photoKey)));
  const ofDefects = new Set(section.damages.flatMap((d) => d.photos.map(photoKey)));
  const gone = [...answerPhotoKeys(section.answers)].filter((k) => !now.has(k) && elsewhere.has(k) && !ofDefects.has(k) && listed.has(k));
  if (added.length === 0 && gone.length === 0) return undefined;
  const drop = new Set(gone);
  return [...section.photos.filter((u) => !drop.has(photoKey(u))), ...added];
}
