import { useCallback } from 'react';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as Crypto from 'expo-crypto';
import { CapturedPhoto } from '../types/photo';
import { database } from '../db';
import { persistPhoto } from '../db/photoRepo';
import { useInspectionDraft } from '../context/InspectionDraftContext';
import { numberPhoto } from '../services/photoNumbers';
import { savePhotoFile } from '../services/photoFiles';
import { forgetCapture, rememberCapture } from '../services/pendingCapture';
import { recordEvent } from '../services/auditEvents';
import { notePickerClosed, notePickerOpen } from '../services/inspectionExit';

/**
 * Camera + gallery capture via the OS pickers (works in Expo Go).
 *
 * Both entry points return a normalized {@link CapturedPhoto}[] or `null` when
 * the user cancels -- `takePhoto` always resolves to a single-element array
 * (the camera only ever captures one shot at a time), `pickFromLibrary` can
 * return several (the library picker allows selecting multiple at once).
 * On a hard permission denial we surface an Alert and return null.
 * Successful captures are copied into the app document directory so the URI is
 * stable (raw camera/cache URIs are transient) — that saved path is what
 * WatermelonDB will persist in Phase 2.
 */

/** Copies the picked photos into document storage, one by one, and waits for each copy. Those that could not be saved are counted, not returned. */
async function savePicked(assets: { uri: string }[], opts?: CaptureOptions): Promise<{ photos: CapturedPhoto[]; failed: number }> {
  const photos: CapturedPhoto[] = [];
  let failed = 0;
  for (const asset of assets) {
    const id = Crypto.randomUUID();
    try {
      photos.push({ id, uri: await savePhotoFile(asset.uri, id), caption: opts?.caption ?? '', capturedAt: new Date().toISOString(), category: opts?.category });
    } catch (err) {
      failed += 1;
      console.warn('[usePhotoCapture] failed to save photo', err);
    }
  }
  if (failed > 0) {
    recordEvent('photo.save_failed', { severity: 'warning', message: `${failed} of ${assets.length} photo(s) could not be saved on the phone`, metadata: { failed, total: assets.length } });
    Alert.alert(
      assets.length === 1 ? 'Photo not saved' : `${failed} of ${assets.length} photos not saved`,
      'It could not be saved on this phone and is not in the inspection. Check that the phone has free space, then try again.',
    );
  }
  return { photos, failed };
}

export interface CaptureOptions {
  caption?: string;
  category?: string;
  /** When set, the photo is also persisted to WatermelonDB under this section. */
  sectionKey?: string;
  /** Where the photos field is in the answers (utils/answerPath.ts), to put the photo there if Android closes the app meanwhile. */
  steps?: string[];
  /** Position within the section (best-effort ordering for persistence). */
  sortOrder?: number;
}

/**
 * Best-effort persist to the local DB. No-ops in Expo Go (database === null)
 * and swallows errors so a DB hiccup never blocks the capture UX.
 */
async function maybePersist(photo: CapturedPhoto, sortOrder: number, opts?: CaptureOptions): Promise<void> {
  if (!opts?.sectionKey || !database) return;
  try {
    await persistPhoto(database, {
      sectionKey: opts.sectionKey,
      photo,
      sortOrder,
    });
  } catch (err) {
    console.warn('[usePhotoCapture] failed to persist photo', err);
  }
}

