import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { withoutDeletedPhotos } from '../../lib/deletedPhotos';
import { SubmitSectionInput } from './inspections.schemas';
import { sectionCreateData } from './sectionCreateData';

/**
 * Keep the review on resubmit.
 *
 * Every way the inspector saves an inspection (the phone's background save of one section, the phone's final submit, the web inspector
 * editor) used to delete the sections and write them again, so a returned inspection came back with every section PENDING and the
 * reviewer's comments, text edits, excluded photos and photo notes gone. Now each incoming section is matched to the stored one by its key
 * and compared by CONTENT -- the inspector's answers and photos:
 *
 *  - unchanged: the stored section is left as it is (its review, its report text -- which may be the reviewer's wording -- and its id);
 *    only its name, order, icon and completion are refreshed;
 *  - changed: the inspector's new content replaces the old, the section goes back to PENDING and is marked "changed in round N"; the
 *    reviewer's comment and text edits stay on it (editable), what the reviewer had is kept in `previousReview`, and excluded photos /
 *    photo notes are kept for the photos that are still there;
 *  - new: added, marked "new in round N" (when the inspection has been reviewed before);
 *  - removed (full saves only): deleted, so it can never reach a report, and noted in the inspection's history.
 *
 * The round is inspections.returnCount: 0 until the first return, so a first draft is never marked.
 */

// ---- what counts as the section's content --------------------------------------------------------------------------------------------

/** One of this backend's photo links, relative or absolute, signed or not. */
const MEDIA_RE = /^(?:https?:\/\/[^/\s]+)?\/api\/v1\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\?\S*)?$/i;

/** Things that are not the inspector's content: worked out from the answers, or set by the reviewer. */
const DERIVED_FIELD_KEYS = new Set(['reportTextOverride']);

/**
 * The comparable form of a value: object keys in order; null, undefined, "", [] and {} all mean "no answer" and are left out; text is
 * trimmed; a photo link becomes its photo id (a signed link and the plain one are the same photo). Array positions are kept (order matters).
 */
export function canonical(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') {
    const t = value.trim();
    if (!t) return undefined;
    const m = MEDIA_RE.exec(t);
    return m ? `media:${m[1]!.toLowerCase()}` : t;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    const items = value.map((v) => canonical(v) ?? null);
    return items.some((v) => v !== null) ? items : undefined;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      const v = canonical((value as Record<string, unknown>)[k]);
      if (v !== undefined) out[k] = v;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return undefined;
}

export interface ContentLike {
  answers?: unknown;
  fields?: unknown;
  photos?: unknown;
  damages?: { type?: unknown; location?: unknown; direction?: unknown; widthMm?: unknown; lengthMm?: unknown; notes?: unknown; photos?: unknown; order?: unknown }[] | null;
}

const zeroless = (n: unknown) => (typeof n === 'number' && n !== 0 ? n : undefined);

/**
 * What the inspector put in the section. With an answer tree (every template section), that tree and the section's photos ARE the content:
 * the report fields, report text and defect list are worked out from the answers (and the apps and the web editor each work them out a
 * little differently), so they are left out. A section with no answer tree (an old one) is compared by its fields and defect list instead.
 */
export function sectionContent(s: ContentLike): unknown {
  const answers = canonical(s.answers);
  const photos = canonical(s.photos);
  if (answers !== undefined || (s.answers !== null && s.answers !== undefined && typeof s.answers === 'object')) {
    return { a: answers ?? {}, p: photos ?? [] };
  }
  const fields = s.fields && typeof s.fields === 'object' ? Object.fromEntries(Object.entries(s.fields as Record<string, unknown>).filter(([k]) => !DERIVED_FIELD_KEYS.has(k))) : {};
  const damages = [...(s.damages ?? [])]
    .map((d, i) => ({ d, i }))
    .sort((x, y) => (Number(x.d.order) || 0) - (Number(y.d.order) || 0) || x.i - y.i)
    .map(({ d }) => canonical({ type: d.type, location: d.location, direction: d.direction, widthMm: zeroless(d.widthMm), lengthMm: zeroless(d.lengthMm), notes: d.notes, photos: d.photos }) ?? {});
  return { f: canonical(fields) ?? {}, p: photos ?? [], d: damages };
}

/** A short, stable hash of the section's content (see sectionContent). Two saves of the same answers and photos give the same value. */
export function sectionFingerprint(s: ContentLike): string {
  return createHash('sha256').update(JSON.stringify(sectionContent(s))).digest('hex');
}

// ---- the review a section carries ------------------------------------------------------------------------------------------------------

export interface StoredSection extends ContentLike {
  id: string;
  key: string;
  name: string;
  order: number;
  reviewStatus: 'PENDING' | 'APPROVED' | 'REVISION_REQUESTED';
  reviewComment: string;
  reportText: string;
  textEdits: unknown;
  excludedPhotoUrls: unknown;
  photoMeta: unknown;
  changedInRound: number | null;
  previousReview: unknown;
  damages: (NonNullable<ContentLike['damages']>[number] & { excludedPhotoUrls?: unknown })[];
}

