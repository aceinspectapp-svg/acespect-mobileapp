import * as Network from 'expo-network';
import { listDrafts, loadDraft, localPhotoFiles, pendingServerDiscards, processServerDiscards } from './drafts';
import { queueSectionsWithUnsentPhotos, sendAllNow, unsentSections } from './liveSync';
import { getQueueSnapshot, photoFileGone, processQueue, uploadedUrl } from './syncManager';
import { recordEvent } from './auditEvents';
import { allHeld } from './serverCopy';

/**
 * What the signed-in inspector has on this phone that the server does not have yet: shown on each unfinished inspection, and checked
 * before signing out. Same file in acespect-mobile and acespect-ios.
 */
export interface DraftUnsent { sections: number; photos: number }
export interface Unsent extends DraftUnsent {
  /** Finished inspections waiting in the upload queue. */
  submissions: number;
  /** Discards the server has not been told about. */
  discards: number;
  /** The phone had no connection, so nothing could be tried. */
  offline?: boolean;
}

/** Sections and photos of each of the signed-in inspector's drafts not on the server yet, by draft id. */
export async function unsentByDraft(): Promise<Record<string, DraftUnsent>> {
  const sections = await unsentSections();
  const out: Record<string, DraftUnsent> = {};
  for (const d of await listDrafts()) {
    const snapshot = await loadDraft(d.draftId).catch(() => null);
    let photos = 0;
    for (const uri of localPhotoFiles(snapshot)) if (!uploadedUrl(uri) && !photoFileGone(uri)) photos += 1;
    out[d.draftId] = { sections: sections[d.draftId] ?? 0, photos };
  }
  return out;
}

export async function unsentTotal(): Promise<Unsent> {
  const total: Unsent = { sections: 0, photos: 0, submissions: 0, discards: 0 };
  // Held copies (older than the server's) can never be sent: they are not "waiting to send".
  const held = await allHeld();
  for (const [draftId, u] of Object.entries(await unsentByDraft())) {
    if (held[draftId]) continue;
    total.sections += u.sections;
    total.photos += u.photos;
  }
  total.submissions = getQueueSnapshot().filter((e) => !e.final).length;
  total.discards = (await pendingServerDiscards()).length;
  return total;
}

export const nothingUnsent = (u: Unsent): boolean => u.sections + u.photos + u.submissions + u.discards === 0;

/** "2 sections, 5 photos and 1 finished inspection" */
export function describeUnsent(u: Unsent): string {
  const n = (count: number, one: string, many = `${one}s`) => (count ? [`${count} ${count === 1 ? one : many}`] : []);
  const parts = [...n(u.sections, 'section'), ...n(u.photos, 'photo'), ...n(u.submissions, 'finished inspection'), ...n(u.discards, 'discarded inspection')];
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

async function online(): Promise<boolean> {
  try {
    const s = await Network.getNetworkStateAsync();
    return (s.isInternetReachable ?? s.isConnected) !== false;
  } catch {
    return true; // cannot tell: try
  }
}

/**
 * Before signing out: sends every section, photo, finished inspection and discard still waiting for the signed-in inspector, for at most
 * `maxMs`, and says what is still not on the server. With no connection it answers at once. Nothing is deleted either way: what is not
 * sent stays on this phone, under its inspector, and is sent the next time they sign in here.
 */
export async function sendEverything(maxMs = 30_000): Promise<Unsent> {
  if (!(await online())) return { ...(await unsentTotal()), offline: true };
  for (const d of await listDrafts()) {
    const snapshot = await loadDraft(d.draftId).catch(() => null);
    if (snapshot) await queueSectionsWithUnsentPhotos(snapshot);
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all([sendAllNow(maxMs), processQueue({ force: true }), processServerDiscards()]),
    new Promise((r) => { timeout = setTimeout(r, maxMs); }),
  ]);
  if (timeout) clearTimeout(timeout);
  const left = await unsentTotal();
  if (!nothingUnsent(left)) recordEvent('signout.unsent', { severity: 'notice', message: `Not sent before signing out: ${describeUnsent(left)}`, metadata: { ...left } });
  return left;
}
