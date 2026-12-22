import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';
import type { SubmitPayload } from '../context/InspectionDraftContext';
import { forgetDraft, getLiveSyncStatus, queueSectionsWithUnsentPhotos, sendAllNow, unsentPartOf } from './liveSync';
import { enqueueSubmission, onConnectionBack } from './syncManager';
import { loadDraft, removeDraft } from './drafts';
import { heldCopy, heldText } from './serverCopy';
import { getCurrentUserId, isMine, subscribeCurrentUser } from './owner';
import { recordEvent } from './auditEvents';

/**
 * Submit only after everything is on the server.
 *
 * The phone saves each section to the server as the inspector works (services/liveSync.ts), with its photos. When Submit is pressed while
 * some of that has not reached the server yet, the inspection is NOT submitted straight away:
 *
 * - online: everything still waiting for this inspection is sent first, with progress, and the submit is sent only once the server has
 *   confirmed every section and photo of it;
 * - offline (or the connection drops on the way): the submit is kept on the phone (it survives the app being closed) and is sent by itself
 *   once the phone is back online and the sync of this inspection has finished;
 * - when something cannot be sent, nothing is submitted: the inspector is told how many items failed and can try again.
 *
 * The inspection stays on the phone's list of unfinished inspections until then (closed, marked "will submit after sync"), so its
 * sections can still be sent. Once the server has it all, the submit goes to the usual upload queue (services/syncManager.ts) and the
 * inspection leaves the list, exactly as a submit does today.
 *
 * Same file in acespect-mobile and acespect-ios.
 */

const KEY = 'offline:submitaftersync:v1';

export interface UnsentCount { sections: number; photos: number }

export interface WaitingSubmit {
  draftId: string;
  /** The submit as it was built when Submit was pressed (photos still phone paths: the upload queue swaps in the server's copies). */
  payload: SubmitPayload;
  ownerId?: string;
  queuedAt: string;
  /** waiting: for a connection, or for the sync to finish · sending: the sync is running · failed: something could not be sent. */
  state: 'waiting' | 'sending' | 'failed';
  /** Sections and photos the last attempt could not send. */
  failed?: number;
  lastError?: string;
}

export interface SyncOutcome {
  ok: boolean;
  /** No connection: nothing more can happen now. */
  offline?: boolean;
  /** An older copy than the server's, or already sent for review: never sent from this phone (services/serverCopy.ts). */
  held?: string;
  left: UnsentCount;
  error?: string;
}

export const countOf = (u: UnsentCount): number => u.sections + u.photos;

/** "2 sections, 5 photos" */
export function describeCount(u: UnsentCount): string {
  const n = (c: number, one: string) => `${c} ${one}${c === 1 ? '' : 's'}`;
  return `${n(u.sections, 'section')}, ${n(u.photos, 'photo')}`;
}

/** What of this inspection the server does not have yet: sections still to send, and photos still only on the phone. */
export async function unsentOf(draftId: string): Promise<UnsentCount> {
  const part = await unsentPartOf(draftId);
  return { sections: part.sections.length, photos: part.photos };
}

/**
 * Connected, as the Submit screen judges it: only a phone that reports no connection at all is offline (`isInternetReachable` reads false
 * whenever the system's own check is slow, see ReportSummaryScreen). If the network is really down, the first send fails at once.
 */
async function connected(): Promise<boolean> {
  try {
    return (await Network.getNetworkStateAsync()).isConnected !== false;
  } catch {
    return true;
  }
}

let stallMs = 150_000;
/** For the tests: how long a sync may make no headway before it is given up on. */
export function setStallTimeForTests(ms: number): void {
  stallMs = ms;
}

/**
 * Sends everything still waiting for this inspection and resolves once the server has confirmed all of it (`ok`), or when that cannot
 * happen now: no connection, a section or photo refused or failing, or no headway for a while. `onProgress` hears how many of the items
 * that were waiting are on the server.
 */
export async function syncInspection(draftId: string, onProgress?: (done: number, total: number) => void): Promise<SyncOutcome> {
  const held = await heldCopy(draftId);
  if (held) return { ok: false, held: heldText(held), left: await unsentOf(draftId) };
  if (!(await connected())) return { ok: false, offline: true, left: await unsentOf(draftId) };
  const snapshot = await loadDraft(draftId).catch(() => null);
  if (snapshot) await queueSectionsWithUnsentPhotos(snapshot); // a section whose photos are still on the phone is sent again with them
  const start = await unsentOf(draftId);
  const total = countOf(start);
  onProgress?.(0, total);
  if (total === 0) return { ok: true, left: start };

  let finished = false;
  void sendAllNow(30 * 60_000).finally(() => { finished = true; });
  let left = start;
  let lastMove = Date.now();
  while (!finished) {
    await new Promise((r) => setTimeout(r, 250));
    const now = await unsentOf(draftId);
    if (countOf(now) !== countOf(left)) lastMove = Date.now();
    left = now;
    onProgress?.(Math.max(0, total - countOf(left)), total);
    if (countOf(left) === 0) break; // this inspection is done: another one still sending does not hold it up
    if (Date.now() - lastMove > stallMs) break;
  }
  left = await unsentOf(draftId);
  onProgress?.(Math.max(0, total - countOf(left)), total);
  if (countOf(left) === 0) return { ok: true, left };
  const nowHeld = await heldCopy(draftId);
  if (nowHeld) return { ok: false, held: heldText(nowHeld), left };
  if (!(await connected())) return { ok: false, offline: true, left };
  return { ok: false, left, error: getLiveSyncStatus().lastError ?? 'No answer from the server' };
}

