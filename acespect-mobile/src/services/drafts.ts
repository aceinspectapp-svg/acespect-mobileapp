import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import { api } from './apiClient';
import { recordEvent } from './auditEvents';
import { getCurrentUserId, isMine } from './owner';
import { deviceId } from './deviceId';
import type { DraftSnapshot, QueuedSubmission } from './offlineStorage';

/**
 * Unfinished inspections kept on this phone -- any number of them, each on its own, so an inspector can start the next job without
 * finishing or throwing away the one before (the "Unfinished inspections" list on the first screen).
 *
 * Storage (AsyncStorage):
 *   offline:drafts:index:v1      the list: one DraftSummary per draft (what the list shows), newest first
 *   offline:draft:v2:<draftId>   one draft: its answers, sections, photo files, pinned template versions and photo numbers (DraftSnapshot)
 *   offline:drafts:active:v1     the draft open in the form, if any
 *   offline:drafts:discards:v1   discards still to tell the server about (made offline)
 *
 * Before this, the phone held a single draft under offline:draft:current. `migrateDrafts` moves it into the list on the first start of
 * this version -- copied, read back and compared before the old key is removed, so a crash part-way loses nothing and the next start
 * simply finishes the move. Every function here waits for that first.
 *
 * The photo files themselves stay where they are (Documents/inspection-photos, one uniquely named file per photo); each draft only lists
 * its own. Discarding a draft deletes only the files no other draft and no inspection waiting to upload still points at.
 */

const LEGACY_KEY = 'offline:draft:current';
const INDEX_KEY = 'offline:drafts:index:v1';
const ACTIVE_KEY = 'offline:drafts:active:v1';
const DISCARDS_KEY = 'offline:drafts:discards:v1';
const SYNC_QUEUE_KEY = 'offline:sync:queue';
const draftKey = (id: string) => `offline:draft:v2:${id}`;

export interface DraftSummary {
  draftId: string;
  inspectionType: string;
  propertyType: string;
  stage?: string;
  jobNo?: string;
  address?: string;
  /** ISO time of the last change. */
  updatedAt: string;
  /** Photo files this draft holds on the phone. */
  photoCount: number;
  /** Returned by a reviewer (opened from "Returned to you"): its server copy is the reviewer's, never deleted from the phone. */
  returned?: boolean;
  /** Picked up from the assigned list: the server row is the office's, never deleted from the phone. */
  assignmentId?: string;
  /** Made by the office ("New from the office"): the server row is the office's here too. */
  fromOffice?: boolean;
  /** The inspector it belongs to (services/owner.ts): only they see it, open it or send it. */
  ownerId?: string;
}

interface PendingDiscard {
  id: string;
  queuedAt: string;
  attempts: number;
  lastError?: string;
  /** The inspector who discarded it: only sent while they are signed in. */
  ownerId?: string;
  /** Which copy was discarded (services/serverCopy.ts): the server keeps a newer one saved on another device. */
  baseSaveNumber?: number;
}

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

// One change to the list at a time: two quick saves (or a save and a discard) must never write over each other's version of it.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = chain.then(work, work);
  chain = next.catch(() => undefined);
  return next;
}

/** Every local photo file a draft (or any JSON) points at. */
export function localPhotoFiles(value: unknown): Set<string> {
  const out = new Set<string>();
  for (const m of JSON.stringify(value ?? null).matchAll(/"(file:[^"]+)"/g)) out.add(m[1]!);
  return out;
}

/**
 * A saved photo path names the app's data folder as it was when the photo was taken; after an app update the phone can move the app to a
 * new folder while keeping the files. The same file is then found under the folder the app has now (as services/syncManager.ts does).
 */
