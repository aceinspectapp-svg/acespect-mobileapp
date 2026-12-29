import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from './apiClient';
import { isWithOtherInspector, WITH_OTHER_INSPECTOR_MESSAGE } from '../utils/withOtherInspector';
import type { DraftSection } from '../context/InspectionDraftContext';
import type { AnswerTree } from '../components/inspection/fieldRenderers/types';
import type { DraftSnapshot } from './offlineStorage';
import { onConnectionBack, photoFileGone, resolveSectionForServer, resumePhotoBackup, setPhotoBackupHeldCheck, uploadedUrl } from './syncManager';
import { buildPayloadFromSnapshot } from './draftPayload';
import { loadDraft } from './drafts';
import { isMine, subscribeCurrentUser } from './owner';
import { reportProblem } from './problemReport';
import { recordEvent } from './auditEvents';
import { allHeld, heldCopy, heldText, isHeldNow, isStaleCopy, markHeld, setKnownSaveNumber, setUnsentDescriber, staleDetails, stampFor, type UnsentPart } from './serverCopy';

/**
 * Keeps the server holding every inspection while the inspector works. Each time a section is saved on the phone it is sent to the server
 * in the background, so the server already has everything up to the last saved section: if the phone is lost, or the final submit fails,
 * nothing is gone. The final submit then just completes the same server record.
 *
 * What makes it reliable:
 * - The list of sections still to send is kept on the phone (offline:livesync:pending:v1), so it survives the app being closed or the
 *   phone restarting, and is sent at the next start.
 * - It works for every unfinished inspection on the phone, not only the open one: opening another inspection no longer drops the list.
 * - Text before photos: a section is first sent with the photos already on the server, saying how many are still to come
 *   (`pendingPhotos`), so the server never treats it as complete without them. Its photos go next, then the section once more. One photo
 *   that keeps failing never holds up the text of this or any other section.
 * - It sends at once when the app goes to the background, and when the connection comes back (not only after the next retry gap).
 * - It only sends the signed-in inspector's own inspections (services/owner.ts).
 * - Each save says which copy it is based on (services/serverCopy.ts). A copy the server has moved past (the inspector carried on on
 *   another device) is never sent: it is held on the phone, read-only, with what it never sent listed by section.
 *
 * Nothing here ever blocks the inspector: a failed save is retried quietly (with growing gaps) and the final submit sends the whole
 * inspection regardless. The status below is what the sections screen shows for the open inspection.
 */
// 'stopped': the server will never take this inspection from this phone again (passed to another inspector); lastError says why.
export type LiveSyncState = 'idle' | 'saving' | 'saved' | 'waiting' | 'stopped';
export interface LiveSyncStatus { state: LiveSyncState; savedSections: number; lastError?: string }

interface DraftAccess {
  /** The open draft as it is in memory now (the saved copy can be a moment behind). */
  snapshot: () => DraftSnapshot;
}

const PENDING_KEY = 'offline:livesync:pending:v1';

let access: DraftAccess | null = null;
/** Draft id -> section keys still to send. Mirrored on the phone. */
const pending: Record<string, string[]> = {};
let loaded: Promise<void> | null = null;
/** `${draftId}|${key}` -> what the server last received of it, with all of its photos. */
const sent = new Map<string, string>();
/** `${draftId}|${key}` -> the copy last sent while photos were still to come. */
const sentText = new Map<string, string>();
/** `${draftId}|${key}` -> why the server refused it as invalid: not retried until that section is saved again. */
const refused = new Map<string, string>();
/** Drafts the server will never take from this phone again, and why. */
const stopped = new Map<string, string>();
let running = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;
let lastError: string | undefined;
let status: LiveSyncStatus = { state: 'idle', savedSections: 0 };
const listeners = new Set<(s: LiveSyncStatus) => void>();
const id2 = (draftId: string, key: string) => `${draftId}|${key}`;

function openDraftId(): string | undefined {
  return access?.snapshot().top.draftId;
}

