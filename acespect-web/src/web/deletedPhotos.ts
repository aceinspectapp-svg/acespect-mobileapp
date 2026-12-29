/**
 * Deleting an inspection's photos, on the website's side: the question asked first, and the Field Data edits that are not saved yet. The
 * server does the deleting (acespect-backend, modules/web/deletedPhotos.service.ts): a deleted photo leaves every section, the report, the
 * photo downloads and the job's folder, and can be restored from "Deleted photos". Pure functions; tested in tests/deleted-photos.test.mjs.
 */
import type { FormSection } from "./mockData";
import type { PhotoSource } from "./photoGallery";
import { photoKey } from "./reportParts";
import { restorePlace } from "./removedPhotos";
import { toolGroups, withPhotoAdded } from "./photoToolGroups";
import type { AnswerTree, TemplateField } from "./templateFields";

/** A photo in "Deleted photos". `url` is a link of its own, good for looking at it there. */
export interface DeletedPhoto {
  id: string;
  url: string;
  /** The sections it was deleted from. */
  sections: string[];
  at: string;
  by: string | null;
  /** Why, if whoever deleted it said so ("Deleted on the phone" for the inspector's own). */
  reason?: string | null;
}

export const mediaId = (url: string): string => /\/media\/(?:deleted\/)?([0-9a-f-]{36})/i.exec(url)?.[1]?.toLowerCase() ?? "";
export const listed = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** The names of the sections that have any of these photos: a photo is deleted from all of them. */
export const sectionsWith = (sources: PhotoSource[], urls: string[]): string[] => {
  const keys = new Set(urls.map(photoKey));
  return sources.filter((s) => s.photos.some((u) => keys.has(photoKey(u)))).map((s) => s.name);
};

export function deleteQuestion(count: number, sections: string[]): string {
  const [these, they, are, them] = count === 1 ? ["this photo", "It", "is", "it"] : [`these ${count} photos`, "They", "are", "them"];
  return `Delete ${these}? ${they} ${count === 1 ? "leaves" : "leave"} ${sections.length ? `${listed(sections)}, ` : ""}the report, the photo downloads and the job's photo folder. ` +
    `${they} ${are} kept under “Deleted photos” (the Photos button at the top of the page), where you or an admin can restore ${them}. Reports already downloaded still have ${them}.`;
}

/** `value` (a section's answers) without the photos `gone` (ids), wherever they are in it. The same value when it has none of them. */
export function withoutPhotos<T>(value: T, gone: Set<string>): T {
  if (Array.isArray(value)) {
    const next = value.filter((x) => !(typeof x === "string" && gone.has(mediaId(x)))).map((x) => withoutPhotos(x, gone));
    return next.length === value.length && next.every((x, i) => x === value[i]) ? value : (next as T);
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value).map(([k, v]) => [k, withoutPhotos(v, gone)] as const);
    return entries.every(([k, v]) => v === (value as Record<string, unknown>)[k]) ? value : (Object.fromEntries(entries) as T);
  }
  return value;
}

/**
 * Field Data edits not saved yet, after the photos `back` (ids) were restored to their section: with those photos where the section's saved
 * answers have them, or saving the edits would take them out again.
 */
export function withPhotosBack(fields: TemplateField[], edits: AnswerTree, section: Pick<FormSection, "answers" | "photos">, back: Set<string>): AnswerTree {
  let next = edits;
  for (const from of toolGroups(fields, section.answers as AnswerTree | null | undefined, section.photos)) {
    from.photos.forEach((url, index) => {
      if (!from.path || !back.has(mediaId(url))) return;
      const place = restorePlace({ from: from.path, where: from.title, detail: from.detail }, toolGroups(fields, next, section.photos));
      if (place?.path && !place.photos.some((u) => photoKey(u) === photoKey(url))) next = withPhotoAdded(next, place.path, url, index);
    });
  }
  return next;
}
