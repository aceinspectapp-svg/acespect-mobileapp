import React, { createContext, memo, useContext, useMemo, useRef, useState } from 'react';
import { Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { mediaUri } from '../../config/api';
import { useInspectionDraft } from '../../context/InspectionDraftContext';
import { usePhotoCapture } from '../../hooks/usePhotoCapture';
import { getPhotoNumber } from '../../services/photoNumbers';
import { colors, radius, spacing } from '../../theme';
import type { BaselinePhoto } from '../../types/postDilap';
import { addPhotosAt } from '../../utils/answerPath';
import { withoutPhotoFiles } from '../../utils/galleryPhotos';
import { ContinuousCamera } from './ContinuousCamera';
import { InspectionPhotoPicker } from './InspectionPhotoPicker';
import { PhotoAnnotator } from './PhotoAnnotator';
import type { AnswerTree } from './fieldRenderers/types';

/**
 * Post-dilapidation: the original report's photos one under the other ("before"), each with a camera button beside it for the new photos
 * that repeat it ("after"). A report can have dozens, so one camera, one picker and one editor serve every row of the page.
 */

/** Where new photos go: the list at `steps` in the section's answers. `label`: what the camera is taking them for. */
interface Place {
  steps: string[];
  label: string;
}
interface Tools {
  camera: (place: Place, have: string[]) => void;
  library: (place: Place, have: string[]) => void;
  reuse: (place: Place, have: string[]) => void;
  mark: (uri: string) => void;
  remove: (uri: string) => void;
  open: (uri: string) => void;
}
const ToolsContext = createContext<Tools | null>(null);
const NONE: string[] = [];

/** An answer tree with one photo file in place of another, wherever it is. */
const swapped = (v: unknown, from: string, to: string): unknown =>
  v === from ? to
    : Array.isArray(v) ? v.map((x) => swapped(x, from, to))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swapped(x, from, to)]))
    : v;

/** Put around the page. `change` alters the section's answers as they are at that moment; `onOpen` shows a photo full screen. */
export function BeforeAfterTools({ sectionKey, change, onOpen, children }: {
  sectionKey: string;
  change: (make: (latest: AnswerTree) => AnswerTree) => void;
  onOpen: (uri: string) => void;
  children: React.ReactNode;
}) {
  const { pickFromLibrary, addFiles, askCamera } = usePhotoCapture();
  const { removePhotos, replacePhoto } = useInspectionDraft();
  const [camera, setCamera] = useState<{ place: Place; have: number } | null>(null);
  const [reuse, setReuse] = useState<{ place: Place; have: string[] } | null>(null);
  const [marking, setMarking] = useState<string | null>(null);
  const busy = useRef(false);

  const optionsFor = (place: Place, have: number) => {
    const steps = [sectionKey, ...place.steps];
    return { sectionKey: steps.join(':'), steps, sortOrder: have, caption: place.label };
  };
  const put = (place: Place, uris: string[]) => { if (uris.length) change((latest) => addPhotosAt(latest, place.steps, uris) ?? latest); };
  /** One at a time: a second tap while the gallery is opening, or copies are being made, does nothing. */
  const once = async (run: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try { await run(); } finally { busy.current = false; }
  };

  const onShot = async (tempUri: string): Promise<string | null> => {
    if (!camera) return null;
    const [photo] = await addFiles([tempUri], 'camera', optionsFor(camera.place, camera.have));
    if (!photo) return null;
    put(camera.place, [photo.uri]);
    setCamera((c) => c && { ...c, have: c.have + 1 });
    return photo.uri;
  };

  const latest = useRef<Tools>(null as unknown as Tools);
  latest.current = {
    camera: (place, have) => void once(async () => { if (await askCamera()) setCamera({ place, have: have.length }); }),
    library: (place, have) => void once(async () => put(place, ((await pickFromLibrary(optionsFor(place, have.length))) ?? []).map((p) => p.uri))),
    reuse: (place, have) => setReuse({ place, have }),
    mark: setMarking,
    remove: (uri) => {
      const n = getPhotoNumber(uri);
      Alert.alert(n === undefined ? 'Remove this photo?' : `Remove photo ${n}?`, 'It will be taken out of this inspection and deleted from the app. This cannot be undone.', [
        { text: 'Keep', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => { change((a) => withoutPhotoFiles(a, new Set([uri]))); removePhotos([uri]); } },
      ]);
    },
    open: onOpen,
  };
  // The same object for as long as the page is open, so typing a comment does not draw every photo again.
  const tools = useMemo<Tools>(() => ({
    camera: (...a) => latest.current.camera(...a),
    library: (...a) => latest.current.library(...a),
    reuse: (...a) => latest.current.reuse(...a),
    mark: (uri) => latest.current.mark(uri),
    remove: (uri) => latest.current.remove(uri),
    open: (uri) => latest.current.open(uri),
  }), []);

  return (
    <ToolsContext.Provider value={tools}>
      {children}
      <ContinuousCamera visible={camera !== null} title={camera?.place.label ?? ''} onShot={onShot} onClose={() => setCamera(null)} />
      <InspectionPhotoPicker
        visible={reuse !== null}
        exclude={reuse?.have ?? NONE}
        onPick={(picked) => {
          const to = reuse;
          setReuse(null);
          if (to && picked.length) void once(async () => put(to.place, (await addFiles(picked, 'inspection', optionsFor(to.place, to.have.length))).map((p) => p.uri)));
        }}
        onClose={() => setReuse(null)}
      />
      <PhotoAnnotator
        visible={marking !== null}
        uri={marking}
        onCancel={() => setMarking(null)}
        onSave={(marked) => {
          const old = marking;
          setMarking(null);
          if (!old) return;
          change((a) => swapped(a, old, marked) as AnswerTree);
          replacePhoto(old, marked);
        }}
      />
    </ToolsContext.Provider>
  );
}

