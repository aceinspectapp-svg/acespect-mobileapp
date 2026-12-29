import type { SubmitPayload } from '../context/InspectionDraftContext';
import type { DraftSnapshot } from './offlineStorage';

/**
 * The submit payload of a draft, from its saved snapshot: the same for the draft open in the form (InspectionDraftContext) and for any
 * other draft on the phone (the background saver sends every draft, not only the open one). Each local photo URI is mapped by `resolve`.
 */
export function buildPayloadFromSnapshot(snapshot: DraftSnapshot, resolve: (uri: string) => string): SubmitPayload {
  const photosRef = snapshot.photos ?? {};
  // Photos registered under a section key or any "key:n" sub-key.
  const photosForSection = (key: string): string[] =>
    Object.entries(photosRef).filter(([k]) => k === key || k.startsWith(`${key}:`)).flatMap(([, uris]) => uris);
  return {
    ...snapshot.top,
    photoNumbers: snapshot.photoNumbers ?? {},
    sections: Object.values(snapshot.sections ?? {})
      .sort((a, b) => a.order - b.order)
      .map((s) => {
        const photos = [...new Set([...(s.photos ?? []), ...photosForSection(s.key)])].map(resolve);
        return {
          ...s,
          photos,
          // Ship the raw answer tree alongside the flattened `fields`, so the dashboard can reopen this section as an editable form later.
          answers: snapshot.answers?.[s.key] as Record<string, unknown> | undefined,
          damages: (s.damages ?? []).map((d) => ({ ...d, photos: (d.photos ?? []).map(resolve) })),
          // Photos deleted on the phone after they were uploaded (DraftTop.deletedPhotos): deleted on the server too.
          ...(snapshot.top.deletedPhotos?.length ? { deletedPhotos: snapshot.top.deletedPhotos } : {}),
        };
      }),
  };
}
