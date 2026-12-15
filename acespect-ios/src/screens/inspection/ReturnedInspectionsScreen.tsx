import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { colors, radius, spacing, typography } from '../../theme';
import { InspectionHeader } from '../../components/inspection/InspectionHeader';
import { AppScreenProps } from '../../navigation/types';
import { useInspectionDraft } from '../../context/InspectionDraftContext';
import { getReturnedInspections, type ReturnedInspection } from '../../services/inspectionApi';
import { keepLocalCopiesOf, openReturnedInspection, PhotoDownloadFailed } from '../../services/returnedInspection';
import { heldCopy } from '../../services/serverCopy';
import type { DraftSnapshot } from '../../services/offlineStorage';
import { loadDraft, saveDraft } from '../../services/drafts';
import { buildJobSetupDataFromDraft } from '../../utils/jobSetupFromDraft';
import { pinAllSectionTemplates } from '../../utils/pinAllSectionTemplates';

const when = (iso: string) => new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * Inspections the reviewer sent back to this inspector to be corrected, with the reviewer's reason and the sections to revise. Opening one
 * downloads it (photos included) and opens it; from there it is edited and submitted as usual, and it goes back to the same reviewer. Any
 * other unfinished inspection on the phone is kept on the list of unfinished inspections (services/drafts.ts).
 */
export function ReturnedInspectionsScreen({ navigation }: AppScreenProps<'ReturnedInspections'>) {
  const draft = useInspectionDraft();
  const [items, setItems] = useState<ReturnedInspection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<{ id: string; done: number; total: number } | null>(null);

  const load = useCallback(() => {
    setError(null);
    getReturnedInspections()
      .then(setItems)
      .catch(() => setError("Couldn't load returned inspections. Check the connection and try again."));
  }, []);
  useFocusEffect(load);

  function goToSections(snapshot: DraftSnapshot) {
    draft.hydrateFromSnapshot(snapshot);
    const { inspectionTypeId, propertyTypeId, stageId } = snapshot.top;
    if (inspectionTypeId && propertyTypeId) pinAllSectionTemplates(draft, inspectionTypeId, propertyTypeId, stageId);
    navigation.navigate('InspectionSections', { data: buildJobSetupDataFromDraft(snapshot.top, snapshot.answers['job-info']) });
  }

  async function open(item: ReturnedInspection) {
    if (opening) return;
    // On this phone, but older than the server's (returned again since, or carried on on another device): that copy is kept aside,
    // read-only, and the returned one is downloaded.
    if (await heldCopy(item.id)) {
      if (draft.getTop().draftId === item.id) await draft.closeCurrent();
      await keepLocalCopiesOf(item.id);
    }
    // Already on this phone (opened before, maybe with changes made since): carry on with that copy instead of downloading it again.
    const onPhone = draft.getTop().draftId === item.id ? null : await loadDraft(item.id).catch(() => null);
    if (draft.getTop().draftId === item.id) {
      navigation.navigate('InspectionSections', { data: buildJobSetupDataFromDraft(draft.getTop(), draft.getAnswers('job-info')) });
      return;
    }
    if (onPhone) {
      goToSections(onPhone);
      return;
    }
    setOpening({ id: item.id, done: 0, total: 0 });
    try {
      const snapshot = await openReturnedInspection(item.id, (done, total) => setOpening({ id: item.id, done, total }));
      await saveDraft(snapshot);
      goToSections(snapshot); // the inspection open until now is saved and kept on the list first
    } catch (e) {
      const status = (e as { response?: { status?: number } }).response?.status;
      Alert.alert(
        'Could not open it',
        e instanceof PhotoDownloadFailed ? e.message
          : status === 409 ? 'This inspection is no longer waiting for your changes.'
          : 'Check the connection and try again.',
      );
      if (status === 409) load();
    } finally {
      setOpening(null);
    }
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <InspectionHeader title="Returned to you" onBack={() => navigation.goBack()} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        <Text style={styles.helper}>
          Your reviewer sent these back to be corrected. Open one, make the changes, then submit it again — it goes back to the same reviewer.
        </Text>
        {!items && !error && <ActivityIndicator color={colors.accentBlueFg} style={{ marginTop: spacing.xl }} />}
        {error && (
          <Pressable onPress={load}>
            <Text style={styles.helper}>{error} Tap to retry.</Text>
          </Pressable>
        )}
        {items && items.length === 0 && <Text style={styles.helper}>Nothing has been returned to you.</Text>}
        {items?.map((item) => {
          const busy = opening?.id === item.id;
          return (
            <Pressable
              key={item.id}
              testID={`returned-${item.id}`}
              style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
              onPress={() => void open(item)}
              disabled={!!opening}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.jobTitle}>{item.jobNo || item.address || 'Inspection'}</Text>
                <Text style={styles.jobMeta}>
                  {[item.address, item.inspectionType].filter(Boolean).join(' · ')}
                </Text>
                <Text style={styles.returnedMeta}>
                  {item.originalInspector ? 'Sent to you' : 'Returned'} {when(item.returnedAt)}{item.returnedBy ? ` by ${item.returnedBy}` : ''}
                </Text>
                {!!item.originalInspector && <Text style={styles.jobMeta}>Original inspector: {item.originalInspector}</Text>}
                {!!item.reason && <Text style={styles.reason}>{item.reason}</Text>}
                {item.revisions.map((r) => (
                  <Text key={r.key || r.name} style={styles.revision}>
                    • {r.name}{r.comment ? `: ${r.comment}` : ''}
                  </Text>
                ))}
                {busy && (
                  <Text style={styles.progress}>
                    {opening!.total > 0 ? `Downloading photos ${opening!.done} of ${opening!.total}…` : 'Opening…'}
                  </Text>
                )}
              </View>
              {busy ? <ActivityIndicator color={colors.accentBlueFg} /> : <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  body: { padding: spacing.lg, gap: spacing.md },
  helper: { ...typography.bodySm, color: colors.textMuted },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: '#fed7aa',
    padding: spacing.md,
  },
  cardPressed: { backgroundColor: colors.surfaceAlt },
  jobTitle: { ...typography.bodySm, fontWeight: '700', color: colors.textPrimary },
  jobMeta: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  returnedMeta: { ...typography.caption, color: '#9a3412', marginTop: 6, fontWeight: '600' },
  reason: { ...typography.bodySm, color: colors.textPrimary, marginTop: 4 },
  revision: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  progress: { ...typography.caption, color: colors.accentBlueFg, marginTop: 6, fontWeight: '600' },
});