/** What the sections screen shows: about the open inspection. */
function refreshStatus(): void {
  const open = openDraftId();
  const waiting = open ? (pending[open] ?? []).filter((k) => !refused.has(id2(open, k))) : [];
  const savedSections = open ? [...sent.keys()].filter((k) => k.startsWith(`${open}|`)).length : 0;
  const refusedHere = open ? [...refused].filter(([k]) => k.startsWith(`${open}|`)) : [];
  let next: LiveSyncStatus;
  if (open && stopped.has(open)) next = { state: 'stopped', savedSections, lastError: stopped.get(open) };
  else if (waiting.length > 0 && lastError && !running) next = { state: 'waiting', savedSections, lastError };
  else if (waiting.length > 0) next = { state: 'saving', savedSections };
  else if (refusedHere.length > 0) next = { state: 'waiting', savedSections, lastError: `${refusedHere.length} section(s) could not be backed up: ${refusedHere[0]![1]}` };
  else next = { state: savedSections > 0 ? 'saved' : 'idle', savedSections };
  if (JSON.stringify(next) === JSON.stringify(status)) return;
  status = next;
  listeners.forEach((l) => l(status));
}
export const getLiveSyncStatus = (): LiveSyncStatus => status;
export function subscribeLiveSync(l: (s: LiveSyncStatus) => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** The draft the saver reads from. Called by the draft provider. */
export function attachDraft(a: DraftAccess | null): void {
  access = a;
  refreshStatus();
}

// ───────────────────────── The list of sections still to send, kept on the phone ─────────────────────────

function load(): Promise<void> {
  if (!loaded) {
    loaded = (async () => {
      try {
        const raw = await AsyncStorage.getItem(PENDING_KEY);
        const saved = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
        // Anything added in memory before the list was read is kept as well.
        for (const [d, keys] of Object.entries(saved)) pending[d] = [...new Set([...(keys ?? []), ...(pending[d] ?? [])])];
      } catch {
        /* unreadable: start from what is in memory */
      }
    })();
  }
  return loaded;
}

let writing: Promise<void> = Promise.resolve();
function persist(): Promise<void> {
  const copy = JSON.stringify(Object.fromEntries(Object.entries(pending).filter(([, k]) => k.length > 0)));
  writing = writing.then(() => AsyncStorage.setItem(PENDING_KEY, copy)).catch(() => undefined);
  return writing;
}

function addPending(draftId: string, key: string): void {
  const keys = pending[draftId] ?? [];
  if (!keys.includes(key)) pending[draftId] = [...keys, key];
}
function dropPending(draftId: string, key: string): void {
  const keys = (pending[draftId] ?? []).filter((k) => k !== key);
  if (keys.length) pending[draftId] = keys;
  else delete pending[draftId];
}

/** Starts the saver: carries on with what was still waiting when the app was last closed, and sends again when the connection is back. */
let started = false;
export function initLiveSync(): void {
  if (started) return;
  started = true;
  setUnsentDescriber((draftId) => unsentPartOf(draftId));
  setPhotoBackupHeldCheck(() => { const d = openDraftId(); return !!d && isHeldNow(d); });
  void allHeld().catch(() => undefined); // read once, so the check above knows at once
  onConnectionBack(() => sendNow());
  // Someone signed in: send what is waiting for them.
  subscribeCurrentUser((who) => { if (who) sendNow(); else refreshStatus(); });
  void load().then(() => { refreshStatus(); sendNow(); });
}

/** A held copy was let go (the server copy is unchanged after all): send what it has waiting. */
export function heldReleased(draftId: string): void {
  stopped.delete(draftId);
  sendNow();
  resumePhotoBackup();
}

/** A section was saved on the phone: send it to the server soon. */
export function scheduleSectionSync(key: string, draftId = openDraftId()): void {
  if (!draftId) return;
  refused.delete(id2(draftId, key));
  addPending(draftId, key);
  void load().then(persist);
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void run(), 1500);
  refreshStatus();
}

/** Send what is waiting now, not after the usual short wait or the retry gap (the app went to the background, the connection is back). */
export function sendNow(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  void run();
}

/**
 * A draft has left the phone's list (discarded, or submitted in full): nothing more is sent for it. The final submit sends the whole
 * inspection, so nothing is lost by forgetting its sections here.
 */
export function forgetDraft(draftId: string): void {
  delete pending[draftId];
  for (const m of [sent, sentText, refused]) for (const k of [...m.keys()]) if (k.startsWith(`${draftId}|`)) m.delete(k);
  stopped.delete(draftId);
  void load().then(persist);
  refreshStatus();
}

/** Opening another inspection no longer drops anything waiting to be sent: this only refreshes the status shown. */
export function resetLiveSync(): void {
  refreshStatus();
}