export function usePhotoCapture() {
  const { addPhoto, getFolderId, getTop, flush } = useInspectionDraft();

  // Persist locally + register each photo in the inspection draft (by
  // sectionKey) so it's uploaded and attached to the right section at
  // submit time. Sequential sortOrders starting from opts.sortOrder, so a
  // multi-select from the library still orders correctly relative to
  // what's already in the section.
  const register = useCallback(
    async (photos: CapturedPhoto[], opts?: CaptureOptions) => {
      const base = opts?.sortOrder ?? 0;
      for (let i = 0; i < photos.length; i++) {
        await maybePersist(photos[i]!, base + i, opts);
        if (opts?.sectionKey) addPhoto(opts.sectionKey, photos[i]!.uri);
      }
    },
    [addPhoto],
  );

  // Opens the camera or the gallery, saves what comes back and files it with the inspection. Null when nothing was taken (or saved).
  const capture = useCallback(
    async (source: 'camera' | 'library', launch: () => Promise<ImagePicker.ImagePickerResult>, opts?: CaptureOptions): Promise<CapturedPhoto[] | null> => {
      const { draftId } = getTop();
      // Android may close the app while the camera is open: save the inspection, and note which question the photo is for.
      if (opts?.steps) {
        await flush();
        await rememberCapture({ draftId, steps: opts.steps });
      }
      let result: ImagePicker.ImagePickerResult;
      // The camera or gallery takes the screen: leaving the app for it is not an exit unless the inspector stays away (inspectionExit.ts).
      notePickerOpen(source === 'camera' ? 'camera' : 'gallery');
      try {
        result = await launch();
      } catch (err) {
        console.warn('[usePhotoCapture] the picker failed', err);
        Alert.alert(source === 'camera' ? 'Camera problem' : 'Gallery problem', 'No photo was added. Please try again.');
        return null;
      } finally {
        notePickerClosed();
        await forgetCapture();
      }
      if (result.canceled || !result.assets?.length) return null;
      const { photos } = await savePicked(result.assets, opts);
      if (photos.length === 0 || getTop().draftId !== draftId) return null; // another inspection has been opened since
      photos.forEach((p) => numberPhoto(p.uri)); // photo 1, 2, 3 ... in the order taken (or picked)
      await register(photos, opts);
      recordEvent('photo.captured', {
        inspectionId: getFolderId(),
        message: source === 'camera' ? `${photos.length} photo taken with the camera` : `${photos.length} photo(s) chosen from the library`,
        metadata: { count: photos.length, source, section: opts?.sectionKey },
      });
      return photos;
    },
    [register, getFolderId, getTop, flush],
  );

  const takePhoto = useCallback(
    async (opts?: CaptureOptions): Promise<CapturedPhoto[] | null> => {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          'Camera access needed',
          'Enable camera access in Settings to capture inspection photos.',
        );
        return null;
      }
      return capture('camera', () => ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.8,
        exif: true,
        // iPhones otherwise hand over HEIC files, which not everything downstream can read: ask for the JPEG-compatible version.
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      }), opts);
    },
    [capture],
  );

  const pickFromLibrary = useCallback(
    async (opts?: CaptureOptions): Promise<CapturedPhoto[] | null> => {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          'Photo access needed',
          'Enable photo-library access in Settings to attach existing photos.',
        );
        return null;
      }
      return capture('library', () => ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.8,
        // Select several at once instead of one round-trip per photo.
        // selectionLimit: 0 = no cap (the system's own max).
        allowsMultipleSelection: true,
        selectionLimit: 0,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      }), opts);
    },
    [capture],
  );

  /**
   * Files a list of photo files with the inspection, as a camera or gallery photo is: copied into the app's own storage, numbered in that
   * order and registered under the question. Used by the in-app camera (each shot as it is taken; it stays open) and to reuse a photo
   * already in this inspection somewhere else (a copy of its own, with its own number, so removing one never removes the other).
   */
  const addFiles = useCallback(
    async (uris: string[], source: 'camera' | 'inspection', opts?: CaptureOptions): Promise<CapturedPhoto[]> => {
      if (!uris.length) return [];
      const { draftId } = getTop();
      const { photos } = await savePicked(uris.map((uri) => ({ uri })), opts);
      if (photos.length === 0 || getTop().draftId !== draftId) return [];
      photos.forEach((p) => numberPhoto(p.uri));
      await register(photos, opts);
      recordEvent('photo.captured', {
        inspectionId: getFolderId(),
        message: source === 'camera' ? `${photos.length} photo taken with the camera` : `${photos.length} photo(s) reused from this inspection`,
        metadata: { count: photos.length, source, section: opts?.sectionKey },
      });
      return photos;
    },
    [register, getFolderId, getTop],
  );

  /** Camera access for the in-app camera (the same permission the phone's camera app needs). */
  const askCamera = useCallback(async (): Promise<boolean> => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) Alert.alert('Camera access needed', 'Enable camera access in Settings to capture inspection photos.');
    return perm.granted;
  }, []);

  return { takePhoto, pickFromLibrary, addFiles, askCamera };
}