/**
 * The rows. `after`: the new photos by original photo; `owner`: the paragraph they belong to ('' for the section's own photos); `name`:
 * what that is called ("Paragraph 2").
 */
export function BeforeAfterPhotos({ photos, after, owner, name }: { photos: BaselinePhoto[]; after: Record<string, string[]> | undefined; owner: string; name: string }) {
  // Taken for a photo the office has taken out of the original since: still in the report, so still in sight here.
  const gone = Object.keys(after ?? {}).filter((id) => after![id]!.length > 0 && !photos.some((p) => p.id === id));
  const tools = useContext(ToolsContext);
  if (photos.length + gone.length === 0) return null;
  const first = photos[0] ? mediaUri(photos[0].url) : after![gone[0]!]![0]!;
  return (
    <View style={styles.list}>
      <View style={[styles.pair, styles.headings]}>
        <Text style={[styles.heading, styles.headingBefore]}>BEFORE</Text>
        <Text style={[styles.heading, { flex: 1 }]}>AFTER</Text>
        <Pressable onPress={() => tools?.open(first)} style={styles.fullScreen} hitSlop={8} accessibilityRole="button">
          <Ionicons name="expand-outline" size={14} color={colors.barBlue} />
          <Text style={styles.fullScreenText}>Full screen</Text>
        </Pressable>
      </View>
      {photos.map((p, i) => <Pair key={`${p.id}-${i}`} photo={p} uris={after?.[p.id] ?? NONE} owner={owner} name={`${name}, photo ${i + 1}`} />)}
      {gone.map((id) => <Pair key={id} photo={{ id, url: '', page: 0 }} uris={after![id]!} owner={owner} name={name} />)}
    </View>
  );
}

