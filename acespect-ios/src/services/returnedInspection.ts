import { Directory, File, Paths } from 'expo-file-system';
import { mediaUri } from '../config/api';
import type { DraftSnapshot } from './offlineStorage';
import { getForContinue, getReturnedForEdit, type ReturnedInspectionFull } from './inspectionApi';
import { allHeld, keepOlderCopy, setKnownSaveNumber } from './serverCopy';
import { loadDraft, listDrafts, saveDraft } from './drafts';
import { forgetDraft, unsentPartOf } from './liveSync';
import { loadOriginal, prefetchOriginalPhotos } from './postDilap';
import { photosOf, snapshotFromReturned, withLocalPhotos, withStartDate } from '../utils/returnedDraft';
import { rememberUploadedPhotos } from './syncManager';
import { recordEvent } from './auditEvents';

/**
 * Opening an inspection the reviewer sent back ("Returned to you") so it can be corrected on this phone, exactly as if it had never left:
 *
 *  1. The server sends the whole inspection, with its photo links signed long enough to download them.
 *  2. Every photo is downloaded into the same folder the camera saves into, and each answer / photo list is pointed at the local file, so the
 *     section screens show and edit them like any photo taken on this phone.
 *  3. Each downloaded file is remembered as already uploaded under its server link (rememberUploadedPhotos): nothing is sent twice, and the
 *     background saver and the final submit swap the file back for that link. Photos taken now are numbered after the last existing one.
 *  4. The result is a normal draft snapshot (DraftSnapshot) whose id is the server inspection's own id, so saving and submitting complete
 *     that same record. Submitting it then works as for any inspection: it is checked on the dashboard and sent for review, and goes back
 *     to the same reviewer.
 */

const PHOTO_DIR = 'inspection-photos';
export class PhotoDownloadFailed extends Error {
  constructor(public readonly failed: number, public readonly total: number) {
    super(`${failed} of ${total} photo${total === 1 ? '' : 's'} could not be downloaded. Check the connection and try again.`);
    this.name = 'PhotoDownloadFailed';
  }
}

/**
 * Fetches a returned inspection and downloads its photos (`onProgress(done, total)` as they arrive). Throws PhotoDownloadFailed when any
 * photo could not be downloaded, so the inspector never edits an inspection with photos missing from the phone (that would drop them on
 * submit). Photos already on the phone from an earlier attempt are not downloaded again.
 */
export async function openReturnedInspection(id: string, onProgress?: (done: number, total: number) => void): Promise<DraftSnapshot> {
  return openServerCopy(await getReturnedForEdit(id), onProgress);
}

/**
 * Continue on this phone with an unfinished inspection from the server (started or carried on on another phone, or on the web): the latest
 * copy is downloaded, photos included, exactly as a returned one is. A copy of it already on this phone that the server has moved past is
 * kept beside it, read-only (services/serverCopy.ts) -- never overwritten. Switching between phones any number of times works the same
 * way each time: the phone continues from whatever the server holds now.
 */
export async function continueInspection(id: string, onProgress?: (done: number, total: number) => void): Promise<DraftSnapshot> {
  const inspection = await getForContinue(id);
  await keepLocalCopiesOf(id);
  const snapshot = await openServerCopy(inspection, onProgress);
  // A job from an original report: the original (and its photos) is fetched now, while there is signal.
  if (inspection.baselineReportId) void loadOriginal(id).then(({ original }) => prefetchOriginalPhotos(original)).catch(() => undefined);
  return snapshot;
}

/** Copies of this server inspection already on the phone (same id, or picked up as this assigned job) are moved aside, kept read-only. */
export async function keepLocalCopiesOf(id: string): Promise<void> {
  const held = await allHeld();
  for (const d of await listDrafts().catch(() => [])) {
    if (d.draftId !== id && d.assignmentId !== id) continue;
    if (held[d.draftId]?.keptAside) continue; // already set aside
    const snap = await loadDraft(d.draftId).catch(() => null);
    await keepOlderCopy(d.draftId, held[d.draftId]?.unsent ?? (await unsentPartOf(d.draftId, snap)));
    forgetDraft(d.draftId); // what it had waiting is listed on the kept copy; nothing of it is sent
  }
}

async function openServerCopy(inspection: ReturnedInspectionFull, onProgress?: (done: number, total: number) => void): Promise<DraftSnapshot> {
  const id = inspection.id;
  const photos = photosOf(inspection);
  const dir = new Directory(Paths.document, PHOTO_DIR);
  if (!dir.exists) dir.create({ intermediates: true });

  const localById = new Map<string, string>();
  const entries: { uri: string; url: string; sectionKey: string; inspectionId: string; jobNo?: string }[] = [];
  let done = 0;
  let failed = 0;
  onProgress?.(0, photos.size);
  const queue = [...photos.entries()];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [photoId, { link, sectionKey }] = next;
      const dest = new File(dir, `returned-${photoId}.jpg`);
      try {
        if (!dest.exists || dest.size === 0) {
          if (dest.exists) dest.delete();
          await File.downloadFileAsync(mediaUri(link), dest);
        }
        localById.set(photoId, dest.uri);
        entries.push({ uri: dest.uri, url: `/api/v1/media/${photoId}`, sectionKey, inspectionId: id, ...(inspection.jobNo ? { jobNo: inspection.jobNo } : {}) });
      } catch {
        failed++;
      }
      done++;
      onProgress?.(done, photos.size);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, photos.size)) }, worker));
  if (failed > 0) {
    recordEvent('returned.download_failed', { inspectionId: id, jobNo: inspection.jobNo ?? undefined, severity: 'warning', message: `${failed} of ${photos.size} photos could not be downloaded`, metadata: { failed, total: photos.size } });
    throw new PhotoDownloadFailed(failed, photos.size);
  }
  rememberUploadedPhotos(entries);
  // This phone's saves are now based on this copy.
  await setKnownSaveNumber(id, inspection.saveNumber);
  if (!inspection.returnedAt) {
    recordEvent('inspection.continued', { inspectionId: id, jobNo: inspection.jobNo ?? undefined, message: 'Unfinished inspection continued on this phone from the server copy', metadata: { photos: photos.size, sections: inspection.sections.length, saveNumber: inspection.saveNumber } });
    return snapshotFromReturned(withStartDate(withLocalPhotos(inspection, localById)));
  }
  recordEvent('returned.opened', { inspectionId: id, jobNo: inspection.jobNo ?? undefined, message: 'Returned inspection opened on the phone for changes', metadata: { photos: photos.size, sections: inspection.sections.length } });
  return snapshotFromReturned(withLocalPhotos(inspection, localById));
}

/**
 * Continue: closes the copy of this inspection open on the phone (if any; it is kept), downloads the server's, and saves it on the phone,
 * ready to open. Throws PhotoDownloadFailed when a photo could not be downloaded, or the server's error (409: no longer unfinished).
 */
export async function continueOnThisPhone(
  draft: { getTop: () => { draftId: string; assignmentId?: string }; closeCurrent: () => Promise<void> },
  id: string,
  onProgress?: (done: number, total: number) => void,
): Promise<DraftSnapshot> {
  const top = draft.getTop();
  if (top.draftId === id || top.assignmentId === id) await draft.closeCurrent();
  const snapshot = await continueInspection(id, onProgress);
  await saveDraft(snapshot);
  return snapshot;
}
