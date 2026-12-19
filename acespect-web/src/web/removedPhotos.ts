/**
 * Photos a reviewer took out of the inspector's answers in the Field Data card (the × on a photo, or a defect or room deleted with its
 * photos). They leave the report -- the printed report and the photo panel's "Other photos of this section" -- but nothing is deleted:
 * the section's own photo list keeps them, and the section keeps a backup of each one (where it was taken from, and when), so a photo
 * removed by mistake can be restored to the same place.
 *
 * The backup is kept in the section's `fields` under "removedPhotos" (fields already hold the reviewer's own report flags, such as
 * reportTextOverride), so the server needs no change. A removed photo is also left out of the report the usual way (the section's
 * excludedPhotoUrls), which the server keeps when the inspector sends the section again. A photo that is back in the answers (restored,
 * or picked again from "Photos from this inspection") is no longer removed. Pure functions; tested in tests/removed-photos.test.mjs.
 */
import type { AnswerTree } from "./templateFields";
import type { AnswerPath, ToolGroup } from "./photoToolGroups";
import { answerPhotoKeys, answerPhotoUrls, photoKey } from "./reportParts";

export const REMOVED_PHOTOS_KEY = "removedPhotos";

export interface RemovedPhoto {
  /** The photo, as the answers linked it. */
  url: string;
  /** The photo list it was taken out of (its place in the answers); null when it was in no list the form shows. */
  from: AnswerPath | null;
  /** Its position in that list. */
  index: number;
  /** Where it was, named as the photo panel names the place ("Right › Defect 1 › Photographs"); "" when unknown. */
  where: string;
  /** The place's second line: a defect's own name ("near the downpipe"). */
  detail?: string;
  /** When it was removed (an ISO time); "" while the removal is not saved yet. */
  at: string;
  /** True when the reviewer had already left it out of the report before removing it: restored, it stays left out. */
  leftOut?: boolean;
}

/** A removed photo as the review page shows it: `saved` false while the Field Data edit that removed it is not saved yet. */
export interface RemovedNow extends RemovedPhoto {
  saved: boolean;
}

const isPath = (v: unknown): v is AnswerPath => Array.isArray(v) && v.every((p) => typeof p === "string" || typeof p === "number");

/** The section's saved backup of removed photos (an unreadable entry is skipped). */
export function removedPhotosOf(section: { fields?: unknown } | null | undefined): RemovedPhoto[] {
  const fields = section?.fields;
  const list = fields && typeof fields === "object" ? (fields as Record<string, unknown>)[REMOVED_PHOTOS_KEY] : undefined;
  if (!Array.isArray(list)) return [];
  const out: RemovedPhoto[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as Record<string, unknown>;
    if (typeof e.url !== "string" || !e.url || seen.has(photoKey(e.url))) continue;
    seen.add(photoKey(e.url));
    out.push({
      url: e.url,
      from: isPath(e.from) && e.from.length > 0 ? e.from : null,
      index: typeof e.index === "number" && Number.isFinite(e.index) && e.index >= 0 ? Math.floor(e.index) : 0,
      where: typeof e.where === "string" ? e.where : "",
      ...(typeof e.detail === "string" && e.detail ? { detail: e.detail } : {}),
      at: typeof e.at === "string" ? e.at : "",
      ...(e.leftOut === true ? { leftOut: true } : {}),
    });
  }
  return out;
}

/**
 * The photos (by address, without the signed-link query) the report leaves out because the reviewer removed them: the section's backup,
 * without any photo that is in the answers again. `answers` defaults to the section's saved ones.
 */
export function removedPhotoKeys(section: { fields?: unknown; answers?: unknown }, answers: unknown = section.answers): Set<string> {
  const inAnswers = answerPhotoKeys(answers);
  return new Set(removedPhotosOf(section).map((e) => photoKey(e.url)).filter((k) => !inAnswers.has(k)));
}

/** Where each photo of some answers sits, by photo address: the first photo list (in form order) that holds it, and its position there. */
export function photoPlaces(groups: ToolGroup[]): Map<string, Pick<RemovedPhoto, "from" | "index" | "where" | "detail">> {
  const out = new Map<string, Pick<RemovedPhoto, "from" | "index" | "where" | "detail">>();
  for (const g of groups) {
    if (!g.path) continue;
    g.photos.forEach((url, index) => {
      const k = photoKey(url);
      if (!out.has(k)) out.set(k, { from: g.path, index, where: g.title, ...(g.detail ? { detail: g.detail } : {}) });
    });
  }
  return out;
}

/** The photos of `before` that are in none of `after` (as `before` links them, in its order). */
export function photosTakenOut(before: unknown, ...after: unknown[]): string[] {
  const still = after.map(answerPhotoKeys);
  return answerPhotoUrls(before).filter((u) => !still.some((s) => s.has(photoKey(u))));
}