/** Resolves once no save is on its way to the server (at most a minute): a discard waits for this before asking the server to remove it. */
export async function liveSyncIdle(maxMs = 60_000): Promise<void> {
  const until = Date.now() + maxMs;
  while (running && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
}

/** Sections of each draft still to be sent, by draft id. */
export async function unsentSections(): Promise<Record<string, number>> {
  await load();
  const out: Record<string, number> = {};
  for (const [d, keys] of Object.entries(pending)) if (keys.length) out[d] = keys.length;
  return out;
}

/** What this phone has not sent of a draft, by section, and how many of its photos are not on the server. */
export async function unsentPartOf(draftId: string, snapshot?: DraftSnapshot | null): Promise<UnsentPart> {
  await load();
  const snap = snapshot ?? (await snapshotOf(draftId));
  const keys = pending[draftId] ?? [];
  const sections = keys.map((key) => ({ key, name: snap?.sections?.[key]?.name ?? key }));
  let photos = 0;
  if (snap) for (const s of buildPayloadFromSnapshot(snap, (u) => u).sections) for (const u of localPhotos(s)) if (!uploadedUrl(u) && !photoFileGone(u)) photos += 1;
  return { sections, photos };
}

/** Marks every saved section that still holds an unsent photo as waiting, so its photos are sent too (before signing out). */
export async function queueSectionsWithUnsentPhotos(snapshot: DraftSnapshot): Promise<void> {
  await load();
  for (const s of buildPayloadFromSnapshot(snapshot, (u) => u).sections) {
    if (localPhotos(s).some((u) => !uploadedUrl(u) && !photoFileGone(u))) addPending(snapshot.top.draftId, s.key);
  }
  await persist();
}

/**
 * Sends everything waiting for the signed-in inspector. Resolves true when it is all on the server, false when a save failed or `maxMs`
 * passed. Used before signing out.
 */
export async function sendAllNow(maxMs: number): Promise<boolean> {
  await load();
  const until = Date.now() + maxMs;
  lastError = undefined;
  sendNow();
  for (;;) {
    await new Promise((r) => setTimeout(r, 100));
    if (running) { if (Date.now() >= until) return false; continue; }
    if ((await ownWaiting()) === 0) return true;
    if (lastError || Date.now() >= until) return false;
    if (!timer) sendNow();
  }
}

async function ownWaiting(): Promise<number> {
  let n = 0;
  for (const [d, keys] of Object.entries(pending)) {
    const snap = await snapshotOf(d);
    if (snap && isMine(snap.top.ownerId) && !(await heldCopy(d))) n += keys.filter((k) => !refused.has(id2(d, k))).length;
  }
  return n;
}

// ───────────────────────── Sending ─────────────────────────

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const isLocal = (u: string) => u.startsWith('file:');
type Sec = DraftSection & { answers?: unknown };

function localPhotos(section: { answers?: unknown; photos?: string[]; damages?: { photos?: string[] }[] }): string[] {
  const out = new Set<string>();
  for (const m of JSON.stringify([section.answers ?? null, section.photos ?? [], (section.damages ?? []).map((d) => d.photos ?? [])]).matchAll(/"(file:[^"]+)"/g)) out.add(m[1]!);
  return [...out];
}

/** Maps every local photo in a value to its server address, leaving it out of its list when `f` gives null. */
function mapPhotos(v: unknown, f: (s: string) => string | null): unknown {
  if (Array.isArray(v)) return v.flatMap((x) => (typeof x === 'string' && isLocal(x) ? (f(x) === null ? [] : [f(x)!]) : [mapPhotos(x, f)]));
  if (typeof v === 'string') return isLocal(v) ? f(v) ?? '' : v;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, mapPhotos(x, f)]));
  return v;
}

/** The section with only the photos already on the server, and how many are still to come (a file gone from the phone never comes). */
function textOnly(section: Sec): { copy: Sec; waiting: number } {
  let waiting = 0;
  for (const u of localPhotos(section)) if (!uploadedUrl(u) && !photoFileGone(u)) waiting += 1;
  return { copy: mapPhotos(section, (u) => uploadedUrl(u) ?? null) as Sec, waiting };
}

async function snapshotOf(draftId: string): Promise<DraftSnapshot | null> {
  if (access && openDraftId() === draftId) return access.snapshot();
  return loadDraft(draftId).catch(() => null);
}

const sectionOf = (snap: DraftSnapshot, key: string): Sec | undefined =>
  buildPayloadFromSnapshot(snap, (u) => u).sections.find((s) => s.key === key) as Sec | undefined;
