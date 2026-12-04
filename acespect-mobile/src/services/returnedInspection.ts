import { Directory, File, Paths } from 'expo-file-system';
import { mediaUri } from '../config/api';
import type { DraftSnapshot } from './offlineStorage';
import { getReturnedForEdit } from './inspectionApi';
import { photosOf, snapshotFromReturned, withLocalPhotos } from '../utils/returnedDraft';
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
  const inspection = await getReturnedForEdit(id);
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
  recordEvent('returned.opened', { inspectionId: id, jobNo: inspection.jobNo ?? undefined, message: 'Returned inspection opened on the phone for changes', metadata: { photos: photos.size, sections: inspection.sections.length } });
  return snapshotFromReturned(withLocalPhotos(inspection, localById));
}