const OLD_DATA_FOLDER = /^file:\/\/\/(?:private\/)?var\/mobile\/Containers\/Data\/Application\/[0-9A-Fa-f-]{36}\/(.*)$/;
function photoFile(uri: string): File {
  const m = OLD_DATA_FOLDER.exec(uri);
  if (m) {
    try {
      const base = Paths.document.uri.replace(/Documents\/?$/, '');
      if (base !== Paths.document.uri) return new File(`${base}${m[1]}`);
    } catch {
      /* use the path as saved */
    }
  }
  return new File(uri);
}
/** Bytes of a photo file still on the phone, or 0 when it is gone. */
function sizeOnPhone(file: File): number {
  try {
    return file.exists ? file.size ?? 0 : 0;
  } catch {
    return 0;
  }
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** What the list shows for a draft. */
export function summaryOf(snapshot: DraftSnapshot, updatedAt = new Date().toISOString()): DraftSummary {
  const job = (snapshot.answers?.['job-info'] ?? {}) as Record<string, unknown>;
  const t = snapshot.top;
  return {
    draftId: t.draftId,
    inspectionType: t.inspectionType,
    propertyType: t.propertyType,
    ...(t.stage ? { stage: t.stage } : {}),
    ...((text(job.jobNumber) ?? text(t.jobNo)) ? { jobNo: text(job.jobNumber) ?? text(t.jobNo) } : {}),
    ...((text(job.inspectionAddress) ?? text(t.address)) ? { address: text(job.inspectionAddress) ?? text(t.address) } : {}),
    updatedAt,
    photoCount: localPhotoFiles(snapshot).size,
    ...(t.returned ? { returned: true } : {}),
    ...(t.assignmentId ? { assignmentId: t.assignmentId } : {}),
    ...(t.fromOffice ? { fromOffice: true } : {}),
    ...(t.ownerId ? { ownerId: t.ownerId } : {}),
  };
}

/** True when a draft holds anything the inspector entered (an untouched new draft is not worth keeping). */
export function hasWork(snapshot: DraftSnapshot | null | undefined): boolean {
  if (!snapshot) return false;
  if (snapshot.top.returned || snapshot.top.assignmentId) return true;
  return Object.keys(snapshot.sections ?? {}).length > 0 || Object.values(snapshot.answers ?? {}).some((a) => a && Object.keys(a).length > 0) || localPhotoFiles(snapshot.photos).size > 0;
}

// ───────────────────────── Moving the single draft of earlier versions into the list ─────────────────────────

let migration: Promise<void> | null = null;

/** Runs once per app start (and is safe to run again): moves the old single draft into the list. */
export function migrateDrafts(): Promise<void> {
  if (!migration) migration = serial(migrateNow).catch(() => undefined);
  return migration;
}

async function migrateNow(): Promise<void> {
  const raw = await AsyncStorage.getItem(LEGACY_KEY);
  if (!raw) return;
  let legacy: DraftSnapshot;
  try {
    legacy = JSON.parse(raw) as DraftSnapshot;
  } catch {
    return; // unreadable: left exactly where it is
  }
  if (!legacy?.top?.draftId) return;
  const id = legacy.top.draftId;
  // A copy may already be there (the last start stopped part-way): never replace a newer one.
  const index = (await readJson<DraftSummary[]>(INDEX_KEY)) ?? [];
  const existing = await AsyncStorage.getItem(draftKey(id));
  if (!existing) await AsyncStorage.setItem(draftKey(id), raw);
  const check = await AsyncStorage.getItem(draftKey(id));
  if (!check || (!existing && check !== raw)) return; // not safely copied: try again next start, the old key stays
  if (!index.some((e) => e.draftId === id)) await writeJson(INDEX_KEY, [summaryOf(legacy), ...index]);
  if (!(await AsyncStorage.getItem(ACTIVE_KEY))) await AsyncStorage.setItem(ACTIVE_KEY, id);
  const listed = (await readJson<DraftSummary[]>(INDEX_KEY)) ?? [];
  if (!listed.some((e) => e.draftId === id)) return;
  await AsyncStorage.removeItem(LEGACY_KEY);
  recordEvent('draft.migrated', { inspectionId: id, message: 'Unfinished inspection moved to the list of unfinished inspections' });
}

// ───────────────────────── The list ─────────────────────────

/** The signed-in inspector's unfinished inspections, newest first. Another inspector's drafts on this phone are never listed. */
export async function listDrafts(): Promise<DraftSummary[]> {
  return (await listAllDrafts()).filter((d) => isMine(d.ownerId));
}

/** Every draft on this phone, whoever it belongs to. */
async function listAllDrafts(): Promise<DraftSummary[]> {
  await migrateDrafts();
  const index = (await readJson<DraftSummary[]>(INDEX_KEY)) ?? [];
  return [...index].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Drafts and pending discards from before they were tagged with their inspector become the property of the first inspector signed in on
 * this version (the one signed in when the app was updated). Run at every sign-in; once everything is tagged it changes nothing.
 */
export async function claimUntaggedDrafts(userId: string): Promise<number> {
  await migrateDrafts();
  return serial(async () => {
    const index = (await readJson<DraftSummary[]>(INDEX_KEY)) ?? [];
    let claimed = 0;
    for (const e of index) {
      if (e.ownerId) continue;
      const snapshot = await readJson<DraftSnapshot>(draftKey(e.draftId));
      if (snapshot?.top && !snapshot.top.ownerId) {
        snapshot.top = { ...snapshot.top, ownerId: userId };
        await writeJson(draftKey(e.draftId), snapshot);
      }
      e.ownerId = snapshot?.top?.ownerId ?? userId;
      claimed += 1;
    }
    if (claimed) await writeJson(INDEX_KEY, index);
    const discards = (await readJson<PendingDiscard[]>(DISCARDS_KEY)) ?? [];
    if (discards.some((d) => !d.ownerId)) await writeJson(DISCARDS_KEY, discards.map((d) => (d.ownerId ? d : { ...d, ownerId: userId })));
    if (claimed) recordEvent('draft.claimed', { message: `${claimed} unfinished inspection(s) on this phone tagged with the inspector signed in`, metadata: { count: claimed } });
    return claimed;
  });
}

export async function loadDraft(id: string): Promise<DraftSnapshot | null> {
  await migrateDrafts();
  return readJson<DraftSnapshot>(draftKey(id));
}

/** Saves one draft and its line in the list. An untouched new draft is not saved. */
export async function saveDraft(snapshot: DraftSnapshot): Promise<void> {
  await migrateDrafts();
  if (!snapshot?.top?.draftId || !hasWork(snapshot)) return;
  // A draft started before anyone was known to be signed in belongs to whoever is signed in when it is first saved.
  if (!snapshot.top.ownerId && getCurrentUserId()) snapshot = { ...snapshot, top: { ...snapshot.top, ownerId: getCurrentUserId()! } };
  await serial(async () => {
    await writeJson(draftKey(snapshot.top.draftId), snapshot);
    const index = ((await readJson<DraftSummary[]>(INDEX_KEY)) ?? []).filter((e) => e.draftId !== snapshot.top.draftId);
    await writeJson(INDEX_KEY, [summaryOf(snapshot), ...index]);
  });
}

export async function getActiveDraftId(): Promise<string | null> {
  await migrateDrafts();
  return AsyncStorage.getItem(ACTIVE_KEY);
}

export async function setActiveDraftId(id: string | null): Promise<void> {
  await migrateDrafts();
  await serial(() => (id ? AsyncStorage.setItem(ACTIVE_KEY, id) : AsyncStorage.removeItem(ACTIVE_KEY)));
}

/**
 * Takes a draft off the list. Its photo files are deleted only when `deletePhotos` (a discard) and only those no other draft or waiting
 * upload points at -- a submitted draft's files are still needed by its upload, which removes them itself once the server has them.
 */
export async function removeDraft(id: string, opts: { deletePhotos: boolean }): Promise<{ deletedPhotos: number }> {
  await migrateDrafts();
  return serial(async () => {
    const snapshot = await readJson<DraftSnapshot>(draftKey(id));
    const index = ((await readJson<DraftSummary[]>(INDEX_KEY)) ?? []).filter((e) => e.draftId !== id);
    await writeJson(INDEX_KEY, index);
    await AsyncStorage.removeItem(draftKey(id));
    if ((await AsyncStorage.getItem(ACTIVE_KEY)) === id) await AsyncStorage.removeItem(ACTIVE_KEY);
    if (!opts.deletePhotos || !snapshot) return { deletedPhotos: 0 };
    const stillUsed = new Set<string>();
    for (const e of index) for (const f of localPhotoFiles(await readJson<DraftSnapshot>(draftKey(e.draftId)))) stillUsed.add(f);
    for (const f of localPhotoFiles(await readJson<QueuedSubmission[]>(SYNC_QUEUE_KEY))) stillUsed.add(f);
    let deletedPhotos = 0;
    for (const uri of localPhotoFiles(snapshot)) {
      if (stillUsed.has(uri)) continue;
      try {
        const file = photoFile(uri);
        if (sizeOnPhone(file) > 0) {
          file.delete();
          deletedPhotos += 1;
        }
      } catch {
        /* already gone */
      }
    }
    return { deletedPhotos };
  });
}

// ───────────────────────── Space ─────────────────────────

export interface DraftSpace {
  /** Bytes of photo files the drafts hold on the phone. */
  draftBytes: number;
  /** Photo files the drafts hold that are still on the phone. */
  photoCount: number;
  /** Free space on the phone, when the phone says. */
  freeBytes: number | null;
  lowStorage: boolean;
  manyPhotos: boolean;
}

export const LOW_STORAGE_BYTES = 1024 * 1024 * 1024; // under 1 GB free
export const MANY_PHOTOS_BYTES = 1.5 * 1024 * 1024 * 1024; // drafts holding over 1.5 GB of photos

export async function draftSpace(): Promise<DraftSpace> {
  const files = new Set<string>();
  for (const e of await listDrafts()) for (const f of localPhotoFiles(await loadDraft(e.draftId))) files.add(f);
  let draftBytes = 0;
  let onPhone = 0; // a draft can still name a photo whose file is already gone: only files still here count
  for (const uri of files) {
    const bytes = sizeOnPhone(photoFile(uri));
    if (bytes > 0) {
      draftBytes += bytes;
      onPhone += 1;
    }
  }
  let freeBytes: number | null = null;
  try {
    const free = Paths.availableDiskSpace;
    freeBytes = typeof free === 'number' && Number.isFinite(free) ? free : null;
  } catch {
    freeBytes = null;
  }
  return { draftBytes, photoCount: onPhone, freeBytes, lowStorage: freeBytes !== null && freeBytes < LOW_STORAGE_BYTES, manyPhotos: draftBytes > MANY_PHOTOS_BYTES };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

// ───────────────────────── Telling the server about a discard ─────────────────────────

/**
 * The phone's background backup may already have made a DRAFT on the server for an inspection started on this phone. Discarding it here
 * asks the server to remove that copy too (POST /inspections/:id/discard): only an inspection started on the phone, never one returned by a
 * reviewer or assigned by the office. Made offline, the request waits here and is sent once the phone is back online. The server answers
 * 200 when the copy is gone (or was never there) and 409 when it keeps it on purpose; either way, and on 403 / 404, it is done.
 */
export async function queueServerDiscard(id: string, ownerId?: string, baseSaveNumber?: number): Promise<void> {
  const owner = ownerId ?? getCurrentUserId() ?? undefined;
  await serial(async () => {
    const list = (await readJson<PendingDiscard[]>(DISCARDS_KEY)) ?? [];
    if (!list.some((d) => d.id === id)) {
      await writeJson(DISCARDS_KEY, [...list, { id, queuedAt: new Date().toISOString(), attempts: 0, ...(owner ? { ownerId: owner } : {}), ...(baseSaveNumber !== undefined ? { baseSaveNumber } : {}) }]);
    }
  });
}

/** The signed-in inspector's discards still to tell the server about. */
export async function pendingServerDiscards(): Promise<string[]> {
  return ((await readJson<PendingDiscard[]>(DISCARDS_KEY)) ?? []).filter((d) => isMine(d.ownerId)).map((d) => d.id);
}

let sending = false;
export async function processServerDiscards(): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    const list = (await readJson<PendingDiscard[]>(DISCARDS_KEY)) ?? [];
    const done = new Set<string>();
    const failed = new Map<string, string>();
    for (const d of list) {
      if (!isMine(d.ownerId)) continue; // another inspector's, or nobody signed in: waits for its inspector
      try {
        const res = await api.post(
          `/inspections/${encodeURIComponent(d.id)}/discard`,
          { ownerId: d.ownerId, deviceId: await deviceId(), ...(d.baseSaveNumber !== undefined ? { baseSaveNumber: d.baseSaveNumber } : {}) },
          { timeout: 30000 },
        );
        const body = res.data as { discarded?: boolean } | undefined;
        recordEvent('draft.server_discarded', { inspectionId: d.id, message: body?.discarded ? 'Server copy of a discarded inspection removed' : 'Discarded inspection had no server copy' });
        done.add(d.id);
      } catch (err) {
        const e = err as { response?: { status?: number; data?: { error?: { code?: string; message?: string } } }; message?: string };
        const status = e.response?.status;
        if (status === 409 || status === 403 || status === 404) {
          // Kept on purpose (sent for review, returned, assigned, reviewed, carried on on another device ...) or not this inspector's: only
          // the phone copy was removed.
          recordEvent('draft.server_kept', { inspectionId: d.id, severity: 'notice', message: e.response?.data?.error?.message ?? `Server kept it (${status})`, metadata: { code: e.response?.data?.error?.code } });
          done.add(d.id);
        } else {
          failed.set(d.id, e.response?.data?.error?.message ?? e.message ?? 'not reachable');
        }
      }
    }
    if (done.size || failed.size) {
      await serial(async () => {
        const now = (await readJson<PendingDiscard[]>(DISCARDS_KEY)) ?? [];
        await writeJson(
          DISCARDS_KEY,
          now.filter((d) => !done.has(d.id)).map((d) => (failed.has(d.id) ? { ...d, attempts: d.attempts + 1, lastError: failed.get(d.id) } : d)),
        );
      });
    }
  } finally {
    sending = false;
  }
}

/** Whether a draft's server copy may be removed when it is discarded: only one started on this phone. */
export function startedOnPhone(snapshot: Pick<DraftSnapshot, 'top'> | null | undefined): boolean {
  return !!snapshot && !snapshot.top.returned && !snapshot.top.assignmentId && !snapshot.top.baselineInspectionId && !snapshot.top.fromOffice;
}