const jobNoOf = (snap: DraftSnapshot): string | undefined => str((snap.answers?.['job-info'] as AnswerTree | undefined)?.jobNumber) || undefined;
/** The server row: an assigned job's own id, else the draft's. */
const rowOf = (snap: DraftSnapshot): string => snap.top.assignmentId ?? snap.top.draftId;

function body(snap: DraftSnapshot, section: Sec, pendingPhotos: number) {
  const job = (snap.answers?.['job-info'] ?? {}) as AnswerTree;
  const top = snap.top;
  const jobNo = jobNoOf(snap);
  return {
    inspectionType: top.inspectionType,
    propertyType: top.propertyType,
    ...(jobNo ? { jobNo } : {}),
    ...(str(job.inspectionAddress) ? { address: str(job.inspectionAddress) } : {}),
    ...(str(job.clientName) ? { client: str(job.clientName) } : {}),
    ...(str(job.inspectionDate) ? { date: str(job.inspectionDate) } : {}),
    ...(top.ownerId ? { ownerId: top.ownerId } : {}),
    section: {
      key: section.key, name: section.name, icon: section.icon ?? '', order: section.order, status: section.status ?? 'pending',
      reportText: section.reportText ?? '', fields: section.fields ?? {}, ...(section.answers ? { answers: section.answers } : {}),
      photos: section.photos ?? [],
      damages: (section.damages ?? []).map((d, i) => ({ type: d.type || 'Defect', location: d.location ?? '', direction: d.direction ?? '', widthMm: d.widthMm ?? 0, lengthMm: d.lengthMm ?? 0, notes: d.notes ?? '', photos: d.photos ?? [], order: i })),
      pendingPhotos,
      // Photos deleted on the phone after they were uploaded: the server deletes them before saving the section.
      ...(top.deletedPhotos?.length ? { deletedPhotos: top.deletedPhotos } : {}),
    },
  };
}

/**
 * One save; sorts the answer into done, refused (this section only), final (this whole draft), held (an older copy than the server's: kept
 * on the phone with what it never sent), or a failure to retry later (thrown).
 */
async function put(snap: DraftSnapshot, key: string, payload: object): Promise<'ok' | 'refused' | 'final' | 'held'> {
  const d = snap.top.draftId;
  try {
    const res = await api.put(`/inspections/${rowOf(snap)}/sync`, { ...payload, ...(await stampFor(rowOf(snap))) }, { timeout: 60000 });
    await setKnownSaveNumber(rowOf(snap), (res?.data as { saveNumber?: number } | undefined)?.saveNumber);
    return 'ok';
  } catch (err) {
    const e = err as { response?: { status?: number; data?: { error?: { message?: string; code?: string } } } };
    const st = e.response?.status;
    if (isStaleCopy(err)) {
      await markHeld(d, { reason: 'newer-elsewhere', ...staleDetails(err), rowId: rowOf(snap), unsent: await unsentPartOf(d, snap) });
      const h = await heldCopy(d);
      stopped.set(d, h ? heldText(h) : 'Older copy on this phone.');
      recordEvent('sync.older_copy', { inspectionId: rowOf(snap), severity: 'notice', message: 'Not sent: the server holds a newer copy saved on another device', metadata: { sections: (pending[d] ?? []).length } });
      return 'held';
    }
    if (isWithOtherInspector(err)) { stopped.set(d, WITH_OTHER_INSPECTOR_MESSAGE); return 'final'; }
    // Already sent for review: the server takes no more changes. What this phone never sent is NOT dropped: the copy is held, read-only,
    // with its unsent sections listed, and discarding it says what would be lost (services/serverCopy.ts).
    if (e.response?.data?.error?.code === 'NOT_A_DRAFT') {
      await markHeld(d, { reason: 'sent-for-review', rowId: rowOf(snap), unsent: await unsentPartOf(d, snap) });
      const h = await heldCopy(d);
      stopped.set(d, h ? heldText(h) : 'Already sent for review.');
      recordEvent('sync.not_a_draft', { inspectionId: rowOf(snap), severity: 'warning', message: 'Not sent: the inspection was already sent for review; the phone keeps its copy read-only', metadata: { sections: (pending[d] ?? []).length } });
      return 'held';
    }
    // Not this inspector's: saving more of it can never work.
    if (st === 403) return 'final';
    // The server judged THIS section invalid: skip it, carry on with the others, and say so.
    if (st === 400 || st === 413 || st === 422) { refused.set(id2(d, key), e.response?.data?.error?.message ?? 'refused'); return 'refused'; }
    throw err;
  }
}

