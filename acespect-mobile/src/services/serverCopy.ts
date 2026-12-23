import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { api } from './apiClient';
import { deviceId, resetDeviceId } from './deviceId';
import { listDrafts, loadDraft, removeDraft, saveDraft } from './drafts';
import { isMine } from './owner';
import type { DraftSnapshot } from './offlineStorage';

/**
 * Which copy of each unfinished inspection this phone holds, compared with the server's (Continue on another device).
 *
 * - Every save the server takes raises the inspection's save number. The phone remembers the number of its own copy and sends it with each
 *   save, so the server refuses a save made on top of an older copy (409 STALE_COPY). `deviceId` is this phone's own install id: a save
 *   whose answer was lost and is sent again is this phone's own, not an older copy.
 * - A copy the phone may no longer send is "held": it stays on the phone, read-only, with what it never sent listed by section. It is never
 *   sent and never deleted by itself; the inspector can Continue from the server's newer copy (the old one is kept beside it) or remove it.
 *   Why it is held:
 *     newer-elsewhere  the inspection was saved on another device (or the web) since this copy;
 *     submitted        it was submitted from another device;
 *     discarded        it was discarded on another device;
 *     passed-on        a reviewer passed it to another inspector;
 *     signed-out       this phone was signed out because the inspector signed in on another phone: held until the next sign-in here
 *                      compares it with the server (then it is sent as normal if nothing changed there).
 *     sent-for-review  the server answered NOT_A_DRAFT to a save: the inspection was already sent for review (finalized on the web), so
 *                      it takes no more changes. What this phone never sent is kept and listed, and discarding it warns first.
 *
 * Same file in acespect-mobile and acespect-ios.
 */

const NUMBERS_KEY = 'offline:savenumbers:v1';
const HELD_KEY = 'offline:heldcopies:v1';

export type HeldReason = 'newer-elsewhere' | 'submitted' | 'discarded' | 'passed-on' | 'signed-out' | 'sent-for-review';
export interface UnsentPart { sections: { key: string; name: string }[]; photos: number }
export interface HeldCopy {
  reason: HeldReason;
  /** When it was held. */
  at: string;
  /** The server copy's last save, and where from (for "Saved on another device at 10:42"). */
  lastSavedAt?: string | null;
  lastSavedFrom?: 'phone' | 'web' | 'office';
  /** The server row it is a copy of. */
  rowId?: string;
  /** Moved aside under a new id when the newer copy was downloaded (Continue): it stays as it is from then on. */
  keptAside?: boolean;
  /** What this phone never sent, by section. */
  unsent?: UnsentPart;
}

