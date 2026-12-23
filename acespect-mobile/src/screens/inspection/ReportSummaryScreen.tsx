import React, { useRef, useState } from 'react';
import { originalInMemory, postDilapGroups } from '../../services/postDilap';
import {
  ActivityIndicator,
  Alert,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import { useNetworkState } from 'expo-network';
import { colors, radius, shadows, spacing, typography } from '../../theme';
import { getSectionGroupsForProperty } from '../../constants/inspectionSections';
import { INSPECTION_TYPES } from '../../constants/inspectionData';
import { AppScreenProps } from '../../navigation/types';
import { useInspectionDraft, type SubmitPayload } from '../../context/InspectionDraftContext';
import { runSubmission, enqueueSubmission, receiptMatches } from '../../services/syncManager';
import { heldCopy, heldText, isStaleCopy, markHeld, staleDetails, type HeldCopy } from '../../services/serverCopy';
import { unsentPartOf } from '../../services/liveSync';
import { reportProblem, reportStep } from '../../services/problemReport';
import { beginCorrelation, recordEvent } from '../../services/auditEvents';
import { countOf, describeCount, handOverSubmit, queueSubmitAfterSync, syncInspection, unsentOf } from '../../services/submitAfterSync';
import { recordExit } from '../../services/inspectionExit';
import { PhotoBackupBar } from '../../components/inspection/PhotoBackupBar';
import { JobSetupData } from '../../types/jobSetup';

const PROPERTY_LABELS: Record<string, string> = {
  residential_house: 'Residential House',
  apartment: 'Apartment',
  commercial_properties: 'Commercial Properties',
  public_assets: 'Public Assets',
};

/* ─── Signature pad (touch-draw via PanResponder + SVG) ────────────── */
function SignaturePad({ onChange }: { onChange: (signed: boolean) => void }) {
  const [paths, setPaths] = useState<string[]>([]);
  const currentRef = useRef('');
  const [current, setCurrent] = useState('');

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        const { locationX, locationY } = e.nativeEvent;
        const x = locationX.toFixed(1);
        const y = locationY.toFixed(1);
        // Seed with a zero-length line so a tap that never moves still draws a
        // round dot (strokeLinecap) rather than nothing -- otherwise the pad
        // reads as "signed" while looking blank.
        currentRef.current = `M${x},${y} L${x},${y}`;
        setCurrent(currentRef.current);
        onChange(true);
      },
      onPanResponderMove: (e) => {
        const { locationX, locationY } = e.nativeEvent;
        currentRef.current += ` L${locationX.toFixed(1)},${locationY.toFixed(1)}`;
        setCurrent(currentRef.current);
      },
      onPanResponderRelease: () => {
        // Read the stroke into a local BEFORE clearing the ref: `setPaths`'s
        // updater runs at render time, so a `() => [...prev, currentRef.current]`
        // closure would read the ref after the line below had already emptied
        // it -- committing an empty path and making the signature vanish the
        // moment the finger lifted.
        const stroke = currentRef.current;
        currentRef.current = '';
        setCurrent('');
        if (stroke) setPaths((prev) => [...prev, stroke]);
      },
    }),
  ).current;

  const clear = () => {
    setPaths([]);
    currentRef.current = '';
    setCurrent('');
    onChange(false);
  };

  const hasSigned = paths.length > 0 || current.length > 0;

  return (
    <View>
      <View style={[styles.sigPad, hasSigned && styles.sigPadSigned]} {...pan.panHandlers}>
        <Svg style={StyleSheet.absoluteFill}>
          {paths.map((d, i) => (
            <Path key={i} d={d} stroke={colors.textPrimary} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          ))}
          {current ? (
            <Path d={current} stroke={colors.textPrimary} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          ) : null}
        </Svg>
        {!hasSigned && (
          <View style={styles.sigPlaceholder} pointerEvents="none">
            <Ionicons name="pencil-outline" size={18} color={colors.textMuted} />
            <Text style={styles.sigPlaceholderText}>Sign here</Text>
          </View>
        )}
      </View>
      <Pressable onPress={clear} style={styles.sigClear} hitSlop={6}>
        <Ionicons name="refresh-outline" size={12} color={colors.textMuted} />
        <Text style={styles.sigClearText}>Clear signature</Text>
      </Pressable>
    </View>
  );
}

