import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing, typography } from '../../theme';
import { useInspectionDraft } from '../../context/InspectionDraftContext';
import type { DraftSnapshot } from '../../services/offlineStorage';
import { draftSpace, formatBytes, listDrafts, loadDraft, startedOnPhone, type DraftSpace, type DraftSummary } from '../../services/drafts';
import { subscribeCurrentUser } from '../../services/owner';
import { unsentByDraft, type DraftUnsent } from '../../services/unsent';

const edited = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

/**
 * "Unfinished inspections": every inspection on this phone not yet submitted (services/drafts.ts), newest first. Each can be resumed, or
 * discarded after a confirmation. Starting a new inspection never throws one of these away. Shows the photo space they use, and warns when
 * the phone is low on space or the drafts hold a lot of photos.
 */
export function UnfinishedInspections({ onResume }: { onResume: (snapshot: DraftSnapshot) => void }) {
  const draft = useInspectionDraft();
  const [items, setItems] = useState<DraftSummary[]>([]);
  const [space, setSpace] = useState<DraftSpace | null>(null);
  const [unsent, setUnsent] = useState<Record<string, DraftUnsent>>({});

  const load = useCallback(() => {
    // The open inspection's latest changes are saved first, so its line is up to date.
    void draft.flush().then(() => {
      listDrafts().then(setItems).catch(() => setItems([]));
      draftSpace().then(setSpace).catch(() => setSpace(null));
      unsentByDraft().then(setUnsent).catch(() => setUnsent({}));
    });
  }, [draft]);
  useFocusEffect(load);
  // Only the signed-in inspector's inspections are listed: look again when that changes.
  useEffect(() => subscribeCurrentUser(() => load()), [load]);

  const resume = async (item: DraftSummary) => {
    const snapshot = await loadDraft(item.draftId).catch(() => null);
    if (!snapshot) {
      Alert.alert('Could not open it', 'This unfinished inspection could not be read on this phone.');
      load();
      return;
    }
    onResume(snapshot);
  };

  const confirmDiscard = async (item: DraftSummary) => {
    const snapshot = await loadDraft(item.draftId).catch(() => null);
    const label = item.jobNo || item.address || `${item.inspectionType} (${item.propertyType})`;
    const serverNote = startedOnPhone(snapshot)
      ? ' Its backup copy on the server is removed too, unless it has already been reviewed or linked to another job.'
      : item.returned
        ? ' The copy your reviewer sent back stays on the server; you can open it again from "Returned to you".'
        : item.assignmentId
          ? ' The assigned job stays on the server; you can open it again from "Assigned jobs".'
          : '';
    Alert.alert(
      'Discard this inspection?',
      `${label}\n\nIts answers and ${item.photoCount} photo${item.photoCount === 1 ? '' : 's'} will be deleted from this phone. This can't be undone.${serverNote}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            setItems((cur) => cur.filter((d) => d.draftId !== item.draftId));
            void draft.discard(item.draftId).finally(load);
          },
        },
      ],
    );
  };

  if (items.length === 0) return null;
  const warn = space && (space.lowStorage || space.manyPhotos);

  return (
    <View testID="unfinished-inspections" style={styles.wrap}>
      <View style={styles.headRow}>
        <Text style={styles.title}>Unfinished inspections</Text>
        {space && space.photoCount > 0 && (
          <Text style={styles.total}>
            {space.photoCount} photo{space.photoCount === 1 ? '' : 's'} · {formatBytes(space.draftBytes)}
          </Text>
        )}
      </View>
      {warn && (
        <View testID="storage-warning" style={styles.warn}>
          <Ionicons name="warning-outline" size={18} color={colors.warning} />
          <Text style={styles.warnText}>
            {space!.lowStorage
              ? `This phone is low on space (${formatBytes(space!.freeBytes ?? 0)} free). Submit or discard unfinished inspections before taking many more photos.`
              : `Unfinished inspections hold ${formatBytes(space!.draftBytes)} of photos. Submit the ones you have finished to free space.`}
          </Text>
        </View>
      )}
      {items.map((item) => (
        <View key={item.draftId} testID={`draft-${item.draftId}`} style={styles.card}>
          <Pressable style={styles.main} onPress={() => void resume(item)} accessibilityRole="button" accessibilityLabel={`Resume ${item.jobNo || item.address || 'inspection'}`}>
            <Text style={styles.job} numberOfLines={1}>{item.jobNo || 'No job number yet'}</Text>
            {!!item.address && <Text style={styles.meta} numberOfLines={1}>{item.address}</Text>}
            <Text style={styles.meta} numberOfLines={1}>
              {[item.inspectionType, item.stage ?? item.propertyType].filter(Boolean).join(' · ')}
              {item.returned ? ' · Returned' : item.assignmentId ? ' · Assigned' : ''}
            </Text>
            <Text style={styles.when}>
              Last edited {edited(item.updatedAt)} · {item.photoCount} photo{item.photoCount === 1 ? '' : 's'}
            </Text>
            {notSent(unsent[item.draftId]) && (
              <Text testID={`unsent-${item.draftId}`} style={styles.unsent}>
                Not sent yet: {notSent(unsent[item.draftId])}
              </Text>
            )}
          </Pressable>
          <View style={styles.actions}>
            <Pressable testID={`resume-${item.draftId}`} style={styles.resume} onPress={() => void resume(item)} hitSlop={6}>
              <Text style={styles.resumeText}>Resume</Text>
            </Pressable>
            <Pressable testID={`discard-${item.draftId}`} style={styles.discard} onPress={() => void confirmDiscard(item)} hitSlop={6} accessibilityLabel="Discard">
              <Ionicons name="trash-outline" size={18} color={colors.danger} />
            </Pressable>
          </View>
        </View>
      ))}
    </View>
  );
}

/** "2 sections, 5 photos", or nothing when the server has it all. */
function notSent(u: DraftUnsent | undefined): string {
  if (!u) return '';
  const parts = [u.sections ? `${u.sections} section${u.sections === 1 ? '' : 's'}` : '', u.photos ? `${u.photos} photo${u.photos === 1 ? '' : 's'}` : ''];
  return parts.filter(Boolean).join(', ');
}

const styles = StyleSheet.create({
  wrap: { marginBottom: spacing.lg },
  headRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: spacing.sm },
  title: { ...typography.bodySm, fontWeight: '700', color: colors.textPrimary },
  total: { ...typography.bodySm, color: colors.textSecondary },
  warn: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.warning + '1a',
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  warnText: { ...typography.bodySm, color: colors.textPrimary, flex: 1 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: spacing.sm,
  },
  main: { flex: 1 },
  job: { ...typography.bodySm, fontWeight: '700', color: colors.textPrimary },
  meta: { ...typography.bodySm, color: colors.textSecondary },
  when: { ...typography.bodySm, color: colors.textMuted, marginTop: 2 },
  unsent: { ...typography.bodySm, color: colors.warning, marginTop: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  resume: { backgroundColor: colors.accentBlue, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  resumeText: { ...typography.bodySm, fontWeight: '700', color: colors.accentBlueFg },
  discard: { padding: spacing.sm },
});
