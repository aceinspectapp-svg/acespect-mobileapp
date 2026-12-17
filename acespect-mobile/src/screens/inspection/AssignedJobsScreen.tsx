import { loadOriginal, prefetchOriginalPhotos } from '../../services/postDilap';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing, typography } from '../../theme';
import { InspectionHeader } from '../../components/inspection/InspectionHeader';
import { AppScreenProps } from '../../navigation/types';
import { useInspectionDraft } from '../../context/InspectionDraftContext';
import { AssignedJob, getAssignedJobs } from '../../services/inspectionApi';
import { INSPECTION_TYPES, PROPERTY_TYPES } from '../../constants/inspectionData';
import { listDrafts, loadDraft } from '../../services/drafts';
import { buildJobSetupDataFromDraft } from '../../utils/jobSetupFromDraft';
import { allHeld } from '../../services/serverCopy';
import { continueOnThisPhone, PhotoDownloadFailed } from '../../services/returnedInspection';
import { pinAllSectionTemplates } from '../../utils/pinAllSectionTemplates';

/**
 * Post-Dilapidation jobs admin has pushed to the signed-in inspector
 * (POST /review/inspections/:id/create-post-dilapidation), not yet picked
 * up. Tapping one seeds the draft with its baseline link + job metadata and
 * jumps straight into Job Information -- inspectionType/propertyType are
 * already known from the assignment, so the usual wizard picker is skipped.
 */
export function AssignedJobsScreen({ navigation }: AppScreenProps<'AssignedJobs'>) {
  const draft = useInspectionDraft();
  const [jobs, setJobs] = useState<AssignedJob[] | null>(null);
  const [error, setError] = useState(false);
  const [opening, setOpening] = useState<{ id: string; done: number; total: number } | null>(null);

  useEffect(() => {
    getAssignedJobs()
      .then(setJobs)
      .catch(() => setError(true));
  }, []);

  async function openJob(job: AssignedJob) {
    if (opening) return;
    // A copy on this phone the server has moved past (carried on on another device) is read-only: it does not count.
    const held = await allHeld().catch(() => ({} as Record<string, unknown>));
    // Started on this phone already: carry on with it (it is on the list of unfinished inspections) rather than a second copy.
    if (draft.getTop().assignmentId === job.id && !held[draft.getTop().draftId]) {
      navigation.navigate('InspectionSections', { data: buildJobSetupDataFromDraft(draft.getTop(), draft.getAnswers('job-info')) });
      return;
    }
    const started = (await listDrafts().catch(() => [])).find((d) => d.assignmentId === job.id && !held[d.draftId]);
    const saved = started ? await loadDraft(started.draftId).catch(() => null) : null;
    if (saved) {
      draft.hydrateFromSnapshot(saved);
      navigation.navigate('InspectionSections', { data: buildJobSetupDataFromDraft(saved.top, saved.answers['job-info']) });
      return;
    }
    // Already started on another phone or on the web: carry on from the server's copy (downloaded with its photos), never a second start.
    if (job.started) {
      setOpening({ id: job.id, done: 0, total: 0 });
      try {
        const snapshot = await continueOnThisPhone(draft, job.id, (done, total) => setOpening({ id: job.id, done, total }));
        draft.hydrateFromSnapshot(snapshot);
        const { inspectionTypeId, propertyTypeId, stageId } = snapshot.top;
        if (inspectionTypeId && propertyTypeId) pinAllSectionTemplates(draft, inspectionTypeId, propertyTypeId, stageId);
        navigation.navigate('InspectionSections', { data: buildJobSetupDataFromDraft(snapshot.top, snapshot.answers['job-info']) });
      } catch (e) {
        const status = (e as { response?: { status?: number } }).response?.status;
        Alert.alert('Could not open it', e instanceof PhotoDownloadFailed ? e.message : status === 409 ? 'This job is no longer unfinished.' : 'Check the connection and try again.');
      } finally {
        setOpening(null);
      }
      return;
    }
    const inspectionTypeId = INSPECTION_TYPES.find((t) => t.title === job.inspectionType)?.id ?? 'dilapidation';
    const propertyTypeId = PROPERTY_TYPES.find((p) => p.title === job.propertyType)?.id ?? 'residential_house';
    draft.startNew(); // the inspection open until now stays on the list of unfinished inspections
    draft.setTop({
      assignmentId: job.id,
      baselineInspectionId: job.baseline?.id,
      baselineReportId: job.baselineReport?.id,
      inspectionTypeId,
      propertyTypeId,
      inspectionType: job.inspectionType,
      propertyType: job.propertyType,
      jobNo: job.jobNo ?? undefined,
      address: job.address ?? undefined,
      suburb: job.suburb ?? undefined,
      client: job.client ?? undefined,
    });
    // Job Information's own field keys differ from DraftTop's -- pre-fill
    // its answers directly so the inspector isn't retyping what admin
    // already had on the baseline job.
    draft.setAnswers('job-info', {
      ...(job.jobNo ? { jobNumber: job.jobNo } : {}),
      ...(job.address ? { inspectionAddress: job.address } : {}),
      ...(job.client ? { clientName: job.client } : {}),
    });
    // Fetch the original report now, while there is signal, so the inspector has it (and its photos) on site.
    if (job.baselineReport) void loadOriginal(job.id).then(({ original }) => prefetchOriginalPhotos(original)).catch(() => undefined);
    navigation.navigate('JobInformation', { selection: { inspectionTypeId, propertyTypeId } });
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <InspectionHeader title="Assigned Jobs" onBack={() => navigation.goBack()} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        <Text style={styles.helper}>
          Post-Dilapidation jobs pushed to you for comparison against a previous report.
        </Text>
        {!jobs && !error && <ActivityIndicator color={colors.accentBlueFg} style={{ marginTop: spacing.xl }} />}
        {error && <Text style={styles.helper}>Couldn't load assigned jobs. Pull down to try again later.</Text>}
        {jobs && jobs.length === 0 && <Text style={styles.helper}>No assigned jobs right now.</Text>}
        {jobs?.map((job) => (
          <Pressable key={job.id} style={({ pressed }) => [styles.card, pressed && styles.cardPressed]} onPress={() => void openJob(job)}>
            <View style={{ flex: 1 }}>
              <Text style={styles.jobTitle}>{job.address || job.jobNo || 'Untitled job'}</Text>
              <Text style={styles.jobMeta}>
                {job.propertyType} · {job.client || 'No client set'}
              </Text>
              {job.started && (
                <Text testID={`started-${job.id}`} style={styles.jobMeta}>
                  {opening?.id === job.id ? (opening.total > 0 ? `Downloading photos ${opening.done} of ${opening.total}…` : 'Opening…') : 'Started · continues from the last saved copy'}
                </Text>
              )}
              <Text style={styles.jobMetaMuted}>
                {job.baselineReport
                  ? `Original report: ${job.baselineReport.originalJobNo ?? '—'}${job.baselineReport.originalDateText ? ` (${job.baselineReport.originalDateText})` : ''}`
                  : `Baseline: ${job.baseline?.jobNo || job.baseline?.address || 'previous report'}`}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          </Pressable>
        ))}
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
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  cardPressed: { backgroundColor: colors.surfaceAlt },
  jobTitle: { ...typography.bodySm, fontWeight: '700', color: colors.textPrimary },
  jobMeta: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  jobMetaMuted: { ...typography.caption, color: colors.accentBlueFg, marginTop: 4 },
});