// ───────────────────────── Submits waiting for the sync, kept on the phone ─────────────────────────

let cache: WaitingSubmit[] | null = null;
const listeners = new Set<(list: WaitingSubmit[]) => void>();

async function read(): Promise<WaitingSubmit[]> {
  if (!cache) {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      cache = raw ? (JSON.parse(raw) as WaitingSubmit[]) : [];
    } catch {
      cache = [];
    }
  }
  return cache;
}

async function write(next: WaitingSubmit[]): Promise<void> {
  cache = next;
  await AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => undefined);
  const mine = next.filter((e) => isMine(e.ownerId));
  listeners.forEach((l) => l(mine));
}

async function update(draftId: string, change: Partial<WaitingSubmit>): Promise<void> {
  await write((await read()).map((e) => (e.draftId === draftId ? { ...e, ...change } : e)));
}

/** The signed-in inspector's submits waiting for the sync. */
export async function waitingSubmits(): Promise<WaitingSubmit[]> {
  return (await read()).filter((e) => isMine(e.ownerId));
}

export function subscribeWaitingSubmits(l: (list: WaitingSubmit[]) => void): () => void {
  listeners.add(l);
  void waitingSubmits().then(l);
  return () => { listeners.delete(l); };
}

/** Keeps the submit on the phone, to be sent by itself once the server has the whole inspection. */
export async function queueSubmitAfterSync(draftId: string, payload: SubmitPayload, left: UnsentCount): Promise<void> {
  const ownerId = payload.ownerId ?? getCurrentUserId() ?? undefined;
  const entry: WaitingSubmit = { draftId, payload, ...(ownerId ? { ownerId } : {}), queuedAt: new Date().toISOString(), state: 'waiting' };
  await write([...(await read()).filter((e) => e.draftId !== draftId), entry]);
  recordEvent('submit.queued_after_sync', {
    inspectionId: payload.id ?? draftId, jobNo: payload.jobNo, severity: 'notice',
    message: `Submit kept on the phone until ${describeCount(left)} are on the server`, metadata: { ...left },
  });
}

/** The inspector opened the inspection again, or discarded it: its waiting submit is dropped (they submit again when done). */
export async function cancelSubmitAfterSync(draftId: string): Promise<boolean> {
  const list = await read();
  if (!list.some((e) => e.draftId === draftId)) return false;
  await write(list.filter((e) => e.draftId !== draftId));
  recordEvent('submit.after_sync_cancelled', { inspectionId: draftId, severity: 'notice', message: 'Waiting submit cancelled on the phone' });
  return true;
}

/**
 * The server has every section and photo of the inspection: the submit goes to the usual upload queue now, and the inspection leaves the
 * list of unfinished ones (its photo files stay until the submit has been sent, as for any submit).
 */
export async function handOverSubmit(draftId: string, payload: SubmitPayload, how: 'now' | 'queued'): Promise<void> {
  recordEvent('submit.after_sync_done', { inspectionId: payload.id ?? draftId, jobNo: payload.jobNo, message: 'Everything is on the server: submit sent', metadata: { how } });
  if (how === 'queued') {
    await enqueueSubmission(payload);
    forgetDraft(draftId);
    await removeDraft(draftId, { deletePhotos: false }).catch(() => undefined);
  }
}

let processing = false;
let again = false;

/** Tries every waiting submit of the signed-in inspector: sync, then submit. Called at start, when the connection is back, and by Retry. */
export async function processWaitingSubmits(): Promise<void> {
  if (processing) { again = true; return; }
  processing = true;
  try {
    do {
      again = false;
      for (const entry of await waitingSubmits()) {
        if (!(await connected())) { if (entry.state !== 'waiting') await update(entry.draftId, { state: 'waiting', failed: undefined, lastError: undefined }); continue; }
        if (!(await loadDraft(entry.draftId).catch(() => null))) { await cancelSubmitAfterSync(entry.draftId); continue; } // no longer on the phone
        await update(entry.draftId, { state: 'sending' });
        const outcome = await syncInspection(entry.draftId);
        if (!(await read()).some((e) => e.draftId === entry.draftId)) continue; // cancelled while it was syncing
        if (outcome.ok) {
          await write((await read()).filter((e) => e.draftId !== entry.draftId));
          await handOverSubmit(entry.draftId, entry.payload, 'queued');
        } else if (outcome.offline) {
          await update(entry.draftId, { state: 'waiting', failed: undefined, lastError: undefined });
        } else {
          const failed = countOf(outcome.left);
          await update(entry.draftId, { state: 'failed', failed, lastError: outcome.held ?? outcome.error });
          recordEvent('submit.blocked_unsynced', {
            inspectionId: entry.payload.id ?? entry.draftId, jobNo: entry.payload.jobNo, severity: 'warning',
            message: `Not submitted: ${failed} item${failed === 1 ? '' : 's'} could not be sent`, metadata: { ...outcome.left, reason: outcome.held ? 'held' : 'failed', error: outcome.held ?? outcome.error ?? null },
          });
        }
      }
    } while (again);
  } finally {
    processing = false;
  }
}

/** Retry from the list: tries this one again now. */
export async function retrySubmitAfterSync(draftId: string): Promise<void> {
  await update(draftId, { state: 'waiting', failed: undefined, lastError: undefined });
  await processWaitingSubmits();
}

let started = false;
/** Call once at start (after the sync manager): carries on with submits left waiting when the app was closed. */
export function initSubmitAfterSync(): void {
  if (started) return;
  started = true;
  onConnectionBack(() => void processWaitingSubmits());
  subscribeCurrentUser((who) => { if (who) void processWaitingSubmits(); });
  void processWaitingSubmits();
}
