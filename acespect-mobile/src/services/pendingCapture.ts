import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';

/**
 * Android may close the app to free memory while the camera is open. The photo is not lost: the system hands it to the app when it starts
 * again (ImagePicker.getPendingResultAsync), but by then nobody knows which question it was for. So just before the camera or gallery opens,
 * the inspection and the question are noted here; InspectionDraftContext puts the photo in its place at the next start.
 */
const KEY = 'offline:photo-capture:pending:v1';

export interface PendingCapture {
  draftId: string;
  /** The photos field's place in the answers: the section key, then each step down (utils/answerPath.ts). */
  steps: string[];
}

export async function rememberCapture(capture: PendingCapture): Promise<void> {
  if (Platform.OS !== 'android') return;
  await AsyncStorage.setItem(KEY, JSON.stringify(capture)).catch(() => undefined);
}

export async function forgetCapture(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await AsyncStorage.removeItem(KEY).catch(() => undefined);
}

/** At app start: the photo(s) taken while Android had closed the app, and the question they were for. Null when there are none. */
export async function takeInterruptedCapture(): Promise<{ capture: PendingCapture; uris: string[] } | null> {
  if (Platform.OS !== 'android') return null;
  const raw = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!raw) return null; // nothing was open in an inspection: a waiting result, if any, belongs to someone else
  let capture: PendingCapture;
  try {
    capture = JSON.parse(raw) as PendingCapture;
  } catch {
    await forgetCapture();
    return null;
  }
  // The system can hand the result over a moment after the app has started.
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 500));
    const result = await ImagePicker.getPendingResultAsync().catch(() => null);
    if (!result) continue;
    await forgetCapture();
    const uris = 'canceled' in result && !result.canceled ? (result.assets ?? []).map((a) => a.uri) : [];
    return uris.length > 0 ? { capture, uris } : null;
  }
  await forgetCapture();
  return null;
}