const nonEmpty = (v: unknown) => canonical(v) !== undefined;

/** Has a reviewer done anything to this section? (Only then is there something to keep.) */
export function hasReview(s: Pick<StoredSection, 'reviewStatus' | 'reviewComment' | 'textEdits' | 'excludedPhotoUrls' | 'photoMeta' | 'fields' | 'damages'>): boolean {
  return (
    s.reviewStatus !== 'PENDING' ||
    !!s.reviewComment?.trim() ||
    nonEmpty(s.textEdits) ||
    nonEmpty(s.excludedPhotoUrls) ||
    nonEmpty(s.photoMeta) ||
    (!!s.fields && typeof s.fields === 'object' && (s.fields as Record<string, unknown>).reportTextOverride === true) ||
    (s.damages ?? []).some((d) => nonEmpty(d.excludedPhotoUrls))
  );
}

/** Every photo id the section's content points at (answers, photos, defects). */
export function photoIdsIn(s: ContentLike): Set<string> {
  const ids = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === 'string') {
      const m = MEDIA_RE.exec(v.trim());
      if (m) ids.add(m[1]!.toLowerCase());
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk([s.answers, s.photos, (s.damages ?? []).map((d) => d.photos)]);
  return ids;
}

const idOf = (url: unknown) => (typeof url === 'string' ? MEDIA_RE.exec(url.trim())?.[1]?.toLowerCase() ?? null : null);

/** The reviewer's photo choices that still apply: exclusions and notes for photos the section still has. */
export function keptPhotoChoices(old: Pick<StoredSection, 'excludedPhotoUrls' | 'photoMeta'>, still: Set<string>): { excludedPhotoUrls: string[]; photoMeta: Record<string, unknown> } {
  const excluded = (Array.isArray(old.excludedPhotoUrls) ? old.excludedPhotoUrls : []).filter((u): u is string => typeof u === 'string' && !!idOf(u) && still.has(idOf(u)!));
  const meta = old.photoMeta && typeof old.photoMeta === 'object' ? (old.photoMeta as Record<string, unknown>) : {};
  return { excludedPhotoUrls: excluded, photoMeta: Object.fromEntries(Object.entries(meta).filter(([k]) => still.has(k.toLowerCase()))) };
}

// ---- the plan --------------------------------------------------------------------------------------------------------------------------

export type MergeStep =
  | { kind: 'create'; incoming: SubmitSectionInput; mark: boolean }
  | { kind: 'keep'; stored: StoredSection; incoming: SubmitSectionInput; refreshContent: boolean }
  | { kind: 'change'; stored: StoredSection; incoming: SubmitSectionInput; snapshot: boolean }
  | { kind: 'remove'; stored: StoredSection; record: boolean };

/**
 * What to do with each section. `round` is the inspection's returnCount; `full` is true when the incoming list is the whole inspection
 * (phone submit, web editor), so a stored section missing from it was removed. Pure: tested directly in sectionMerge.test.ts.
 */
export function planMerge(stored: StoredSection[], incoming: SubmitSectionInput[], round: number, full: boolean): MergeStep[] {
  const steps: MergeStep[] = [];
  const byKey = new Map<string, StoredSection>();
  const duplicates: StoredSection[] = [];
  for (const s of [...stored].sort((a, b) => a.order - b.order)) {
    if (byKey.has(s.key)) duplicates.push(s); // an old double save left the same section twice: keep the first, drop the rest
    else byKey.set(s.key, s);
  }
  const seen = new Set<string>();
  for (const inc of incoming) {
    if (seen.has(inc.key)) continue; // the same key twice in one payload: the first wins
    seen.add(inc.key);
    const old = byKey.get(inc.key);
    if (!old) {
      steps.push({ kind: 'create', incoming: inc, mark: round > 0 });
    } else if (sectionFingerprint(old) === sectionFingerprint(inc)) {
      // Nothing of the reviewer's on it (a first draft, or a section nobody has reviewed yet): take the incoming report text etc. as before.
      steps.push({ kind: 'keep', stored: old, incoming: inc, refreshContent: !hasReview(old) });
    } else {
      // The first change in this round keeps what the reviewer had; a later save in the same round must not overwrite that with a half-way version.
      steps.push({ kind: 'change', stored: old, incoming: inc, snapshot: round > 0 && old.changedInRound !== round && hasReview(old) });
    }
  }
  for (const d of duplicates) steps.push({ kind: 'remove', stored: d, record: false });
  if (full) for (const [key, old] of byKey) if (!seen.has(key)) steps.push({ kind: 'remove', stored: old, record: round > 0 });
  return steps;
}

// ---- applying it -----------------------------------------------------------------------------------------------------------------------

export interface MergeResult {
  /** The inspection's review round (returnCount) when this was saved; 0 = never returned. */
  round: number;
  created: { key: string; name: string }[];
  changed: { key: string; name: string }[];
  kept: { key: string; name: string }[];
  removed: { key: string; name: string; reviewStatus: string }[];
}

