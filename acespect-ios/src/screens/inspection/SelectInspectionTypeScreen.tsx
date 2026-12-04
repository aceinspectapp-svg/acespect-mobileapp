import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Pressable } from 'react-native';
import { colors, radius, spacing, typography } from '../../theme';
import { Button, Stepper } from '../../components/ui';
import { InspectionTypeCard } from '../../components/inspection/InspectionTypeCard';
import { PropertyTypeRow } from '../../components/inspection/PropertyTypeRow';
import { StageRow } from '../../components/inspection/StageRow';
import { CONSTRUCTION_STAGES, CONSTRUCTION_STAGE_BY_ID } from '../../constants/constructionStages';
import { ConfirmStartModal } from '../../components/inspection/ConfirmStartModal';
import { INSPECTION_TYPES, PROPERTY_TYPES } from '../../constants/inspectionData';
import { ConstructionStageId, InspectionTypeId, PropertyTypeId } from '../../types/inspection';
import { AppScreenProps } from '../../navigation/types';
import { getAssignedJobs, getReturnedInspections } from '../../services/inspectionApi';
import { useAuth } from '../../context/AuthContext';
import { useInspectionDraft } from '../../context/InspectionDraftContext';
import { loadDraftSnapshot, DraftSnapshot, QueuedSubmission } from '../../services/offlineStorage';
import {
  subscribe as subscribeSyncQueue,
  subscribeProcessing,
  subscribeProgress,
  type SyncProgress,
  retryNowAndReport,
  leaveOutStuckPhotos,
  isWaitingForWifi,
  removeFromQueue,
} from '../../services/syncManager';
import { buildJobSetupDataFromDraft } from '../../utils/jobSetupFromDraft';
import {
  acceptProfileTemplateUpdates,
  describeTemplateProfile,
  getTemplateUpdates,
  TemplateProfileUpdate,
  templateUpdateSignature,
} from '../../services/templateApi';

const STEPS = [
  { label: 'Inspection Type' },
  { label: 'Property Type' },
  { label: 'Begin' },
];
// A Construction Stage inspection adds one step: which of the six stages (or a combined two-stage inspection).
const STAGE_STEPS = [
  { label: 'Inspection Type' },
  { label: 'Property Type' },
  { label: 'Stage' },
  { label: 'Begin' },
];

