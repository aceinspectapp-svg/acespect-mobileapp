/**
 * The pure parts of deleting an inspection's photos and restoring them: a section without some photos, and the photos put back into it.
 * No database here, so each can be tested on its own (deletedPhotos.test.ts); deletedPhotos.service.ts does the saving.
 */
import { canonical } from '../inspections/sectionMerge';
import { photoIdsIn, removeMediaIds } from './photoEdit';

/** Everything of a section that holds photo links (`photoMeta` is kept by photo id). */
export interface SectionPhotos {
  answers: unknown;
  fields: unknown;
  reportText: string;
  photos: unknown;
  excludedPhotoUrls: unknown;
  photoMeta: unknown;
  textEdits: unknown;
  damages: { photos: unknown; excludedPhotoUrls: unknown }[];
}

/** The section without these photos, everywhere they were used. */
export function sectionWithout(s: SectionPhotos, gone: Iterable<string>): SectionPhotos {
  const ids = new Set(gone);
  const { photoMeta, textEdits, ...linked } = s;
  return { ...removeMediaIds(linked, ids), photoMeta: metaWithout(photoMeta, ids), textEdits: editsWithout(textEdits, ids) };
}

function metaWithout(meta: unknown, ids: Set<string>): unknown {
  if (!meta || typeof meta !== 'object') return meta;
  return Object.fromEntries(Object.entries(meta).filter(([id]) => !ids.has(id.toLowerCase())));
}

/**
 * A paragraph the reviewer added after a line of photos stays after that line. When the whole line goes, it is named after a line that is
 * never there, so it prints at the end of the section: an empty name would mean the very start.
 */
function editsWithout(edits: unknown, ids: Set<string>): unknown {
  const out = removeMediaIds(edits, ids) as { added?: { after?: string }[] } | null;
  const before = (edits as { added?: { after?: string }[] } | null)?.added;
  if (!out || out === edits || !Array.isArray(out.added) || !Array.isArray(before)) return out;
  return { ...out, added: out.added.map((a, i) => (a.after === '' && before[i]?.after ? { ...a, after: 'PHOTOS::' } : a)) };
}

const same = (a: SectionPhotos, b: SectionPhotos): boolean => JSON.stringify(canonical(a) ?? null) === JSON.stringify(canonical(b) ?? null);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
/** The photos the section itself shows: its own, its answers' and its defects' (not those only listed as left out or removed). */
const shownIn = (s: SectionPhotos): Set<string> => photoIdsIn([s.photos, s.answers, s.damages.map((d) => d.photos)]);

/**
 * The section with the photos `back` in it again. `before` is how it was when they were deleted, `now` how it is, `deleted` every photo of
 * the inspection that stays deleted. A section nobody changed since gets them back exactly where they were (`exact`). In one that was
 * changed that place may be gone, so they join the section's own photos, at the end -- still left out of the report if they were.
 */
export function putBack(before: SectionPhotos, now: SectionPhotos, back: Set<string>, deleted: Set<string>): { next: SectionPhotos; exact: boolean } {
  const whole = sectionWithout(before, deleted);
  // The comparison reads a defect without photos as none, so their number is compared as well.
  if (whole.damages.length === now.damages.length && same(sectionWithout(whole, back), sectionWithout(now, back))) return { next: whole, exact: true };
  const already = shownIn(now);
  const ids = [...shownIn(whole)].filter((id) => back.has(id) && !already.has(id));
  const leftOut = photoIdsIn([whole.excludedPhotoUrls, whole.damages.map((d) => d.excludedPhotoUrls)]);
  const link = (id: string) => `/api/v1/media/${id}`;
  const sizes = Object.entries((whole.photoMeta ?? {}) as Record<string, unknown>).filter(([id]) => ids.includes(id.toLowerCase()));
  return {
    exact: false,
    next: {
      ...now,
      photos: [...strings(now.photos), ...ids.map(link)],
      excludedPhotoUrls: [...strings(now.excludedPhotoUrls), ...ids.filter((id) => leftOut.has(id)).map(link)],
      photoMeta: { ...((now.photoMeta ?? {}) as Record<string, unknown>), ...Object.fromEntries(sizes) },
    },
  };
}

/**
 * The kept copy of a section from a LATER deletion, once photos deleted before it are back: it has them too, so restoring the later one does
 * not take them out again. `between` is what was deleted from `before` up to that later deletion. Unchanged when the section was edited
 * between the two.
 */
export function laterCopy(before: SectionPhotos, later: SectionPhotos, between: Set<string>, back: Set<string>): SectionPhotos {
  if (!same(sectionWithout(later, back), sectionWithout(before, [...between, ...back]))) return later;
  return sectionWithout(before, [...between].filter((id) => !back.has(id)));
}

// ---- a Post-dilapidation original made from this inspection (BaselineReport.sections) ---------------------------------------------------

interface OriginalPhoto { id: string }
interface OriginalSection { id: string; photos: OriginalPhoto[]; paragraphs: { id: string; photos: OriginalPhoto[] }[] }

export const originalPhotoCount = (sections: unknown): number =>
  (sections as OriginalSection[]).reduce((n, s) => n + s.photos.length + s.paragraphs.reduce((m, p) => m + p.photos.length, 0), 0);

/** The original with the photos `back` in the lists they were taken from, each at its old place. A paragraph the office has removed since is passed over. */
export function putBackInOriginal(before: unknown, now: unknown, back: Set<string>): unknown {
  const into = (list: OriginalPhoto[], was: OriginalPhoto[] = []): OriginalPhoto[] => {
    const out = [...list];
    was.forEach((p, i) => {
      if (back.has(p.id) && !out.some((x) => x.id === p.id)) out.splice(Math.min(i, out.length), 0, p);
    });
    return out;
  };
  return (now as OriginalSection[]).map((s) => {
    const was = (before as OriginalSection[]).find((o) => o.id === s.id);
    return { ...s, photos: into(s.photos, was?.photos), paragraphs: s.paragraphs.map((p) => ({ ...p, photos: into(p.photos, was?.paragraphs.find((o) => o.id === p.id)?.photos) })) };
  });
}