async function run(): Promise<void> {
  if (running) { again = true; return; }
  running = true;
  timer = null;
  refreshStatus();
  try {
    await load();
    do {
      again = false;
      // The open inspection first, then the others.
      const open = openDraftId();
      const drafts = Object.keys(pending).sort((a, b) => (a === open ? -1 : b === open ? 1 : 0));
      const needPhotos: [string, string][] = [];
      // 1. Text: every waiting section, with the photos already on the server.
      for (const d of drafts) {
        const snap = await snapshotOf(d);
        if (!snap) { delete pending[d]; await persist(); continue; } // no longer on the phone
        if (!isMine(snap.top.ownerId)) continue; // another inspector's, or nobody signed in: it waits for its inspector
        // Held (older than the server's copy, or this phone was signed out by another): never sent, its list kept as it is.
        const held = await heldCopy(d);
        if (held) { stopped.set(d, heldText(held)); continue; }
        stopped.delete(d);
        for (const key of [...(pending[d] ?? [])]) {
          if (refused.has(id2(d, key))) continue;
          const section = sectionOf(snap, key);
          if (!section) { dropPending(d, key); await persist(); continue; }
          const full = JSON.stringify(section);
          if (sent.get(id2(d, key)) === full) { dropPending(d, key); await persist(); continue; }
          const { copy, waiting } = textOnly(section);
          const text = `${waiting}|${JSON.stringify(copy)}`;
          if (sentText.get(id2(d, key)) !== text) {
            const r = await put(snap, key, body(snap, copy, waiting));
            if (!(d in pending)) break; // discarded while it was on its way: nothing more for it
            if (r === 'held') break;
            if (r === 'final') { delete pending[d]; await persist(); break; }
            if (r === 'refused') continue;
            sentText.set(id2(d, key), text);
          }
          if (waiting === 0) {
            sent.set(id2(d, key), full);
            dropPending(d, key);
            await persist();
          } else needPhotos.push([d, key]);
          refreshStatus();
        }
      }
      // 2. Photos, then the section once more with all of them.
      for (const [d, key] of needPhotos) {
        if (!(pending[d] ?? []).includes(key)) continue;
        const snap = await snapshotOf(d);
        if (!snap || !isMine(snap.top.ownerId) || (await heldCopy(d))) continue;
        const section = sectionOf(snap, key);
        if (!section) continue;
        const full = JSON.stringify(section);
        let resolved: Sec;
        try {
          resolved = await resolveSectionForServer(section, rowOf(snap), jobNoOf(snap));
        } catch (err) {
          // Some photos went up before one failed: the server hears about those now (and how many are still to come), not at the next try.
          const { copy, waiting } = textOnly(section);
          const text = `${waiting}|${JSON.stringify(copy)}`;
          if (d in pending && !(await heldCopy(d)) && sentText.get(id2(d, key)) !== text && (await put(snap, key, body(snap, copy, waiting))) === 'ok') sentText.set(id2(d, key), text);
          throw err;
        }
        if (!(d in pending)) continue;
        const r = await put(snap, key, body(snap, resolved, 0));
        if (r === 'held') continue;
        if (r === 'final') { delete pending[d]; await persist(); continue; }
        if (r === 'refused') continue;
        sent.set(id2(d, key), full);
        sentText.delete(id2(d, key));
        // Changed again while its photos were going up: it stays on the list and goes again.
        const now = await snapshotOf(d);
        if (!now || JSON.stringify(sectionOf(now, key)) === full) dropPending(d, key);
        else again = true;
        await persist();
        refreshStatus();
      }
    } while (again);
    if (failures > 0) recordEvent('sync.recovered', { inspectionId: openDraftId(), message: 'Background saving to the server works again', metadata: { afterFailures: failures } });
    failures = 0;
    lastError = undefined;
  } catch (err) {
    failures += 1;
    const e = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
    lastError = e.response?.data?.error?.message ?? e.message ?? 'not reachable';
    reportProblem('background backup', err, { attempt: failures });
    // Try again quietly: 10 s, 30 s, 1 min, then every 2 minutes; at once when the connection comes back.
    timer = setTimeout(() => void run(), [10_000, 30_000, 60_000][failures - 1] ?? 120_000);
  } finally {
    running = false;
    refreshStatus();
  }
}
