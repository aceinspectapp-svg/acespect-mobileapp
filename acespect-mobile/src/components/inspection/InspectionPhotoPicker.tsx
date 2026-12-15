import React, { useMemo, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../../theme';
import { useInspectionDraft } from '../../context/InspectionDraftContext';
import { getPhotoNumber } from '../../services/photoNumbers';

/** "garage_carport_sheds" -> "Garage carport sheds", for a section the draft has no name for yet. */
const humanize = (key: string): string => {
  const s = key.replace(/[_-]+/g, ' ').trim();
  return s ? s[0]!.toUpperCase() + s.slice(1) : key;
};

/**
 * "From this inspection" (Dec 2026, inspector request): every photo already taken in the open inspection, in a folder per section, so a
 * photo taken in one place can be used for another question too. The chosen photos are handed back to be filed as copies of their own.
 */
export function InspectionPhotoPicker({
  visible,
  exclude,
  onPick,
  onClose,
}: {
  visible: boolean;
  /** Photos already in this question: not offered again. */
  exclude: string[];
  onPick: (uris: string[]) => void;
  onClose: () => void;
}) {
  const { collectPhotoUrisBySection, getAllSections } = useInspectionDraft();
  const [chosen, setChosen] = useState<string[]>([]);

  const folders = useMemo(() => {
    if (!visible) return [];
    const names = new Map(getAllSections().map((s) => [s.key, s.name]));
    const skip = new Set(exclude);
    const bySection = new Map<string, string[]>();
    for (const { sectionKey, uri } of collectPhotoUrisBySection()) {
      if (skip.has(uri)) continue;
      bySection.set(sectionKey, [...(bySection.get(sectionKey) ?? []), uri]);
    }
    return [...bySection].map(([key, uris]) => ({
      key,
      name: names.get(key) || humanize(key),
      uris: [...uris].sort((a, b) => (getPhotoNumber(a) ?? 1e9) - (getPhotoNumber(b) ?? 1e9)),
    }));
  }, [visible, exclude, collectPhotoUrisBySection, getAllSections]);

  const toggle = (uri: string) => setChosen((c) => (c.includes(uri) ? c.filter((u) => u !== uri) : [...c, uri]));
  const close = () => {
    setChosen([]);
    onClose();
  };
  const add = () => {
    const picked = chosen;
    setChosen([]);
    onPick(picked);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Pressable onPress={close} hitSlop={8} style={styles.headerSide}>
            <Ionicons name="chevron-back" size={20} color={colors.textPrimary} />
            <Text style={styles.headerBack}>Back</Text>
          </Pressable>
          <Text style={styles.headerTitle}>Photos in this inspection</Text>
          <View style={styles.headerSide} />
        </View>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {folders.length === 0 && <Text style={styles.empty}>No photos have been taken in this inspection yet.</Text>}
          {folders.map((f) => (
            <View key={f.key} style={styles.folder}>
              <View style={styles.folderHead}>
                <Ionicons name="folder-open-outline" size={18} color={colors.barBlue} />
                <Text style={styles.folderName}>{f.name}</Text>
                <Text style={styles.folderCount}>{f.uris.length}</Text>
              </View>
              <View style={styles.grid}>
                {f.uris.map((uri) => {
                  const on = chosen.includes(uri);
                  const n = getPhotoNumber(uri);
                  return (
                    <Pressable key={uri} onPress={() => toggle(uri)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={n === undefined ? 'Photo' : `Photo ${n}`}>
                      <Image source={{ uri }} style={[styles.thumb, on && styles.thumbOn]} />
                      {n !== undefined && (
                        <View style={styles.number}>
                          <Text style={styles.numberText}>{n}</Text>
                        </View>
                      )}
                      {on && (
                        <View style={styles.tick}>
                          <Ionicons name="checkmark" size={14} color={colors.white} />
                        </View>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ))}
        </ScrollView>
        <View style={styles.footer}>
          <Pressable onPress={add} disabled={!chosen.length} style={[styles.addBtn, !chosen.length && styles.addBtnOff]} accessibilityRole="button">
            <Text style={styles.addText}>{chosen.length ? `Add ${chosen.length} photo${chosen.length === 1 ? '' : 's'}` : 'Choose photos'}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  headerSide: { width: 72, flexDirection: 'row', alignItems: 'center' },
  headerBack: { fontSize: 15, color: colors.textPrimary, marginLeft: 2 },
  headerTitle: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
  body: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  empty: { color: colors.textSecondary, textAlign: 'center', marginTop: spacing.xxxl },
  folder: { marginBottom: spacing.xl },
  folderHead: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  folderName: { flex: 1, marginLeft: spacing.sm, fontSize: 15, fontWeight: '600', color: colors.textPrimary },
  folderCount: { fontSize: 13, color: colors.textSecondary },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  thumb: { width: 96, height: 96, borderRadius: radius.sm, borderWidth: 3, borderColor: 'transparent' },
  thumbOn: { borderColor: colors.barBlue },
  number: { position: 'absolute', left: 6, bottom: 6, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1 },
  numberText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  tick: { position: 'absolute', right: 6, top: 6, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.barBlue, alignItems: 'center', justifyContent: 'center' },
  footer: { padding: spacing.lg, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
  addBtn: { backgroundColor: colors.barBlue, borderRadius: radius.md, paddingVertical: spacing.md, alignItems: 'center' },
  addBtnOff: { opacity: 0.45 },
  addText: { color: colors.white, fontSize: 15, fontWeight: '600' },
});