/* ─── Stat card ────────────────────────────────────────────────────── */
function StatCard({ value, label, color, icon }: { value: string | number; label: string; color: string; icon: keyof typeof Ionicons.glyphMap }) {
  return (
    <View style={styles.statCard}>
      <View style={[styles.statIcon, { backgroundColor: color + '22' }]}>
        <Ionicons name={icon} size={15} color={color} />
      </View>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

/* ─── Screen ───────────────────────────────────────────────────────── */
export function ReportSummaryScreen({ navigation, route }: AppScreenProps<'ReportSummary'>) {
  const { completed } = route.params;
  const [confirmed, setConfirmed] = useState<'yes' | 'no' | null>(null);
  const [signed, setSigned] = useState(false);
  const draft = useInspectionDraft();
  const [submitting, setSubmitting] = useState(false);
  const startedRef = useRef(false);
  const [submitStatus, setSubmitStatus] = useState('');

  // `route.params.data` has been seen arriving undefined here -- every
  // caller does pass it, but `navigate({..., merge: true})` folds new params
  // into whatever's already on this screen's existing stack entry rather
  // than replacing it wholesale, so a path that reaches this screen without
  // ever having merged `data` in leaves it missing despite every call site
  // looking correct in isolation. Rather than crash (`data.selection...`)
  // or silently show an empty report, this rebuilds the same shape from the
  // draft's own state -- `getTop()` for the ids, the Job Information
  // section's own persisted answers for everything else -- which is what
  // every other screen already treats as the authoritative source anyway.
  const { propertyTypeId, inspectionTypeId } = draft.getTop();
  const jobAnswers = draft.getAnswers('job-info');
  const asStr = (v: unknown): string => (typeof v === 'string' ? v : '');
  const data: JobSetupData = route.params.data ?? {
    selection: { propertyTypeId: propertyTypeId ?? '', inspectionTypeId: inspectionTypeId ?? '' },
    details: {
      jobNumber: asStr(jobAnswers?.jobNumber),
      inspectionDate: asStr(jobAnswers?.inspectionDate),
      clientName: asStr(jobAnswers?.clientName),
      inspectionAddress: asStr(jobAnswers?.inspectionAddress),
      assignedInspector: asStr(jobAnswers?.assignedInspector),
      gpsConfirmed: !!asStr(jobAnswers?.inspectionAddress).trim(),
    },
    weather: Array.isArray(jobAnswers?.weather) ? (jobAnswers!.weather as unknown as string[]).join(', ') : asStr(jobAnswers?.weather),
    usedAsBusiness: (asStr(jobAnswers?.usedAsBusiness) || 'no') as JobSetupData['usedAsBusiness'],
    systemStatus: { startedAt: '', gpsLocation: '', photoSequence: '', cloudSync: 'Offline', offlineSave: 'Inactive' },
  };

  const { baselineReportId, assignmentId } = draft.getTop();
  const postDilapOriginal = baselineReportId ? originalInMemory(assignmentId) : undefined;
  const sectionGroups = postDilapOriginal
    ? postDilapGroups(postDilapOriginal)
    : getSectionGroupsForProperty(
        data.selection.propertyTypeId,
        data.selection.inspectionTypeId,
        data.selection.stageId ?? draft.getTop().stageId,
      );
  const sections = sectionGroups.flatMap((g) => g.sections);
  const totalSections = sections.length;

  const completedCount = sections.filter((s) => completed[s.id]).length;
  const remaining = totalSections - completedCount;
  const pct = totalSections ? Math.round((completedCount / totalSections) * 100) : 0;

  const inspectionTypeLabel =
    INSPECTION_TYPES.find((t) => t.id === data.selection.inspectionTypeId)?.title ?? data.selection.inspectionTypeId;

  const canSubmit = confirmed === 'yes' && signed;

  const net = useNetworkState();
  // Only a phone that reports NO connection at all is treated as offline. `isInternetReachable` is the system's own background check and
  // reads false whenever that check is slow or fails -- typically after a long run of photo uploads has filled the connection -- even
  // though the network works. Trusting it sent finished inspections straight to the queue ("No connection right now") without a single
  // attempt. If the network really is down the attempt fails quickly and the inspection is queued exactly the same way.
  const isOnline = net.isConnected !== false;

  /** Back to the screen as it was: Submit can be pressed again. */
  const stopHere = () => {
    startedRef.current = false;
    setSubmitting(false);
    setSubmitStatus('');
  };

  /** A question with Cancel and one action: true when the action was chosen. */
  const ask = (title: string, message: string, action: string) =>
    new Promise<boolean>((done) =>
      Alert.alert(title, message, [
        { text: 'Cancel', style: 'cancel', onPress: () => done(false) },
        { text: action, onPress: () => done(true) },
      ], { cancelable: true, onDismiss: () => done(false) }),
    );

  /**
   * Sends what of this inspection is not on the server yet, showing how far it is. True once the server has confirmed all of it (the submit
   * may go now). Without a connection the submit is kept on the phone and sent by itself after the sync; when something cannot be sent,
   * nothing is submitted and the inspector can retry.
   */
  const syncFirst = async (draftId: string, payload: SubmitPayload, goHome: () => void, olderCopy: (h?: HeldCopy) => Promise<void>): Promise<boolean> => {
    for (;;) {
      setSubmitStatus('Sending to the server…');
      const outcome = await syncInspection(draftId, (done, total) => setSubmitStatus(`Sending to the server: ${done} of ${total}…`));
      if (outcome.ok) {
        await handOverSubmit(draftId, payload, 'now');
        setSubmitStatus('');
        return true;
      }
      if (outcome.held) {
        await olderCopy(await heldCopy(draftId));
        return false;
      }
      if (outcome.offline) {
        await queueSubmitAfterSync(draftId, payload, outcome.left);
        await recordExit('submit');
        await draft.closeCurrent();
        setSubmitting(false);
        setSubmitStatus('');
        Alert.alert(
          'Waiting for connection – will submit after sync',
          `${describeCount(outcome.left)} of this inspection are not on the server yet. They stay on this phone and are sent when it is back online; the inspection is then submitted by itself. Until then it is listed under "Unfinished inspections".`,
          [{ text: 'OK', onPress: goHome }],
          { cancelable: false },
        );
        return false;
      }
      const n = countOf(outcome.left);
      recordEvent('submit.blocked_unsynced', {
        inspectionId: payload.id, jobNo: payload.jobNo, severity: 'warning',
        message: `Not submitted: ${n} item${n === 1 ? '' : 's'} could not be sent`, metadata: { ...outcome.left, reason: 'failed', error: outcome.error ?? null },
      });
      const again = await ask(
        `Not submitted – ${n} item${n === 1 ? '' : 's'} could not be sent`,
        `${describeCount(outcome.left)} did not reach the server${outcome.error ? ` (${outcome.error})` : ''}. Nothing was submitted, and everything is still on this phone.`,
        'Retry',
      );
      if (!again) {
        stopHere();
        return false;
      }
    }
  };

  const onGenerate = async () => {
    // A second tap (or one made after a failed attempt cleared the draft) must never send a blank inspection under this job number.
    if (!canSubmit || submitting || startedRef.current) return;
    startedRef.current = true;
    setSubmitting(true);
    beginCorrelation(); // everything this attempt does -- on the phone and at the server -- carries one id
    reportStep('submit pressed', { inspectionId: draft.getFolderId(), jobNo: data.details.jobNumber, online: isOnline, connected: net.isConnected, reachable: net.isInternetReachable, type: String(net.type) });

    // Build the structured payload from the section draft once, with photos
    // left as local `file://` URIs -- uploading happens inside
    // `runSubmission`, shared with the offline sync queue, so both the "try
    // now" and "queue for later" paths below can hand it the exact same
    // payload. Built outside the try/catch so a failed live attempt can
    // still enqueue this (fully-populated) payload rather than a half-built
    // one reconstructed from scratch.
    const inspectionId = draft.getFolderId();
    const payload = draft.buildPayload((u) => u);
    // Nothing but Job Information in the draft: there is no inspection to send. (This happened when a failed attempt had already moved the
    // inspection into the sync queue and cleared the draft, and the Submit button was pressed again: a blank one was saved under the same job.)
    if (!payload.sections.some((s) => s.key !== 'job-info')) {
      reportStep('submit stopped: no sections saved', { inspectionId: draft.getFolderId(), jobNo: data.details.jobNumber });
      startedRef.current = false;
      setSubmitting(false);
      Alert.alert(
        'Nothing to submit',
        'No inspection sections are saved on this device. If the inspection was already sent, or is waiting in the sync queue (the orange banner on the first screen), it does not need to be submitted again.',
      );
      return;
    }
    // Reuse the same id photos get uploaded under, so the created row's
    // Egnyte folder matches without needing anything moved.
    payload.id = inspectionId;
    payload.inspectionType = inspectionTypeLabel;
    payload.propertyType =
      PROPERTY_LABELS[data.selection.propertyTypeId] ?? data.selection.propertyTypeId;
    payload.jobNo = data.details.jobNumber;
    payload.address = data.details.inspectionAddress;
    payload.client = data.details.clientName;
    payload.date = data.details.inspectionDate;
    payload.overallProgress = pct;

    if (!payload.sections.some((s) => s.key === 'job-info')) {
      payload.sections.unshift({
        key: 'job-info',
        name: 'Job Information',
        icon: '📋',
        order: 0,
        status: 'complete',
        reportText: `Inspection conducted at ${data.details.inspectionAddress}.`,
        fields: {
          clientName: data.details.clientName,
          jobNo: data.details.jobNumber,
          date: data.details.inspectionDate,
          weather: data.weather,
          inspector: data.details.assignedInspector,
        },
      });
    }

    // After any outcome here, the inspector is done with this inspection --
    // unwind the whole stack back to the very first screen so the next
    // action is naturally "start a new inspection", not lingering on the
    // just-submitted one's hub.
    const goHome = () => navigation.popToTop();

    // An older copy than the server's (the inspection was carried on on another device): never submitted. It stays on the phone, read-only,
    // and is not taken off the list (services/serverCopy.ts).
    const olderCopy = async (h?: HeldCopy) => {
      setSubmitting(false);
      Alert.alert('Not submitted: older copy', `${h ? heldText(h) : 'This inspection was changed on another device since this copy was saved.'} Open "Unfinished inspections" and use Continue to carry on from the newer copy.`, [{ text: 'OK' }]);
    };
    const heldNow = await heldCopy(draft.getTop().draftId);
    if (heldNow) return olderCopy(heldNow);

    // Everything of this inspection must be on the server before it is submitted (services/submitAfterSync.ts).
    const draftId = draft.getTop().draftId;
    await draft.flush();
    const unsent = await unsentOf(draftId);
    if (countOf(unsent) > 0) {
      reportStep('submit held: not everything sent yet', { inspectionId: payload.id, jobNo: payload.jobNo, ...unsent });
      recordEvent('submit.blocked_unsynced', {
        inspectionId: payload.id, jobNo: payload.jobNo, severity: 'notice',
        message: `Submit held: ${describeCount(unsent)} not on the server yet`, metadata: { ...unsent, reason: 'unsent' },
      });
      const go = await ask('Not everything has been sent yet', `Not everything has been sent yet: ${describeCount(unsent)}. Submit will happen automatically once they're sent.`, 'Sync and submit');
      if (!go) return stopHere();
      if (!(await syncFirst(draftId, payload, goHome, olderCopy))) return;
    }

    // No signal at all -- don't bother attempting uploads that would just
    // hang/time out. Save the finished inspection for the sync queue to pick
    // up the moment connectivity returns (foreground-triggered; see
    // syncManager.ts) and let the inspector move on to their next job.
    if (!isOnline) {
      reportStep('submit queued: phone reports no connection', { inspectionId: payload.id, jobNo: payload.jobNo, sections: payload.sections.length });
      await enqueueSubmission(payload);
      await recordExit('submit');
      draft.finishCurrent();
      setSubmitting(false);
      Alert.alert(
        'NOT SENT YET — saved on this device',
        "No connection right now. This inspection has NOT reached the office. It will upload automatically once you're back online; the orange banner on the first screen shows it until it has.",
        [{ text: 'OK', onPress: goHome }],
        { cancelable: false },
      );
      return;
    }

    try {
      setSubmitStatus(payload.sections.some((s) => (s.photos?.length ?? 0) > 0) ? 'Uploading photos…' : 'Saving inspection…');
      const res = await runSubmission(payload);
      reportStep('submit finished', { inspectionId: payload.id, jobNo: payload.jobNo, sections: res.receipt?.sections, photos: res.receipt?.photos, skipped: res.skippedPhotos ?? 0 });
      const ok = receiptMatches(payload, res);
      await recordExit('submit');
      Alert.alert(
        ok ? 'Sent ✓' : 'Sent — please check',
        ok
          ? `The server confirmed ${res.receipt!.sections} section${res.receipt!.sections === 1 ? '' : 's'} and ${res.receipt!.photos} photo${res.receipt!.photos === 1 ? '' : 's'} (ref ${res.inspectionId.slice(0, 8)}…).${res.skippedPhotos ? ` ${res.skippedPhotos} photo${res.skippedPhotos === 1 ? ' was' : 's were'} left out because ${res.skippedPhotos === 1 ? 'it' : 'they'} could not be read or ${res.skippedPhotos === 1 ? 'is' : 'are'} no longer on this phone.` : ''} Review it on your dashboard, then finalize it to send for review.`
          : `The server saved the inspection (ref ${res.inspectionId.slice(0, 8)}…) but its copy may be incomplete${res.receipt && payload.expected ? ` (sent ${payload.expected.sections} sections / ${payload.expected.photos} photos, stored ${res.receipt.sections} / ${res.receipt.photos})` : ''}. The office has been told; open it on your dashboard to check.`,
        [{ text: 'OK', onPress: () => { draft.finishCurrent(); goHome(); } }],
        { cancelable: false },
      );
    } catch (err) {
      if (isStaleCopy(err)) {
        const id = draft.getTop().draftId;
        await markHeld(id, { reason: 'newer-elsewhere', ...staleDetails(err), rowId: payload.assignmentId ?? payload.id ?? id, unsent: await unsentPartOf(id) });
        return olderCopy(await heldCopy(id));
      }
      // A live attempt failed partway (e.g. connection dropped mid-upload) --
      // rather than a dead-end "Submit failed" with no recovery, save it the
      // same way an offline submit would be and let the sync queue retry.
      reportProblem('submit', err, { inspectionId: payload.id, jobNo: payload.jobNo, sections: payload.sections.length, photos: payload.expected?.photos });
      await enqueueSubmission(payload);
      await recordExit('submit');
      draft.finishCurrent();
      const e = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
      Alert.alert(
        'NOT SENT YET — saved on this device',
        `The inspection did not reach the server (${e?.response?.data?.error?.message ?? e?.message ?? 'connection issue'}). It is kept safely on this phone and will retry automatically; the orange banner on the first screen shows it until it has been sent. Do not submit it again.`,
        [{ text: 'OK', onPress: goHome }],
        // Tapping outside the box must not dismiss it: staying on this screen leaves Submit pressable on an already-cleared draft.
        { cancelable: false },
      );
    } finally {
      setSubmitting(false);
      setSubmitStatus('');
    }
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      <LinearGradient colors={[colors.headerGradientFrom, colors.headerGradientTo]} style={styles.header}>
        <SafeAreaView edges={['top']}>
          <View style={styles.headerRow}>
            <Pressable onPress={() => navigation.goBack()} style={styles.iconBtn} hitSlop={8} accessibilityLabel="Back">
              <Ionicons name="arrow-back" size={18} color={colors.white} />
            </Pressable>
            <View style={styles.titleWrap}>
              <Text style={styles.title}>Report Summary</Text>
              <Text style={styles.subtitle}>{inspectionTypeLabel} Report</Text>
            </View>
            <Pressable onPress={() => navigation.popToTop()} style={styles.iconBtn} hitSlop={8} accessibilityLabel="Home">
              <Ionicons name="home-outline" size={16} color={colors.white} />
            </Pressable>
          </View>
        </SafeAreaView>
      </LinearGradient>

      <ScrollView keyboardShouldPersistTaps="handled" style={styles.body} contentContainerStyle={styles.bodyContent} showsVerticalScrollIndicator={false}>
        {/* Stats */}
        <View style={styles.statsRow}>
          <StatCard value={completedCount} label="Completed" color={colors.success} icon="checkmark-circle-outline" />
          <StatCard value={remaining} label="Remaining" color={colors.warning} icon="time-outline" />
          <StatCard value={`${pct}%`} label="Progress" color={colors.barBlue} icon="stats-chart-outline" />
        </View>

        {/* Inspection details */}
        <View style={styles.card}>
          <SectionTitle label="Inspection Details" />
          {[
            { label: 'Property', value: data.details.inspectionAddress },
            { label: 'Inspector', value: data.details.assignedInspector },
            { label: 'Date', value: data.details.inspectionDate },
            { label: 'Inspection Type', value: inspectionTypeLabel },
            { label: 'Reference', value: data.details.jobNumber },
          ].map((r, i, arr) => (
            <View key={r.label} style={[styles.detailRow, i < arr.length - 1 && styles.detailRowBorder]}>
              <Text style={styles.detailLabel}>{r.label}</Text>
              <Text style={styles.detailValue} numberOfLines={2}>{r.value}</Text>
            </View>
          ))}
        </View>

        {/* Section overview (real completion) */}
        <View style={styles.card}>
          <SectionTitle label="Section Overview" />
          <Text style={styles.overviewMeta}>{completedCount} of {totalSections} sections completed</Text>
          {sectionGroups.map((group) => (
            <View key={group.title} style={styles.group}>
              <View style={styles.groupTag}>
                <Text style={styles.groupTagText}>{group.title.toUpperCase()}</Text>
              </View>
              {group.sections.map((section) => {
                const done = !!completed[section.id];
                return (
                  <View key={section.id} style={styles.sectionRow}>
                    <Ionicons
                      name={done ? 'checkmark-circle' : 'ellipse-outline'}
                      size={16}
                      color={done ? colors.success : colors.textMuted}
                    />
                    <Text style={styles.sectionName}>{section.number}. {section.title}</Text>
                    <View style={[styles.statusPill, done ? styles.pillDone : styles.pillPending]}>
                      <Text style={[styles.pillText, done ? styles.pillTextDone : styles.pillTextPending]}>
                        {done ? 'Complete' : 'Pending'}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          ))}
        </View>

        {/* Inspector declaration — Confirm / Decline (no free text) */}
        <View style={styles.card}>
          {submitting && (
            <View style={styles.declOverlay}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.declOverlayText}>{submitStatus || 'Submitting…'}</Text>
            </View>
          )}
          <PhotoBackupBar />
          <SectionTitle label="Inspector Declaration" />
          <Text style={styles.declText}>
            I confirm this report accurately reflects the conditions observed at the property on the date of inspection.
          </Text>
          <View style={styles.row}>
            <Pressable
              onPress={() => setConfirmed('yes')}
              style={[styles.declBtn, confirmed === 'yes' && styles.declBtnYes]}
              accessibilityRole="radio"
              accessibilityState={{ selected: confirmed === 'yes' }}
            >
              <Ionicons name="checkmark-circle" size={16} color={confirmed === 'yes' ? colors.white : colors.success} />
              <Text style={[styles.declBtnText, confirmed === 'yes' && styles.declBtnTextActive]}>I Confirm</Text>
            </Pressable>
            <Pressable
              onPress={() => setConfirmed('no')}
              style={[styles.declBtn, confirmed === 'no' && styles.declBtnNo]}
              accessibilityRole="radio"
              accessibilityState={{ selected: confirmed === 'no' }}
            >
              <Ionicons name="close-circle" size={16} color={confirmed === 'no' ? colors.white : colors.danger} />
              <Text style={[styles.declBtnText, confirmed === 'no' && styles.declBtnTextActive]}>Do Not Confirm</Text>
            </Pressable>
          </View>

          {confirmed === 'no' && (
            <Text style={styles.declWarn}>You must confirm the declaration to submit the report.</Text>
          )}

          <Text style={styles.sigLabel}>Inspector Signature</Text>
          <SignaturePad onChange={setSigned} />
        </View>

        {/* Submit */}
        <Pressable onPress={onGenerate} disabled={!canSubmit || submitting} style={[styles.submitBtn, (!canSubmit || submitting) && styles.submitBtnDisabled]}>
          {submitting ? (
            <ActivityIndicator size="small" color={colors.white} />
          ) : (
            <Ionicons name="document-text-outline" size={18} color={colors.white} />
          )}
          <Text style={styles.submitText}>
            {submitting ? (submitStatus || 'Submitting…') : canSubmit ? 'Save to Dashboard' : 'Confirm & Sign to Continue'}
          </Text>
        </Pressable>

        <Pressable onPress={() => navigation.goBack()} disabled={submitting} style={styles.draftBtn}>
          <Text style={styles.draftText}>Save as Draft</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

function SectionTitle({ label }: { label: string }) {
  return (
    <View style={styles.sectionTitleRow}>
      <View style={styles.sectionTitleBar} />
      <Text style={styles.sectionTitleText}>{label.toUpperCase()}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },

  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.sm },
  iconBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  titleWrap: { flex: 1, alignItems: 'center', paddingHorizontal: spacing.sm },
  title: { ...typography.h3, color: colors.white, fontSize: 17 },
  subtitle: { ...typography.caption, color: colors.textOnDarkMuted, marginTop: 1 },

  body: { flex: 1 },
  bodyContent: { padding: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },

  /* Stats */
  statsRow: { flexDirection: 'row', gap: spacing.sm },
  statCard: { flex: 1, alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.lg, paddingVertical: spacing.md, ...shadows.card },
  statIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xs },
  statValue: { ...typography.h3, color: colors.textPrimary, fontSize: 18 },
  statLabel: { fontSize: 10, fontWeight: '600', color: colors.textMuted, marginTop: 1 },

  /* Card */
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.lg, ...shadows.card },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  sectionTitleBar: { width: 3, height: 14, borderRadius: 2, backgroundColor: colors.barBlue },
  sectionTitleText: { ...typography.sectionTitle, color: colors.textSecondary, letterSpacing: 0.5 },

  /* Detail rows */
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', paddingVertical: spacing.sm, gap: spacing.md },
  detailRowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  detailLabel: { ...typography.bodySm, color: colors.textMuted },
  detailValue: { ...typography.bodySm, fontWeight: '700', color: colors.textPrimary, flex: 1, textAlign: 'right' },

  /* Section overview */
  overviewMeta: { ...typography.caption, color: colors.textMuted, marginBottom: spacing.md },
  group: { marginBottom: spacing.md },
  groupTag: { alignSelf: 'flex-start', backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 2, marginBottom: spacing.xs },
  groupTagText: { fontSize: 9, fontWeight: '700', letterSpacing: 0.5, color: colors.textSecondary },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  sectionName: { ...typography.bodySm, color: colors.textPrimary, flex: 1 },
  statusPill: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill },
  pillDone: { backgroundColor: colors.accentGreen },
  pillPending: { backgroundColor: colors.surfaceAlt },
  pillText: { fontSize: 10, fontWeight: '700' },
  pillTextDone: { color: colors.barGreen },
  pillTextPending: { color: colors.textMuted },

  /* Declaration */
  declOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: radius.lg,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    zIndex: 10,
  },
  declOverlayText: { ...typography.bodySm, fontWeight: '700', color: colors.textSecondary },
  declText: { ...typography.bodySm, color: colors.textSecondary, lineHeight: 19, marginBottom: spacing.md },
  declBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  declBtnYes: { borderColor: colors.success, backgroundColor: colors.success },
  declBtnNo: { borderColor: colors.danger, backgroundColor: colors.danger },
  declBtnText: { ...typography.bodySm, fontWeight: '700', color: colors.textSecondary },
  declBtnTextActive: { color: colors.white },
  declWarn: { ...typography.caption, color: colors.danger, marginTop: spacing.sm },

  /* Signature */
  sigLabel: { ...typography.label, fontWeight: '700', color: colors.textSecondary, marginTop: spacing.lg, marginBottom: spacing.sm },
  sigPad: { height: 140, borderRadius: radius.md, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  sigPadSigned: { borderColor: colors.success },
  sigPlaceholder: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 2 },
  sigPlaceholderText: { ...typography.caption, color: colors.textMuted },
  sigClear: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: spacing.xs, paddingVertical: 2 },
  sigClearText: { ...typography.caption, color: colors.textMuted },

  /* Submit */
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.primary,
    ...shadows.card,
  },
  submitBtnDisabled: { backgroundColor: colors.disabledBg },
  submitText: { ...typography.body, fontWeight: '700', color: colors.white },
  draftBtn: {
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  draftText: { ...typography.bodySm, fontWeight: '700', color: colors.textSecondary },
});
