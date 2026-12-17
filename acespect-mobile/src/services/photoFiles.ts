import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

/**
 * Where inspection photos are kept on the phone. A photo handed over by the camera, the gallery or the annotator is a temporary file the
 * system may delete at any time: it is copied here first, and only the copy's address goes into the form.
 */
const PHOTO_DIR = 'inspection-photos';

/**
 * Copies a photo into document storage and returns the copy's address. `File.copy()` is asynchronous (since expo-file-system 56): it has to
 * be waited for, or the form shows a photo whose file is not there yet, and a copy that fails (a full phone) goes unnoticed.
 * Throws when the copy did not work.
 */
export async function savePhotoFile(sourceUri: string, id: string = Crypto.randomUUID(), ext?: string): Promise<string> {
  // The document-directory File API is native-only; on web (dev runs) the picked blob URI is already usable, so pass it through untouched.
  if (Platform.OS === 'web') return sourceUri;
  const dir = new Directory(Paths.document, PHOTO_DIR);
  if (!dir.exists) dir.create({ intermediates: true });
  const dest = new File(dir, `${id}.${ext ?? (sourceUri.split('.').pop()?.split('?')[0] || 'jpg')}`);
  await new File(sourceUri).copy(dest);
  if (!dest.exists || !dest.size) throw new Error('The photo file was not saved');
  return dest.uri;
}