const read = async <T>(key: string, fallback: T): Promise<T> => {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const write = (key: string, value: unknown) => AsyncStorage.setItem(key, JSON.stringify(value)).catch(() => undefined);

let chain: Promise<unknown> = Promise.resolve();
/** Changes to the stored maps take turns. */
function serial<T>(f: () => Promise<T>): Promise<T> {
  const next = chain.then(f, f);
  chain = next.catch(() => undefined);
  return next;
}

// ───────────────────────── Save numbers ─────────────────────────

/** The save number of the server copy this phone's copy is based on, by server row id; undefined when the server never had it. */
export async function knownSaveNumber(rowId: string): Promise<number | undefined> {
  return (await read<Record<string, number>>(NUMBERS_KEY, {}))[rowId];
}

/** The server confirmed a save (or this phone downloaded that copy): this phone's copy is now based on `n`. */
export function setKnownSaveNumber(rowId: string, n: number | undefined | null): Promise<void> {
  if (typeof n !== 'number') return Promise.resolve();
  return serial(async () => {
    const all = await read<Record<string, number>>(NUMBERS_KEY, {});
    all[rowId] = Math.max(all[rowId] ?? 0, n);
    await write(NUMBERS_KEY, all);
  });
}

/** Sent with every save, submit and discard: which copy it is based on, and from which phone. */
export async function stampFor(rowId: string): Promise<{ baseSaveNumber?: number; deviceId: string }> {
  const n = await knownSaveNumber(rowId);
  return { ...(n !== undefined ? { baseSaveNumber: n } : {}), deviceId: await deviceId() };
}

/** The server row of a draft: an assigned job's own id, else the draft's. */
export { deviceId };

export const rowOf = (snap: Pick<DraftSnapshot, 'top'>): string => snap.top.assignmentId ?? snap.top.draftId;

/** The server answered 409 STALE_COPY: this copy is older than the server's. */
export const isStaleCopy = (err: unknown): boolean =>
  (err as { code?: string })?.code === 'STALE_COPY'
  || (err as { response?: { status?: number; data?: { error?: { code?: string } } } })?.response?.data?.error?.code === 'STALE_COPY';
export const staleDetails = (err: unknown): { lastSavedAt?: string | null; lastSavedFrom?: 'phone' | 'web' | 'office' } =>
  ((err as { response?: { data?: { error?: { details?: { lastSavedAt?: string | null; lastSavedFrom?: 'phone' | 'web' | 'office' } } } } })?.response?.data?.error?.details) ?? {};

// ───────────────────────── Held copies ─────────────────────────

let heldCache: Record<string, HeldCopy> | null = null;
const listeners = new Set<() => void>();
export function subscribeHeld(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
async function heldMap(): Promise<Record<string, HeldCopy>> {
  if (!heldCache) heldCache = await read<Record<string, HeldCopy>>(HELD_KEY, {});
  return heldCache;
}
/** Held copies by draft id. */
export async function allHeld(): Promise<Record<string, HeldCopy>> {
  return { ...(await heldMap()) };
}
export async function heldCopy(draftId: string): Promise<HeldCopy | undefined> {
  return (await heldMap())[draftId];
}
/** Held, as last read (for code that cannot wait: the background saver reads it with `heldCopy` first). */
export const isHeldNow = (draftId: string): boolean => !!heldCache?.[draftId];

export function markHeld(draftId: string, copy: Omit<HeldCopy, 'at'> & { at?: string }): Promise<void> {
  return serial(async () => {
    const all = await heldMap();
    const before = all[draftId];
    // Signed out, then found to be older on the server: the reason changes, what was never sent stays.
    all[draftId] = { ...before, ...copy, unsent: copy.unsent ?? before?.unsent, at: copy.at ?? before?.at ?? new Date().toISOString() };
    await write(HELD_KEY, all);
    listeners.forEach((l) => l());
  });
}

export function releaseHeld(draftId: string): Promise<void> {
  return serial(async () => {
    const all = await heldMap();
    if (!all[draftId]) return;
    delete all[draftId];
    await write(HELD_KEY, all);
    listeners.forEach((l) => l());
  });
}

/** For tests: forget what was read, so the next read is from the phone's storage. */
export function resetServerCopy(): void {
  heldCache = null;
  resetDeviceId();
}

/** What a held copy's line says. */
export function heldText(h: HeldCopy): string {
  const when = h.lastSavedAt ? new Date(h.lastSavedAt).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  const where = h.lastSavedFrom === 'web' ? 'on the web' : h.lastSavedFrom === 'office' ? 'by the office' : 'on another device';
  switch (h.reason) {
    case 'newer-elsewhere': return `Older copy on this phone. A newer copy was saved ${where}${when ? ` at ${when}` : ''}.`;
    case 'submitted': return 'Older copy on this phone. This inspection was already submitted from another device.';
    case 'discarded': return 'Older copy on this phone. This inspection was discarded on another device.';
    case 'passed-on': return 'Older copy on this phone. This inspection was passed to another inspector.';
    case 'sent-for-review': return 'Not sent: this inspection was already sent for review, so the server takes no more changes from this phone. This copy is kept, read-only.';
    case 'signed-out': return 'Not sent: you signed in on another device. It is checked against the server when you sign in here again.';
  }
}

// ───────────────────────── After signing in ─────────────────────────

/** What a draft never sent, by section (services/liveSync.ts gives it at start: it keeps the list of sections still to send). */
let describeUnsent: ((draftId: string) => Promise<UnsentPart>) | null = null;
export function setUnsentDescriber(f: ((draftId: string) => Promise<UnsentPart>) | null): void {
  describeUnsent = f;
}
const unsentOf = async (draftId: string): Promise<UnsentPart | undefined> => (describeUnsent ? describeUnsent(draftId).catch(() => undefined) : undefined);

type ServerState =
  | { state: 'draft'; saveNumber: number; lastSavedAt: string | null; lastSavedFrom: 'phone' | 'web' | 'office'; byThisPhone: boolean; returned: boolean }
  | { state: 'submitted'; submittedAt: string | null }
  | { state: 'passed-on' }
  | { state: 'gone' };

/**
 * After signing in: compares each of the signed-in inspector's unfinished inspections on this phone with the server. A copy still the
 * latest (nothing saved elsewhere since this phone's last save) is sent as normal; one the server has moved past is held read-only.
 * Returns how many are held. Without a connection nothing changes (held ones stay held until it works).
 */
export async function compareWithServer(): Promise<number> {
  const drafts = (await listDrafts()).filter((d) => isMine(d.ownerId));
  if (drafts.length === 0) return 0;
  const rows = new Map<string, string>(); // row id -> draft id
  for (const d of drafts) {
    const h = await heldCopy(d.draftId);
    // Moved aside already (a newer copy was downloaded beside it): it stays as it is.
    if (h?.keptAside) continue;
    rows.set(d.assignmentId ?? d.draftId, d.draftId);
  }
  if (rows.size === 0) return Object.keys(await heldMap()).length;
  const { data } = await api.post<{ states: Record<string, ServerState> }>('/inspections/states', { ids: [...rows.keys()], deviceId: await deviceId() }, { timeout: 20000 });
  for (const [row, draftId] of rows) {
    const s = data?.states?.[row];
    if (!s) continue;
    const known = await knownSaveNumber(row);
    if (s.state === 'draft') {
      if (s.byThisPhone || s.saveNumber <= (known ?? 0)) {
        await releaseHeld(draftId);
        if (s.byThisPhone) await setKnownSaveNumber(row, s.saveNumber);
      } else {
        await markHeld(draftId, { reason: 'newer-elsewhere', lastSavedAt: s.lastSavedAt, lastSavedFrom: s.lastSavedFrom, rowId: row, unsent: await unsentOf(draftId) });
      }
    } else if (s.state === 'submitted') {
      await markHeld(draftId, { reason: 'submitted', rowId: row, unsent: await unsentOf(draftId) });
    } else if (s.state === 'passed-on') {
      await markHeld(draftId, { reason: 'passed-on', rowId: row, unsent: await unsentOf(draftId) });
    } else if ((known ?? 0) > 0) {
      // The server had it once and no longer does: discarded on another device.
      await markHeld(draftId, { reason: 'discarded', rowId: row, unsent: await unsentOf(draftId) });
    } else {
      // Never reached the server: nothing to compare, it is sent as normal.
      await releaseHeld(draftId);
    }
  }
  return Object.keys(await heldMap()).length;
}

/**
 * Before a newer copy is downloaded with the same id: the copy on this phone is moved aside under a new id (still held, still listing what
 * it never sent), so nothing on the phone is overwritten or deleted. Returns the id it was kept under, or null when there was none.
 */
export async function keepOlderCopy(draftId: string, unsent?: UnsentPart): Promise<string | null> {
  const snap = await loadDraft(draftId).catch(() => null);
  if (!snap) return null;
  const before = await heldCopy(draftId);
  const keptId = Crypto.randomUUID();
  await saveDraft({ ...snap, top: { ...snap.top, draftId: keptId } });
  await markHeld(keptId, { ...(before ?? { reason: 'newer-elsewhere' }), rowId: rowOf(snap), keptAside: true, unsent: unsent ?? before?.unsent });
  await releaseHeld(draftId);
  await removeDraft(draftId, { deletePhotos: false });
  return keptId;
}