const Pair = memo(function Pair({ photo, uris, owner, name }: { photo: BaselinePhoto; uris: string[]; owner: string; name: string }) {
  const tools = useContext(ToolsContext);
  if (!tools) return null;
  const place: Place = { steps: [...(owner ? ['paragraphs', owner] : []), 'after', photo.id], label: `After · ${name}` };
  return (
    <View style={styles.pair}>
      {photo.url ? (
        <Pressable onPress={() => tools.open(mediaUri(photo.url))} accessibilityRole="imagebutton" accessibilityLabel="Open original photo">
          <Image source={{ uri: mediaUri(photo.url) }} style={styles.before} resizeMethod="resize" />
        </Pressable>
      ) : (
        <View style={[styles.before, styles.gone]}><Text style={styles.goneText}>No longer in the original</Text></View>
      )}
      <View style={styles.after}>
        {uris.map((uri) => (
          <View key={uri}>
            <Pressable onPress={() => tools.open(uri)} accessibilityRole="imagebutton" accessibilityLabel="Open photo">
              <Image source={{ uri }} style={styles.thumb} resizeMethod="resize" />
              {getPhotoNumber(uri) !== undefined && <Text style={styles.number}>{getPhotoNumber(uri)}</Text>}
            </Pressable>
            <Pressable style={styles.edit} onPress={() => tools.mark(uri)} hitSlop={6} accessibilityRole="button" accessibilityLabel="Edit photo">
              <Ionicons name="create-outline" size={11} color={colors.white} />
              <Text style={styles.editText}>Edit</Text>
            </Pressable>
            <Pressable style={styles.remove} onPress={() => tools.remove(uri)} hitSlop={6} accessibilityRole="button" accessibilityLabel="Remove photo">
              <Ionicons name="close" size={14} color={colors.white} />
            </Pressable>
          </View>
        ))}
        <Pressable style={styles.camera} onPress={() => tools.camera(place, uris)} accessibilityRole="button" accessibilityLabel="Take the after photo">
          <Ionicons name="camera" size={26} color={colors.barBlue} />
        </Pressable>
        <View style={styles.others}>
          <Pressable style={styles.other} onPress={() => tools.library(place, uris)} hitSlop={4} accessibilityRole="button" accessibilityLabel="Choose the after photo from the gallery">
            <Ionicons name="images" size={16} color={colors.barBlue} />
          </Pressable>
          <Pressable style={styles.other} onPress={() => tools.reuse(place, uris)} hitSlop={4} accessibilityRole="button" accessibilityLabel="Use a photo of this inspection as the after photo">
            <Ionicons name="albums-outline" size={16} color={colors.barBlue} />
          </Pressable>
        </View>
      </View>
    </View>
  );
});

const BEFORE = 104;
const SIZE = 72;
const styles = StyleSheet.create({
  list: { gap: spacing.sm, marginTop: spacing.md },
  pair: { flexDirection: 'row', gap: spacing.md },
  headings: { alignItems: 'center' },
  fullScreen: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  fullScreenText: { fontSize: 12, fontWeight: '600', color: colors.barBlue },
  heading: { fontSize: 11, fontWeight: '700', color: colors.textMuted, letterSpacing: 0.5 },
  headingBefore: { width: BEFORE },
  before: { width: BEFORE, height: SIZE, borderRadius: radius.sm, backgroundColor: colors.surfaceAlt },
  gone: { alignItems: 'center', justifyContent: 'center', padding: spacing.xs },
  goneText: { fontSize: 11, color: colors.textSecondary, textAlign: 'center' },
  after: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  thumb: { width: SIZE, height: SIZE, borderRadius: radius.sm, backgroundColor: colors.surfaceAlt },
  number: { position: 'absolute', left: 4, bottom: 4, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 8, overflow: 'hidden', paddingHorizontal: 6, paddingVertical: 1, color: colors.white, fontSize: 11, fontWeight: '700' },
  edit: { position: 'absolute', right: 2, top: 2, flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 5, paddingVertical: 2, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.55)' },
  editText: { color: colors.white, fontSize: 10, fontWeight: '700' },
  remove: { position: 'absolute', right: 2, bottom: 2, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center' },
  camera: { width: SIZE, height: SIZE, borderRadius: radius.sm, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.barBlue, alignItems: 'center', justifyContent: 'center' },
  others: { height: SIZE, justifyContent: 'space-between' },
  other: { width: 32, height: 32, borderRadius: radius.sm, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
});