const STORED_SELECT = {
  id: true, key: true, name: true, order: true, reviewStatus: true, reviewComment: true, reportText: true, textEdits: true, excludedPhotoUrls: true,
  photoMeta: true, changedInRound: true, previousReview: true, answers: true, fields: true, photos: true,
  damages: { select: { type: true, location: true, direction: true, widthMm: true, lengthMm: true, notes: true, photos: true, order: true, excludedPhotoUrls: true }, orderBy: { order: 'asc' as const } },
} as const;

/**
 * Write the sections `sent` into the inspection inside `tx`, keeping the review where nothing changed. The caller holds the inspection
 * row lock (SELECT ... FOR UPDATE), so two saves of the same inspection take turns.
 */
export async function mergeSections(tx: Prisma.TransactionClient, inspectionId: string, sent: SubmitSectionInput[], opts: { full: boolean; actorId: string }): Promise<MergeResult> {
  const incoming = await withoutDeletedPhotos(tx, sent);
  const insp = await tx.inspection.findUniqueOrThrow({ where: { id: inspectionId }, select: { returnCount: true } });
  const round = insp.returnCount ?? 0;
  const stored = (await tx.section.findMany({ where: { inspectionId }, select: STORED_SELECT })) as unknown as StoredSection[];
  const result: MergeResult = { round, created: [], changed: [], kept: [], removed: [] };
  const now = new Date();

  for (const step of planMerge(stored, incoming, round, opts.full)) {
    if (step.kind === 'create') {
      await tx.section.create({ data: { ...sectionCreateData(step.incoming), inspectionId, ...(step.mark ? { changedInRound: round, changedById: opts.actorId } : {}) } });
      if (step.mark) await tx.inspectionHistory.create({ data: { inspectionId, round, kind: 'SECTION_ADDED', actorId: opts.actorId, changes: { key: step.incoming.key, name: step.incoming.name } } });
      result.created.push({ key: step.incoming.key, name: step.incoming.name });
    } else if (step.kind === 'keep') {
      const inc = step.incoming;
      const base = { name: inc.name, icon: inc.icon, order: inc.order, status: sectionCreateData(inc).status, pendingPhotos: inc.pendingPhotos ?? 0 };
      if (step.refreshContent) {
        const { damages, key: _k, ...content } = sectionCreateData(inc);
        await tx.damage.deleteMany({ where: { sectionId: step.stored.id } });
        await tx.section.update({ where: { id: step.stored.id }, data: { ...content, damages } });
      } else {
        await tx.section.update({ where: { id: step.stored.id }, data: base });
      }
      result.kept.push({ key: inc.key, name: inc.name });
    } else if (step.kind === 'change') {
      const { stored: old, incoming: inc } = step;
      const { damages, key: _k, ...content } = sectionCreateData(inc);
      const still = photoIdsIn(inc);
      const choices = keptPhotoChoices(old, still);
      // A defect photo the reviewer left out stays left out, wherever it now sits.
      const excludedDefectPhotos = new Set((old.damages ?? []).flatMap((d) => (Array.isArray(d.excludedPhotoUrls) ? d.excludedPhotoUrls : []).map(idOf)).filter((x): x is string => !!x && still.has(x)));
      const newDamages = damages.create.map((d) => {
        const photos = Array.isArray(d.photos) ? (d.photos as unknown[]) : [];
        const excluded = photos.filter((u) => excludedDefectPhotos.has(idOf(u) ?? ''));
        return excluded.length ? { ...d, excludedPhotoUrls: excluded as Prisma.InputJsonValue } : d;
      });
      await tx.damage.deleteMany({ where: { sectionId: old.id } });
      await tx.section.update({
        where: { id: old.id },
        data: {
          ...content,
          ...(inc.answers ? {} : { answers: Prisma.DbNull }),
          damages: { create: newDamages },
          reviewStatus: 'PENDING',
          excludedPhotoUrls: choices.excludedPhotoUrls as Prisma.InputJsonValue,
          photoMeta: choices.photoMeta as Prisma.InputJsonValue,
          // The reviewer's comment and text edits stay on the section, editable (not cleared).
          ...(round > 0 ? { changedInRound: round, changedById: opts.actorId } : {}),
          ...(step.snapshot
            ? { previousReview: { round, reviewStatus: old.reviewStatus, reviewComment: old.reviewComment, reportText: old.reportText, textEdits: (old.textEdits ?? {}) as Prisma.InputJsonValue, at: now.toISOString() } }
            : {}),
        },
      });
      result.changed.push({ key: inc.key, name: inc.name });
    } else {
      await tx.section.delete({ where: { id: step.stored.id } });
      if (step.record) {
        result.removed.push({ key: step.stored.key, name: step.stored.name, reviewStatus: step.stored.reviewStatus });
        await tx.inspectionHistory.create({
          data: { inspectionId, round, kind: 'SECTION_REMOVED', actorId: opts.actorId, changes: { key: step.stored.key, name: step.stored.name, reviewStatus: step.stored.reviewStatus, reviewComment: step.stored.reviewComment } },
        });
      }
    }
  }
  return result;
}
