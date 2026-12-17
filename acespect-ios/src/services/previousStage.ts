import { Image } from 'react-native';
import { api } from './apiClient';
import { withCache } from './qcCache';
import { mediaUri } from '../config/api';
import type { PreviousStageForInspector, PreviousStageLookup } from '../previousStage/types';

/**
 * Previous stage details (Construction Stage) on the phone: the checked report the office uploaded for this stage.
 *
 * Looked up when the inspection's sections open and again when Previous Defects / Client List of Issues opens, while there is signal;
 * the answer is remembered on the phone (withCache) and the photos are pulled into the image cache, so both are there on site with no
 * signal. The items themselves are copied into the section's answers when it opens (previousStage/logic.ts withReport), so the report
 * never depends on the network afterwards.
 */
const cacheKey = (inspectionId: string, stage: string) => `prevstage.${inspectionId}.${stage}`;

export async function lookupPreviousStage(inspectionId: string, stage: string): Promise<{ data: PreviousStageLookup; stale: boolean }> {
  return withCache(cacheKey(inspectionId, stage), async () => {
    const res = await api.get<PreviousStageLookup>(`/inspections/${inspectionId}/previous-stage`, { params: { stage }, timeout: 30000 });
    return res.data;
  });
}

/** "Is this your job?" Yes links the report to this inspection; No leaves it for the next one. Returns what the phone has now. */
export async function respondPreviousStage(inspectionId: string, stage: string, reportId: string, accept: boolean): Promise<PreviousStageLookup> {
  const res = await api.post<PreviousStageLookup>(`/inspections/${inspectionId}/previous-stage/respond`, { reportId, accept }, { timeout: 30000 });
  // Remember the new answer, so with no signal later the phone does not ask again.
  await withCache(cacheKey(inspectionId, stage), async () => res.data).catch(() => undefined);
  return res.data;
}

/** Pull every photo of the report into the image cache, a few at a time. Best effort. */
export async function prefetchPreviousStagePhotos(r: PreviousStageForInspector): Promise<void> {
  const urls = [...r.defects, ...r.notes].flatMap((i) => i.photos.map((p) => p.url)).filter(Boolean).map((u) => mediaUri(u));
  let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const url = urls[next++]!;
      await Promise.resolve().then(() => Image.prefetch(url)).catch(() => false);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

/** When the inspection is opened with signal: fetch a linked report and its photos ahead of time. Never asks anything. Best effort. */
export async function preloadPreviousStage(inspectionId: string, stage: string): Promise<void> {
  try {
    const { data } = await lookupPreviousStage(inspectionId, stage);
    if (data.state === 'linked') await prefetchPreviousStagePhotos(data.report);
  } catch {
    /* no signal: what was remembered stays */
  }
}
