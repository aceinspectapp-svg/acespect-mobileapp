import { answerStepsOf, addPhotosAt } from '../utils/answerPath';
import { recordEvent } from './auditEvents';
import { loadDraft, saveDraft } from './drafts';
import type { DraftSnapshot } from './offlineStorage';
import { takeInterruptedCapture } from './pendingCapture';
import { savePhotoFile } from './photoFiles';

/**
 * `snapshot` with photos added at a question, numbered after the last one taken. If the question is gone (its defect was deleted) the photo
 * still goes on the section's photo list, so it is never dropped.
 */
export function withRecoveredPhotos(snapshot: DraftSnapshot, path: string[], uris: string[]): DraftSnapshot {
  const [sectionKey = '', ...steps] = answerStepsOf(path);
  const answers = addPhotosAt(snapshot.answers[sectionKey] ?? {}, steps, uris);
  const listKey = [sectionKey, ...steps].join(':');
  const photoNumbers = { ...snapshot.photoNumbers };
  let photoSeq = Math.max(snapshot.photoSeq ?? 0, 0, ...Object.values(photoNumbers));
  for (const uri of uris) photoNumbers[uri] = ++photoSeq;
  return {
    ...snapshot,
    ...(answers ? { answers: { ...snapshot.answers, [sectionKey]: answers } } : {}),
    photos: { ...snapshot.photos, [listKey]: [...(snapshot.photos[listKey] ?? []), ...uris] },
    photoNumbers,
    photoSeq,
  };
}

/**
 * At app start: puts a photo taken while Android had closed the app (services/pendingCapture.ts) into its inspection. `openDraft` gives the
 * inspection when it is already open in memory (then `putBack` takes the result); otherwise the saved draft is updated. Returns what to
 * tell the inspector, or null when there was nothing to recover.
 */
export async function recoverInterruptedCapture(open: {
  openDraft: (draftId: string) => DraftSnapshot | null;
  putBack: (snapshot: DraftSnapshot) => Promise<void>;
}): Promise<string | null> {
  const found = await takeInterruptedCapture().catch(() => null);
  if (!found) return null;
  const { draftId, steps } = found.capture;
  const uris: string[] = [];
  for (const uri of found.uris) {
    try {
      uris.push(await savePhotoFile(uri));
    } catch (err) {
      console.warn('[recoverCapture] failed to save photo', err);
    }
  }
  const saved = await loadDraft(draftId);
  const inMemory = open.openDraft(draftId); // looked at last: it may have been opened while the files were copied
  const snapshot = inMemory ?? saved;
  if (uris.length === 0 || !snapshot) {
    recordEvent('photo.recovery_failed', { inspectionId: draftId, severity: 'warning', message: 'A photo taken while the app was closed could not be recovered' });
    return 'The app was closed while you were taking a photo, and the photo could not be saved. Please take it again.';
  }
  const next = withRecoveredPhotos(snapshot, steps, uris);
  await (inMemory ? open.putBack(next) : saveDraft(next));
  recordEvent('photo.recovered', { inspectionId: draftId, message: `${uris.length} photo(s) taken while the app was closed were recovered`, metadata: { count: uris.length, section: steps[0] } });
  const job = snapshot.answers['job-info']?.jobNumber;
  return `The app was closed while you were taking a photo. The photo is safe: it was added to ${typeof job === 'string' && job.trim() ? `inspection ${job.trim()}` : 'your inspection'}. Open it from Unfinished inspections to carry on.`;
}
