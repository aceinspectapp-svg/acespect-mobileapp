import React, { useCallback, useMemo, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing, typography } from '../../theme';
import { InspectionHeader } from '../../components/inspection/InspectionHeader';
import { PhotoViewer, type ViewerPhoto } from '../../components/inspection/PhotoViewer';
import { usePhotoBackup } from '../../components/inspection/PhotoBackupBar';
import { AppScreenProps } from '../../navigation/types';
import { useInspectionDraft } from '../../context/InspectionDraftContext';
import { getSectionGroupsForProperty, templateKeyForSectionId } from '../../constants/inspectionSections';
import { getPhotoNumber } from '../../services/photoNumbers';
import { photoFileGone, uploadedUrl } from '../../services/syncManager';
import { gallerySections } from '../../utils/galleryPhotos';

const COLUMNS = 3;

/**
 * Photos (item 12): every photo of the open inspection, grouped by section. Tap one for full screen (swipe, pinch to zoom), and delete it
 * there. Works offline: these are the photo files already on this phone (no copies are made); one not sent to the office yet is marked.
 */
export function PhotoGalleryScreen({ navigation }: AppScreenProps<'PhotoGallery'>) {
  const draft = useInspectionDraft();
  const { width } = useWindowDimensions();
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  // Refreshed on coming back here, after a delete, and as photos are sent (their "Not sent" mark goes).
  useFocusEffect(useCallback(() => setVersion((v) => v + 1), []));
  const backup = usePhotoBackup();

  const { propertyTypeId, inspectionTypeId, stageId } = draft.getTop();
  const sections = useMemo(() => {
    const order: string[] = [];
    const titles = new Map<string, string>();
    for (const g of getSectionGroupsForProperty(propertyTypeId, inspectionTypeId, stageId)) {
      for (const s of g.sections) {
        const key = templateKeyForSectionId(s.id);
        order.push(key);
        titles.set(key, s.title);
      }
    }
    const saved = new Map(draft.getAllSections().map((s) => [s.key, s.name]));
    return gallerySections(draft.getPhotosBySection(), order, (key) => saved.get(key) || titles.get(key) || key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, propertyTypeId, inspectionTypeId, stageId]);
  const photos: ViewerPhoto[] = useMemo(
    () => sections.flatMap((s) => s.photos.map((uri) => ({ uri, section: s.name, number: getPhotoNumber(uri), unsent: !uploadedUrl(uri), missing: photoFileGone(uri) }))),
    // `backup` changes as photos are sent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sections, backup],
  );
  const unsent = photos.filter((p) => p.unsent).length;
  const tile = Math.floor((width - spacing.lg * 2 - spacing.sm * (COLUMNS - 1)) / COLUMNS);

  function onDelete(uri: string) {
    const at = photos.findIndex((p) => p.uri === uri);
    draft.deletePhotos([uri]);
    setVersion((v) => v + 1);
    // Stay in the viewer on the photo that took its place (the one before, when it was the last); close it when none is left.
    const left = photos.length - 1;
    setOpen(left === 0 ? null : Math.min(at, left - 1));
  }

  let flatIndex = 0;
  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <InspectionHeader
        title="Photos"
        subtitle={photos.length === 0 ? undefined : `${photos.length} photo${photos.length === 1 ? '' : 's'}${unsent ? ` · ${unsent} not sent yet` : ' · all sent'}`}
        onBack={() => navigation.goBack()}
      />
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.body} contentContainerStyle={styles.bodyContent}>
        {photos.length === 0 && <Text style={styles.empty}>No photos in this inspection yet.</Text>}
        {sections.map((s) => (
          <View key={s.key} style={styles.section} testID={`gallery-section-${s.key}`}>
            <Text style={styles.sectionTitle}>
              {s.name.toUpperCase()} <Text style={styles.count}>· {s.photos.length}</Text>
            </Text>
            <View style={styles.grid}>
              {s.photos.map((uri) => {
                const i = flatIndex++;
                const p = photos[i]!;
                return (
                  <Pressable
                    key={uri}
                    onPress={() => setOpen(i)}
                    accessibilityRole="imagebutton"
                    accessibilityLabel={`${p.number === undefined ? 'Photo' : `Photo ${p.number}`}, ${s.name}${p.unsent ? ', not sent yet' : ''}`}
                    style={{ width: tile, height: tile }}
                  >
                    {p.missing ? (
                      <View style={[styles.thumb, styles.missing]}>
                        <Ionicons name="alert-circle-outline" size={22} color={colors.textMuted} />
                        <Text style={styles.missingText}>File missing</Text>
                      </View>
                    ) : (
                      <Image source={{ uri }} style={styles.thumb} />
                    )}
                    {p.number !== undefined && (
                      <View style={styles.number}>
                        <Text style={styles.numberText}>{p.number}</Text>
                      </View>
                    )}
                    {p.unsent && (
                      <View style={styles.unsent} testID="not-sent">
                        <Ionicons name="cloud-offline-outline" size={11} color={colors.white} />
                        <Text style={styles.unsentText}>Not sent</Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>
      <PhotoViewer photos={photos} index={open} onIndex={setOpen} onClose={() => setOpen(null)} onDelete={onDelete} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  body: { flex: 1 },
  bodyContent: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  empty: { ...typography.body, color: colors.textSecondary, textAlign: 'center', marginTop: spacing.xxxl },
  section: { marginBottom: spacing.xl },
  sectionTitle: { ...typography.sectionTitle, color: colors.textSecondary, marginBottom: spacing.sm },
  count: { color: colors.textMuted, fontWeight: '400' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  thumb: { width: '100%', height: '100%', borderRadius: radius.sm, backgroundColor: colors.surfaceAlt },
  missing: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border },
  missingText: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  number: { position: 'absolute', left: 4, bottom: 4, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1 },
  numberText: { color: colors.white, fontSize: 10, fontWeight: '700' },
  unsent: { position: 'absolute', right: 4, top: 4, flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.warning, borderRadius: 8, paddingHorizontal: 5, paddingVertical: 1 },
  unsentText: { color: colors.white, fontSize: 10, fontWeight: '700' },
});