interface Removals {
  /** The photo groups of the saved answers (toolGroups of them): where each removed photo was. */
  savedGroups: ToolGroup[];
  /** The answers as stored. */
  saved: AnswerTree | null | undefined;
  /** The Field Data edits not saved yet (the stored answers when there are none). */
  staged: AnswerTree | null | undefined;
  /** The section's saved backup (removedPhotosOf). */
  removed: RemovedPhoto[];
  /** Photos (by address) the reviewer has put back into the section's own photos, not saved yet. */
  restore?: string[];
}

/**
 * The removed photos as the reviewer has them now: the saved backup (without any photo back in the answers or put back since), then the
 * photos the unsaved Field Data edits take out of the answers.
 */
export function removedNow({ savedGroups, saved, staged, removed, restore = [] }: Removals): RemovedNow[] {
  const inStaged = answerPhotoKeys(staged);
  const back = new Set(restore.map(photoKey));
  const kept: RemovedNow[] = removed.filter((e) => !inStaged.has(photoKey(e.url)) && !back.has(photoKey(e.url))).map((e) => ({ ...e, saved: true }));
  const listed = new Set(kept.map((e) => photoKey(e.url)));
  const places = photoPlaces(savedGroups);
  const pending: RemovedNow[] = photosTakenOut(saved, staged)
    .filter((u) => !listed.has(photoKey(u)) && !back.has(photoKey(u)))
    .map((url) => ({ url, from: null, index: 0, where: "", ...places.get(photoKey(url)), at: "", saved: false }));
  return [...kept, ...pending];
}

/**
 * The removed photos the reviewer has restored in Field Data, not saved yet (back in the answers, or put back into the section's own
 * photos), that Save Changes puts back into the report: until then they still count as left out, so the photo panel is told to show
 * them as in the report. One the reviewer had left out before removing it stays left out, so it is not listed.
 */
export function restoredNow({ staged, removed, restore = [] }: Pick<Removals, "staged" | "removed" | "restore">): string[] {
  const inStaged = answerPhotoKeys(staged);
  const back = new Set(restore.map(photoKey));
  return removed.filter((e) => !e.leftOut && (inStaged.has(photoKey(e.url)) || back.has(photoKey(e.url)))).map((e) => e.url);
}

/**
 * What saving `next` over the stored answers does to the backup and to the photos left out of the report, or null when it changes
 * neither. A photo the save takes out of the answers joins the backup, with the place it was taken from and the time, and is left out;
 * one that is back in `next` (restored, or picked again) leaves the backup, as does one in `restore` (put back into the section's own
 * photos), and is put back into the report -- unless the reviewer had left it out before removing it.
 *
 * `staged` is what tells a removal from a photo-panel move: a photo-panel change saves the unsaved Field Data edits too, and a photo the
 * panel itself takes out of an answer ("Other photos of this section") is still in them, so it is not taken as removed.
 * `leaveOut` false (an approved section, whose left-out photos are locked): the backup alone keeps a removed photo out of the report.
 */
export function removedAfterSave(
  args: Removals & { next: AnswerTree; at: string; excluded: string[]; leaveOut?: boolean },
): { removed: RemovedPhoto[]; excluded: string[] } | null {
  const { savedGroups, saved, staged, removed, restore = [], next, at, excluded, leaveOut = true } = args;
  const inNext = answerPhotoKeys(next);
  const back = new Set(restore.map(photoKey));
  const isBack = (e: RemovedPhoto) => inNext.has(photoKey(e.url)) || back.has(photoKey(e.url));
  const kept = removed.filter((e) => !isBack(e));
  const listed = new Set(kept.map((e) => photoKey(e.url)));
  const out = new Set(excluded.map(photoKey));
  const places = photoPlaces(savedGroups);
  const added: RemovedPhoto[] = photosTakenOut(saved, staged ?? next, next)
    .filter((u) => !listed.has(photoKey(u)) && !back.has(photoKey(u)))
    .map((url) => ({ url, from: null, index: 0, where: "", ...places.get(photoKey(url)), at, ...(out.has(photoKey(url)) ? { leftOut: true } : {}) }));
  if (added.length === 0 && kept.length === removed.length) return null;
  const putBack = new Set(removed.filter((e) => isBack(e) && !e.leftOut).map((e) => photoKey(e.url)));
  const leaving = leaveOut ? added.filter((e) => !e.leftOut).map((e) => e.url) : [];
  return { removed: [...kept, ...added], excluded: [...excluded.filter((u) => !putBack.has(photoKey(u))), ...leaving] };
}

/**
 * Where a removed photo goes back to: the photo list it was taken from, when that place is still there and still named the same (so a
 * photo never lands under a different defect after a list was renumbered); null when it is gone -- the photo then goes back to the
 * section's own photos.
 */
export function restorePlace(entry: Pick<RemovedPhoto, "from" | "where" | "detail">, groups: ToolGroup[]): ToolGroup | null {
  if (!entry.from) return null;
  const id = entry.from.join(".");
  return groups.find((g) => g.path && g.id === id && g.title === entry.where && (g.detail ?? "") === (entry.detail ?? "")) ?? null;
}