export function SelectInspectionTypeScreen({
  navigation,
}: AppScreenProps<'SelectInspectionType'>) {
  const [typeId, setTypeId] = useState<InspectionTypeId | null>(null);
  const [propertyId, setPropertyId] = useState<PropertyTypeId | null>(null);
  const [stageId, setStageId] = useState<ConstructionStageId | null>(null);
  const [confirmVisible, setConfirmVisible] = useState(false);

  // Post-Dilapidation jobs admin has pushed to this inspector. Failure is
  // silent -- this is a convenience banner, not core to starting a normal
  // inspection, so it just doesn't show rather than blocking the screen.
  const [assignedCount, setAssignedCount] = useState(0);
  useEffect(() => {
    getAssignedJobs()
      .then((jobs) => setAssignedCount(jobs.length))
      .catch(() => {});
  }, []);

  // Inspections the reviewer sent back to be corrected. Checked each time this screen is shown; a failure just hides the banner.
  const [returnedCount, setReturnedCount] = useState(0);
  useFocusEffect(
    useCallback(() => {
      getReturnedInspections()
        .then((list) => setReturnedCount(list.length))
        .catch(() => {});
    }, []),
  );

  // Pending offline submissions -- inspections finished with no signal,
  // waiting for the sync queue to upload them. See syncManager.ts.
  const [pendingQueue, setPendingQueue] = useState<QueuedSubmission[]>([]);
  useEffect(() => subscribeSyncQueue(setPendingQueue), []);

  // Admin-published template versions not yet accepted. The banner below is
  // the passive "anytime" access point (spec: inspector can accept later from
  // Settings); the alert popup right after it is the ACTIVE notification --
  // "New Inspection Template Available -- use it now or later?" -- fired once
  // per distinct pending update, not on every re-focus of this screen.
  const [templateUpdates, setTemplateUpdates] = useState<TemplateProfileUpdate[]>([]);
  const alertedSignatures = useRef<Record<string, string>>({});
  useFocusEffect(
    useCallback(() => {
      getTemplateUpdates()
        .then((all) => {
          // Construction Stage forms are published one stage at a time and are taken up automatically when an inspection
          // starts (see onConfirmStart), so they never ask the inspector to approve an update.
          const updates = all.filter((u) => u.inspectionType !== 'construction_stage');
          setTemplateUpdates(updates);
          promptForNewUpdates(updates);
        })
        .catch(() => {});
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  // Shows one Alert per not-yet-prompted profile update, one at a time (a
  // second only appears after the first is dismissed) so multiple pending
  // profiles don't stack. "Use Later" leaves it pending -- still visible in
  // the banner and Settings > Template Updates, never forced. "Use Now"
  // accepts it immediately; either way it's remembered as prompted so
  // re-opening this screen doesn't ask again for the same update.
  function promptForNewUpdates(updates: TemplateProfileUpdate[]) {
    const unprompted = updates.filter(
      (u) => alertedSignatures.current[`${u.inspectionType}:${u.propertyType}`] !== templateUpdateSignature(u),
    );
    const [next, ...rest] = unprompted;
    if (!next) return;

    const key = `${next.inspectionType}:${next.propertyType}`;
    const label = describeTemplateProfile(next.inspectionType, next.propertyType);
    Alert.alert(
      'New Inspection Template Available',
      `A new version of the ${label} template is available. Would you like to use it for your inspections now, or continue with your current version for now?`,
      [
        {
          text: 'Use Later',
          style: 'cancel',
          onPress: () => {
            alertedSignatures.current[key] = templateUpdateSignature(next);
            if (rest.length > 0) promptForNewUpdates(rest);
          },
        },
        {
          text: 'Use Now',
          onPress: () => {
            alertedSignatures.current[key] = templateUpdateSignature(next);
            acceptProfileTemplateUpdates(next.inspectionType, next.propertyType)
              .then(() => getTemplateUpdates().then(setTemplateUpdates))
              .catch(() => {})
              .finally(() => {
                if (rest.length > 0) promptForNewUpdates(rest);
              });
          },
        },
      ],
    );
  }

  // Whether a sync pass is currently running -- a pass can legitimately take
  // a while (each photo upload gets up to 120s, and an entry can hold
  // several), and syncManager silently no-ops a retry while one's already in
  // flight. Without this, tapping the banner mid-pass looks like the tap did
  // nothing at all, which is exactly the confusing part.
  const [syncing, setSyncing] = useState(false);
  useEffect(() => subscribeProcessing(setSyncing), []);
  // What the sync is doing right now (which inspection, which photo), so the banner says more than "this can take a minute".
  const [syncProgress, setSyncProgress] = useState<SyncProgress | null>(null);
  useEffect(() => subscribeProgress(setSyncProgress), []);
  const progressText = (p: SyncProgress | null) => (p ? `${p.label}: ${p.step}${p.total > 0 ? ` (${p.done} of ${p.total} photos sent)` : ''}` : 'Starting…');

  // Whether it's the Wi-Fi-only preference (not just "no signal at all")
  // holding the queue back, so the banner doesn't claim "tap to retry" is
  // pointless when it isn't -- an explicit tap still syncs over cellular.
  const [waitingForWifi, setWaitingForWifi] = useState(false);
  useFocusEffect(
    useCallback(() => {
      isWaitingForWifi().then(setWaitingForWifi).catch(() => {});
    }, []),
  );

  // A draft left mid-inspection from a killed/crashed app session (not yet
  // submitted or queued) -- offered here rather than silently discarded, so
  // starting a fresh inspection is a deliberate choice, not an accident.
  const draft = useInspectionDraft();
  const [resumableDraft, setResumableDraft] = useState<DraftSnapshot | null>(null);
  useFocusEffect(
    useCallback(() => {
      loadDraftSnapshot().then(setResumableDraft).catch(() => {});
    }, []),
  );

  const onResumeDraft = () => {
    if (!resumableDraft) return;
    draft.hydrateFromSnapshot(resumableDraft);
    const data = buildJobSetupDataFromDraft(resumableDraft.top, resumableDraft.answers['job-info']);
    navigation.navigate('InspectionSections', { data });
  };

  // Auto-scroll to the Property Type section once an inspection type is picked.
  const scrollRef = useRef<ScrollView>(null);
  const propertyY = useRef(0);
  const stageY = useRef(0);

  const selectedType = useMemo(
    () => INSPECTION_TYPES.find((t) => t.id === typeId) ?? null,
    [typeId],
  );

  // Which property types are valid for the chosen inspection type.
  const applicable = useMemo(
    () => new Set(selectedType?.applicableProperties ?? []),
    [selectedType],
  );

  const needsStage = typeId === 'construction_stage';

  const onSelectType = (id: InspectionTypeId) => {
    setTypeId(id);
    if (id !== 'construction_stage') setStageId(null);
    // Drop an incompatible property selection when the type changes.
    setPropertyId((prev) => {
      const next = INSPECTION_TYPES.find((t) => t.id === id);
      return prev && next?.applicableProperties.includes(prev) ? prev : null;
    });
    // Bring the Property Type section into view so the inspector continues
    // without scrolling manually.
    setTimeout(
      () => scrollRef.current?.scrollTo({ y: Math.max(0, propertyY.current - 16), animated: true }),
      180,
    );
  };

  // Stepper position derives from how far the selection has progressed.
  const currentStep = !typeId ? 0 : !propertyId ? 1 : needsStage ? (!stageId ? 2 : 3) : 2;
  const canBegin = !!typeId && !!propertyId && (!needsStage || (!!stageId && !!CONSTRUCTION_STAGE_BY_ID[stageId]?.available));

  const onSelectProperty = (id: PropertyTypeId) => {
    setPropertyId(id);
    // Bring the stage picker into view so the inspector can carry straight on.
    if (needsStage) setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, stageY.current - 16), animated: true }), 180);
  };

  // Inspector has acknowledged the pre-start checklist — proceed into setup.
  // The draft (sections/answers/photos/templates) lives in a handful of
  // module-level refs keyed only by section key ("job-info", "driveway", ...)
  // -- NOT by inspection/property type -- so without an explicit reset here,
  // starting a genuinely new inspection while an unfinished one is still in
  // memory (app backgrounded rather than force-quit, not resumed via the
  // banner below) would silently carry its answers into the new one, since
  // both use the exact same section keys. A resumable draft still gets a
  // heads-up before it's discarded -- resuming it is what the banner's for.
  const onConfirmStart = () => {
    setConfirmVisible(false);
    const proceed = async () => {
      // Start on the newest Construction Stage forms (Job Information carries each stage's own Stage choices).
      if (typeId === 'construction_stage' && propertyId) await acceptProfileTemplateUpdates('construction_stage', propertyId).catch(() => undefined);
      draft.reset();
      navigation.navigate('JobInformation', {
        selection: { inspectionTypeId: typeId!, propertyTypeId: propertyId!, ...(needsStage && stageId ? { stageId } : {}) },
      });
    };
    if (resumableDraft) {
      Alert.alert(
        'Discard unfinished inspection?',
        `You have an unfinished ${resumableDraft.top.inspectionType} (${resumableDraft.top.propertyType}) inspection from last session. Starting a new one will discard it — this can't be undone.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Discard & Start New',
            style: 'destructive',
            onPress: () => {
              setResumableDraft(null);
              void proceed();
            },
          },
        ],
      );
      return;
    }
    void proceed();
  };

  const { signOut } = useAuth();
  const onSignOut = () => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: () => signOut() },
    ]);
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      <LinearGradient
        colors={[colors.headerGradientFrom, colors.headerGradientTo]}
        style={styles.header}
      >
        <SafeAreaView edges={['top']}>
          <View style={styles.headerTopRow}>
            <Pressable
              onPress={() => navigation.goBack()}
              style={styles.backBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Go back"
            >
              <Ionicons name="arrow-back" size={20} color={colors.white} />
            </Pressable>
            <View style={styles.headerActions}>
              <Pressable
                onPress={() => navigation.navigate('Settings')}
                style={styles.backBtn}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Settings"
              >
                <Ionicons name="settings-outline" size={20} color={colors.white} />
              </Pressable>
              <Pressable
                onPress={onSignOut}
                style={styles.backBtn}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Sign out"
              >
                <Ionicons name="log-out-outline" size={20} color={colors.white} />
              </Pressable>
            </View>
          </View>
          <Text style={styles.overline}>BEGIN INSPECTION</Text>
          <Text style={styles.title}>Select Inspection Type</Text>
          <Text style={styles.subtitle}>
            Choose the type of inspection and property category
          </Text>
          <View style={styles.stepperWrap}>
            <Stepper steps={needsStage ? STAGE_STEPS : STEPS} current={currentStep} />
          </View>
        </SafeAreaView>
      </LinearGradient>

      <ScrollView
        ref={scrollRef}
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        showsVerticalScrollIndicator={false}
      >
        {resumableDraft && (
          <Pressable style={styles.assignedBanner} onPress={onResumeDraft}>
            <Ionicons name="time-outline" size={20} color={colors.accentBlueFg} />
            <Text style={styles.assignedBannerText}>
              Unfinished inspection from last session — tap to resume
            </Text>
            <Ionicons name="chevron-forward" size={18} color={colors.accentBlueFg} />
          </Pressable>
        )}

        {pendingQueue.length > 0 && (
          <Pressable
            style={styles.pendingBanner}
            onPress={() => {
              if (syncing) {
                Alert.alert('Still syncing', `Working on ${progressText(syncProgress)}\n\nIf this stays on the same step for more than 2½ minutes, the app stops it and shows what went wrong.`);
                return;
              }
              setWaitingForWifi(false);
              void retryNowAndReport().then((r) => {
                if (!r.started) {
                  Alert.alert('Still syncing', `Working on ${progressText(syncProgress)}`);
                } else if (r.failed.length === 0) {
                  Alert.alert('Sent', r.sent === 1 ? 'The inspection reached the office.' : `${r.sent} inspections reached the office.`);
                } else {
                  Alert.alert(
                    r.sent > 0 ? `${r.sent} sent, ${r.failed.length} not sent` : 'Not sent',
                    r.failed.map((f) => `${f.label}: ${f.message}`).join('\n\n'),
                  );
                }
              });
            }}
            // `attempts`/`lastError` are already tracked per queued item
            // (syncManager.ts's processQueue) but were never shown anywhere --
            // "it's stuck" had no way to say why. Long-press surfaces exactly
            // what each queued inspection's last failed attempt actually said,
            // without triggering another retry itself. An entry with a huge
            // attempt count (a payload whose local photo file is long gone,
            // say) offers a manual "give up on this one" -- processQueue no
            // longer lets one broken entry block the others behind it, but
            // nothing auto-removes a permanently-failing entry; only a human
            // deciding it's never coming back should.
            onLongPress={() => {
              const lines = pendingQueue.map((q, i) => {
                const label = q.payload.jobNo || q.payload.address || `Inspection ${i + 1}`;
                const attempted = q.attempts > 0
                  ? `${q.attempts} attempt${q.attempts === 1 ? '' : 's'} — ${q.lastError ?? 'no error recorded'}`
                  : 'not attempted yet';
                return `${i + 1}. ${label}\n${attempted}`;
              });
              const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [
                { text: 'OK', style: 'cancel' },
              ];
              // Any queued inspection can be removed at any time (it used to be offered only after 20 failed attempts). Removing is permanent:
              // the inspection on this phone is deleted and never reaches the office, so it asks first.
              pendingQueue.forEach((q, i) => {
                const label = q.payload.jobNo || q.payload.address || `Inspection ${i + 1}`;
                const stuck = q.stuckPhotos?.length ?? 0;
                if (stuck > 0) {
                  buttons.push({
                    text: `Send ${label.length > 18 ? `${label.slice(0, 18)}…` : label} without ${stuck} photo${stuck === 1 ? '' : 's'}`,
                    onPress: () => {
                      Alert.alert(
                        `Send ${label} without ${stuck} photo${stuck === 1 ? '' : 's'}?`,
                        `${stuck === 1 ? 'This photo' : 'These photos'} could not be sent and will not be part of the inspection. ${stuck === 1 ? 'It stays' : 'They stay'} on this phone. Everything else is sent now. If the photo store was only busy, waiting and trying again would send ${stuck === 1 ? 'it' : 'them'} too.`,
                        [
                          { text: 'Keep Trying', style: 'cancel' },
                          { text: 'Send Without', style: 'destructive', onPress: () => { void leaveOutStuckPhotos(q.id).then(() => retryNowAndReport()); } },
                        ],
                      );
                    },
                  });
                }
                buttons.push({
                  text: `Remove ${label.length > 24 ? `${label.slice(0, 24)}…` : label}`,
                  style: 'destructive',
                  onPress: () => {
                    Alert.alert(
                      `Remove ${label}?`,
                      `${label} will be permanently deleted from this phone and will never reach the office. Only do this if it is a test, or the office already has it.`,
                      [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Delete permanently', style: 'destructive', onPress: () => void removeFromQueue(q.id) },
                      ],
                    );
                  },
                });
              });
              Alert.alert('Pending sync details', lines.join('\n\n'), buttons);
            }}
          >
            {syncing ? (
              <ActivityIndicator size="small" color={colors.warning} />
            ) : (
              <Ionicons name="cloud-upload-outline" size={20} color={colors.warning} />
            )}
            <Text style={styles.pendingBannerText}>
              {syncing
                ? `Syncing ${pendingQueue.length} inspection${pendingQueue.length === 1 ? '' : 's'} — ${progressText(syncProgress)}`
                : `${pendingQueue.length} inspection${pendingQueue.length === 1 ? '' : 's'} NOT SENT YET${
                    waitingForWifi ? ' — waiting for Wi-Fi (tap to send now anyway)' : ' — tap to send now'
                  } (long-press for details)`}
            </Text>
          </Pressable>
        )}

        {returnedCount > 0 && (
          <Pressable testID="returned-banner" style={[styles.assignedBanner, styles.returnedBanner]} onPress={() => navigation.navigate('ReturnedInspections')}>
            <Ionicons name="arrow-undo-outline" size={20} color="#9a3412" />
            <Text style={[styles.assignedBannerText, styles.returnedBannerText]}>
              {returnedCount} inspection{returnedCount === 1 ? '' : 's'} returned for changes — tap to open
            </Text>
            <Ionicons name="chevron-forward" size={18} color="#9a3412" />
          </Pressable>
        )}

        {assignedCount > 0 && (
          <Pressable style={styles.assignedBanner} onPress={() => navigation.navigate('AssignedJobs')}>
            <Ionicons name="briefcase-outline" size={20} color={colors.accentBlueFg} />
            <Text style={styles.assignedBannerText}>
              {assignedCount} assigned job{assignedCount === 1 ? '' : 's'} waiting — tap to continue
            </Text>
            <Ionicons name="chevron-forward" size={18} color={colors.accentBlueFg} />
          </Pressable>
        )}

        {templateUpdates.length > 0 && (
          <Pressable style={styles.assignedBanner} onPress={() => navigation.navigate('TemplateUpdates')}>
            <Ionicons name="document-text-outline" size={20} color={colors.accentBlueFg} />
            <Text style={styles.assignedBannerText}>
              New inspection template{templateUpdates.length === 1 ? '' : 's'} available — tap to review
            </Text>
            <Ionicons name="chevron-forward" size={18} color={colors.accentBlueFg} />
          </Pressable>
        )}

        <SectionHeader index={1} title="INSPECTION TYPE" />
        {INSPECTION_TYPES.map((type) => (
          <InspectionTypeCard
            key={type.id}
            type={type}
            selected={typeId === type.id}
            onPress={() => onSelectType(type.id)}
          />
        ))}

        <View style={{ height: spacing.md }} />

        <View onLayout={(e) => { propertyY.current = e.nativeEvent.layout.y; }}>
          <SectionHeader index={2} title="PROPERTY TYPE" />
          {PROPERTY_TYPES.map((property) => {
            const disabled = !!selectedType && !applicable.has(property.id);
            return (
              <PropertyTypeRow
                key={property.id}
                property={property}
                selected={propertyId === property.id}
                disabled={disabled}
                onPress={() => onSelectProperty(property.id)}
              />
            );
          })}
        </View>

        {needsStage && (
          <View onLayout={(e) => { stageY.current = e.nativeEvent.layout.y; }} style={!propertyId ? styles.waiting : undefined}>
            <View style={{ height: spacing.md }} />
            <SectionHeader index={3} title="CONSTRUCTION STAGE" />
            {!propertyId && <Text style={styles.waitingHint}>Choose a property type first</Text>}
            {propertyId && CONSTRUCTION_STAGES.map((stage, i) => (
              <React.Fragment key={stage.id}>
                {stage.combo && !CONSTRUCTION_STAGES[i - 1]?.combo && <Text style={styles.comboHint}>Doing two stages in one visit? Use a combined inspection</Text>}
                <StageRow stage={stage} index={i} selected={stageId === stage.id} onPress={() => setStageId(stage.id)} />
              </React.Fragment>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Sticky footer CTA */}
      <SafeAreaView edges={['bottom']} style={styles.footer}>
        <Button
          label="Begin Inspection"
          disabled={!canBegin}
          onPress={() => canBegin && setConfirmVisible(true)}
        />
        {!canBegin && (
          <Text style={styles.footerHint}>
            {!typeId ? 'Select an inspection type to continue' : !propertyId ? 'Select a property type to continue' : 'Select the construction stage to continue'}
          </Text>
        )}
      </SafeAreaView>

      <ConfirmStartModal
        visible={confirmVisible}
        onCancel={() => setConfirmVisible(false)}
        onConfirm={onConfirmStart}
      />
    </View>
  );
}

function SectionHeader({ index, title }: { index: number; title: string }) {
  return (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionBadge}>
        <Text style={styles.sectionBadgeText}>{index}</Text>
      </View>
      <Text style={styles.sectionTitle}>{title}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { paddingHorizontal: spacing.xxl, paddingBottom: spacing.xl },
  headerTopRow: { marginTop: spacing.sm, flexDirection: 'row', justifyContent: 'space-between' },
  headerActions: { flexDirection: 'row', gap: spacing.sm },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  overline: {
    ...typography.overline,
    color: colors.textOnDarkMuted,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  title: { ...typography.h2, color: colors.white, textAlign: 'center', marginTop: 2 },
  subtitle: {
    ...typography.bodySm,
    color: colors.textOnDarkMuted,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  stepperWrap: { marginTop: spacing.xl },
  body: { flex: 1 },
  bodyContent: { padding: spacing.xl, paddingBottom: spacing.xxxl },
  assignedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.lg,
    gap: spacing.sm,
  },
  assignedBannerText: { ...typography.bodySm, fontWeight: '600', color: colors.accentBlueFg, flex: 1 },
  returnedBanner: { backgroundColor: '#fff7ed', borderColor: '#fed7aa' },
  returnedBannerText: { color: '#9a3412' },
  pendingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.warning + '1a',
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.lg,
    gap: spacing.sm,
  },
  pendingBannerText: { ...typography.bodySm, fontWeight: '600', color: colors.warning, flex: 1 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.lg },
  sectionBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.stepActive,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  sectionBadgeText: { color: colors.white, fontSize: 12, fontWeight: '700' },
  sectionTitle: { ...typography.sectionTitle, color: colors.textPrimary },
  footer: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    backgroundColor: colors.background,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  waiting: { opacity: 0.5 },
  waitingHint: { ...typography.caption, color: colors.textMuted, marginBottom: spacing.md },
  comboHint: { ...typography.caption, color: colors.textMuted, marginTop: spacing.sm, marginBottom: spacing.md },
  footerHint: {
    ...typography.caption,
    color: colors.accentBlueFg,
    textAlign: 'center',
    marginTop: spacing.md,
  },
});
