import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing, typography } from '../../theme';
import { useInspectionDraft } from '../../context/InspectionDraftContext';
import type { DraftSnapshot } from '../../services/offlineStorage';
import { draftSpace, formatBytes, listDrafts, loadDraft, startedOnPhone, type DraftSpace, type DraftSummary } from '../../services/drafts';
import { getCurrentUserId, subscribeCurrentUser } from '../../services/owner';
import { unsentByDraft, type DraftUnsent } from '../../services/unsent';
import { allHeld, heldText, subscribeHeld, type HeldCopy } from '../../services/serverCopy';
import { getInProgressInspections, type InProgressInspection } from '../../services/inspectionApi';
import { continueOnThisPhone, PhotoDownloadFailed } from '../../services/returnedInspection';
import { acceptProfileTemplateUpdates } from '../../services/templateApi';
import { pinAllSectionTemplates } from '../../utils/pinAllSectionTemplates';
import { cancelSubmitAfterSync, retrySubmitAfterSync, subscribeWaitingSubmits, type WaitingSubmit } from '../../services/submitAfterSync';
import { CONSTRUCTION_STAGE_BY_ID } from '../../constants/constructionStages';

const edited = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

const savedAt = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) : edited(iso);
};

/**
 * "Unfinished inspections": every inspection on this phone not yet submitted (services/drafts.ts), newest first. Each can be resumed, or
 * discarded after a confirmation. Starting a new inspection never throws one of these away. Shows the photo space they use, and warns when
 * the phone is low on space or the drafts hold a lot of photos.
 *
 * - "New from the office", first: inspections the office made for this inspector ("New inspection" on the website) that nobody has begun.
 *   Start downloads one, with its Job Information filled in, and opens it. Discarding it later removes only this phone's copy.
 *
 * Continue on another device:
 * - "On another device": the inspector's unfinished inspections on the server that this phone does not hold (started or carried on on
 *   another phone, or on the web), with "Last saved 10:42" and Continue, which downloads the latest copy with its photos and opens it.
 * - A copy on this phone that the server has moved past ("Older copy on this phone") is read-only: it lists what it never sent, by
 *   section, and is never sent or deleted by itself. Continue downloads the newer copy (the older one is kept beside it).
 */
export function UnfinishedInspections({ onResume }: { onResume: (snapshot: DraftSnapshot) => void }) {
  const draft = useInspectionDraft();
  const [items, setItems] = useState<DraftSummary[]>([]);
  const [space, setSpace] = useState<DraftSpace | null>(null);
  const [unsent, setUnsent] = useState<Record<string, DraftUnsent>>({});
  const [held, setHeld] = useState<Record<string, HeldCopy>>({});
  const [elsewhere, setElsewhere] = useState<InProgressInspection[]>([]);
  const [opening, setOpening] = useState<{ id: string; done: number; total: number } | null>(null);
  // Submitted while something was not on the server yet: submitted by itself once it is (services/submitAfterSync.ts).
  const [waiting, setWaiting] = useState<Record<string, WaitingSubmit>>({});
  useEffect(() => subscribeWaitingSubmits((list) => setWaiting(Object.fromEntries(list.map((w) => [w.draftId, w])))), []);

  const load = useCallback(() => {
    // The open inspection's latest changes are saved first, so its line is up to date.
    void draft.flush().then(() => {
      listDrafts().then(setItems).catch(() => setItems([]));
      draftSpace().then(setSpace).catch(() => setSpace(null));
      unsentByDraft().then(setUnsent).catch(() => setUnsent({}));
      allHeld().then(setHeld).catch(() => setHeld({}));
    });
    // Without a connection the list from the server is left as it was.
    if (getCurrentUserId()) getInProgressInspections().then((list) => setElsewhere(Array.isArray(list) ? list : [])).catch(() => undefined);
    else setElsewhere([]);
  }, [draft]);
  useFocusEffect(load);
  // Only the signed-in inspector's inspections are listed: look again when that changes.
  useEffect(() => subscribeCurrentUser(() => load()), [load]);
  // A copy found to be older than the server's (after signing in, or refused by the server).
  useEffect(() => subscribeHeld(() => { allHeld().then(setHeld).catch(() => undefined); }), []);

  /** Download the server's copy and open it (asks first when some of its photos have not reached the server yet). */
  const continueHere = async (id: string, label: string, pendingPhotos: number, office = false) => {
    if (opening) return;
    if (pendingPhotos > 0) {
      const go = await new Promise<boolean>((done) =>
        Alert.alert(
          'Some photos are not here yet',
          `${label}\n\n${pendingPhotos} photo${pendingPhotos === 1 ? ' has' : 's have'} not reached the server yet. ${pendingPhotos === 1 ? 'It is' : 'They are'} still on the phone ${pendingPhotos === 1 ? 'it was' : 'they were'} taken on, and ${pendingPhotos === 1 ? 'arrives' : 'arrive'} when that phone is next online. Open it now anyway?`,
          [
            { text: 'Cancel', style: 'cancel', onPress: () => done(false) },
            { text: 'Open', onPress: () => done(true) },
          ],
          { cancelable: true, onDismiss: () => done(false) },
        ),
      );
      if (!go) return;
    }
    setOpening({ id, done: 0, total: 0 });
    try {
      const snapshot = await continueOnThisPhone(draft, id, (done, total) => setOpening({ id, done, total }));
      const { inspectionTypeId, propertyTypeId, stageId } = snapshot.top;
      // One nobody has begun starts on the newest Construction Stage forms, as a new inspection on this phone does.
      if (office && inspectionTypeId === 'construction_stage' && propertyTypeId) await acceptProfileTemplateUpdates('construction_stage', propertyTypeId).catch(() => undefined);
      onResume(snapshot);
      if (inspectionTypeId && propertyTypeId) pinAllSectionTemplates(draft, inspectionTypeId, propertyTypeId, stageId);
    } catch (e) {
      const status = (e as { response?: { status?: number } }).response?.status;
      Alert.alert(
        'Could not open it',
        e instanceof PhotoDownloadFailed ? e.message
          : status === 409 || status === 403 ? 'This inspection is no longer unfinished: it was submitted, or passed to another inspector.'
          : status === 404 ? (office ? 'The office has cancelled this inspection.' : 'This inspection is no longer on the server.')
          : 'Check the connection and try again.',
      );
    } finally {
      setOpening(null);
      load();
    }
  };

  /** A held copy is read-only: tapping it says why, and what it never sent. */
  const showHeld = (item: DraftSummary, h: HeldCopy) => {
    const label = item.jobNo || item.address || `${item.inspectionType} (${item.propertyType})`;
    const lines = [heldText(h)];
    const never = neverSent(h, unsent[item.draftId]);
    if (never) lines.push(`Never sent from this phone: ${never}.`);
    lines.push('This copy is kept on this phone, read-only. It is never sent, and only removed if you discard it.');
    Alert.alert(label, lines.join('\n\n'), [{ text: 'OK' }]);
  };

  const resume = async (item: DraftSummary) => {
    const h = held[item.draftId];
    if (h) return showHeld(item, h);
    if (waiting[item.draftId]) {
      const open = await new Promise<boolean>((done) =>
        Alert.alert(
          'Open it again?',
          'This inspection will be submitted by itself once everything is on the server. Opening it cancels that: submit it again when you are done.',
          [
            { text: 'Cancel', style: 'cancel', onPress: () => done(false) },
            { text: 'Open', onPress: () => done(true) },
          ],
          { cancelable: true, onDismiss: () => done(false) },
        ),
      );
      if (!open) return;
      await cancelSubmitAfterSync(item.draftId);
    }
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
    const serverNote = held[item.draftId]
      ? ' Only this older copy is removed: the copy on the server stays as it is.'
      : startedOnPhone(snapshot)
      ? ' Its backup copy on the server is removed too, unless it has already been reviewed or linked to another job.'
      : item.returned
        ? ' The copy your reviewer sent back stays on the server; you can open it again from "Returned to you".'
        : item.assignmentId
          ? ' The assigned job stays on the server; you can open it again from "Assigned jobs".'
          : item.fromOffice
            ? ' The office made this inspection, so it stays on the server; you can open it again from this list.'
            : '';
    // Work the server never got is lost with it: said first, never dropped silently.
    const lost = held[item.draftId] ? neverSent(held[item.draftId]!, unsent[item.draftId]) : notSent(unsent[item.draftId]);
    const lostNote = lost ? `\n\nNever sent to the server, and lost if you discard: ${lost}.` : '';
    Alert.alert(
      'Discard this inspection?',
      `${label}\n\nIts answers and ${item.photoCount} photo${item.photoCount === 1 ? '' : 's'} will be deleted from this phone. This can't be undone.${serverNote}${lostNote}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            setItems((cur) => cur.filter((d) => d.draftId !== item.draftId));
            void cancelSubmitAfterSync(item.draftId);
            void draft.discard(item.draftId).finally(load);
          },
        },
      ],
    );
  };

  // On the server and not on this phone (a copy set aside as older does not count: Continue is offered on it as well).
  const here = new Set(items.filter((d) => !held[d.draftId]?.keptAside).flatMap((d) => [d.draftId, d.assignmentId].filter((x): x is string => !!x)));
  const others = elsewhere.filter((e) => !here.has(e.id));
  const newFromOffice = others.filter((e) => e.newFromOffice);
  const onOtherDevice = others.filter((e) => !e.newFromOffice);
  if (items.length === 0 && others.length === 0) return null;
  const warn = space && (space.lowStorage || space.manyPhotos);

  /** One that is on the server and not on this phone: to start (new from the office), or to go on with. */
  const onServer = (e: InProgressInspection) => {
    const label = e.jobNo || e.address || `${e.inspectionType} (${e.propertyType})`;
    const office = !!e.newFromOffice;
    const stage = e.stageId ? CONSTRUCTION_STAGE_BY_ID[e.stageId]?.title : undefined;
    return (
      <View key={e.id} testID={`${office ? 'office' : 'elsewhere'}-${e.id}`} style={styles.card}>
        <View style={styles.main}>
          <Text style={styles.job} numberOfLines={1}>{e.jobNo || 'No job number yet'}</Text>
          {!!e.address && <Text style={styles.meta} numberOfLines={1}>{e.address}</Text>}
          <Text style={styles.meta} numberOfLines={1}>
            {e.inspectionType} · {stage ?? e.propertyType}{e.assignmentId ? ' · Assigned' : ''}
          </Text>
          {office ? (
            <Text testID={`sent-${e.id}`} style={styles.when} numberOfLines={1}>Sent {savedAt(e.lastSavedAt)}{e.client ? ` · ${e.client}` : ''}</Text>
          ) : (
            <Text testID={`last-saved-${e.id}`} style={styles.when}>
              Last saved {savedAt(e.lastSavedAt)}{e.lastSavedFrom === 'web' ? ' on the web' : ''} · {e.sections} section{e.sections === 1 ? '' : 's'} · {e.photos} photo{e.photos === 1 ? '' : 's'}
            </Text>
          )}
          {e.pendingPhotos > 0 && (
            <Text style={styles.unsent}>{e.pendingPhotos} photo{e.pendingPhotos === 1 ? '' : 's'} not on the server yet</Text>
          )}
          {opening?.id === e.id && opening.total > 0 && (
            <Text style={styles.meta}>Downloading photos {opening.done} of {opening.total}…</Text>
          )}
        </View>
        <View style={styles.actions}>
          <Pressable
            testID={`${office ? 'start' : 'continue'}-${e.id}`}
            style={styles.resume}
            onPress={() => void continueHere(e.id, label, e.pendingPhotos, office)}
            hitSlop={6}
            accessibilityLabel={`${office ? 'Start' : 'Continue'} ${label}`}
          >
            {opening?.id === e.id ? <ActivityIndicator color={colors.accentBlueFg} /> : <Text style={styles.resumeText}>{office ? 'Start' : 'Continue'}</Text>}
          </Pressable>
        </View>
      </View>
    );
  };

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
      {newFromOffice.length > 0 && (
        <View testID="new-from-office">
          <Text style={[styles.title, styles.otherTitle]}>New from the office</Text>
          {newFromOffice.map(onServer)}
        </View>
      )}
      {newFromOffice.length > 0 && items.length > 0 && <Text testID="on-this-phone" style={[styles.title, styles.otherTitle]}>On this phone</Text>}
      {items.map((item) => (
        <View key={item.draftId} testID={`draft-${item.draftId}`} style={styles.card}>
          <Pressable style={styles.main} onPress={() => void resume(item)} accessibilityRole="button" accessibilityLabel={`Resume ${item.jobNo || item.address || 'inspection'}`}>
            <Text style={styles.job} numberOfLines={1}>{item.jobNo || 'No job number yet'}</Text>
            {!!item.address && <Text style={styles.meta} numberOfLines={1}>{item.address}</Text>}
            <Text style={styles.meta} numberOfLines={1}>
              {[item.inspectionType, item.stage ?? item.propertyType].filter(Boolean).join(' · ')}
              {item.returned ? ' · Returned' : item.assignmentId ? ' · Assigned' : item.fromOffice ? ' · From the office' : ''}
            </Text>
            <Text style={styles.when}>
              Last edited {edited(item.updatedAt)} · {item.photoCount} photo{item.photoCount === 1 ? '' : 's'}
            </Text>
            {held[item.draftId] ? (
              <>
                <Text testID={`held-${item.draftId}`} style={styles.unsent}>{heldText(held[item.draftId]!)}</Text>
                {!!neverSent(held[item.draftId]!, unsent[item.draftId]) && (
                  <Text testID={`never-sent-${item.draftId}`} style={styles.meta}>Never sent: {neverSent(held[item.draftId]!, unsent[item.draftId])}</Text>
                )}
              </>
            ) : waiting[item.draftId] ? (
              <Text testID={`after-sync-${item.draftId}`} style={styles.unsent}>
                {waiting[item.draftId]!.state === 'failed'
                  ? `Not submitted – ${waiting[item.draftId]!.failed ?? 0} item${waiting[item.draftId]!.failed === 1 ? '' : 's'} could not be sent${waiting[item.draftId]!.lastError ? ` (${waiting[item.draftId]!.lastError})` : ''}`
                  : waiting[item.draftId]!.state === 'sending'
                    ? 'Sending to the server – will submit after sync'
                    : 'Waiting for connection – will submit after sync'}
              </Text>
            ) : notSent(unsent[item.draftId]) ? (
              <Text testID={`unsent-${item.draftId}`} style={styles.unsent}>
                Not sent yet: {notSent(unsent[item.draftId])}
              </Text>
            ) : null}
          </Pressable>
          <View style={styles.actions}>
            {held[item.draftId] ? (
              held[item.draftId]!.reason === 'newer-elsewhere' && held[item.draftId]!.rowId ? (
                <Pressable
                  testID={`continue-${item.draftId}`}
                  style={styles.resume}
                  onPress={() => void continueHere(held[item.draftId]!.rowId!, item.jobNo || item.address || 'Inspection', 0)}
                  hitSlop={6}
                >
                  {opening?.id === held[item.draftId]!.rowId ? <ActivityIndicator color={colors.accentBlueFg} /> : <Text style={styles.resumeText}>Continue</Text>}
                </Pressable>
              ) : null
            ) : waiting[item.draftId]?.state === 'failed' ? (
              <Pressable testID={`retry-${item.draftId}`} style={styles.resume} onPress={() => void retrySubmitAfterSync(item.draftId).finally(load)} hitSlop={6} accessibilityLabel="Retry">
                <Text style={styles.resumeText}>Retry</Text>
              </Pressable>
            ) : (
              <Pressable testID={`resume-${item.draftId}`} style={styles.resume} onPress={() => void resume(item)} hitSlop={6}>
                <Text style={styles.resumeText}>Resume</Text>
              </Pressable>
            )}
            <Pressable testID={`discard-${item.draftId}`} style={styles.discard} onPress={() => void confirmDiscard(item)} hitSlop={6} accessibilityLabel="Discard">
              <Ionicons name="trash-outline" size={18} color={colors.danger} />
            </Pressable>
          </View>
        </View>
      ))}
      {onOtherDevice.length > 0 && (
        <View testID="on-another-device">
          <Text style={[styles.title, styles.otherTitle]}>On another device</Text>
          {onOtherDevice.map(onServer)}
        </View>
      )}
    </View>
  );
}

/** What a held copy never sent: its sections by name, and its photos. */
function neverSent(h: HeldCopy, now: DraftUnsent | undefined): string {
  const names = h.unsent?.sections.map((s) => s.name) ?? [];
  const photos = h.unsent?.photos ?? now?.photos ?? 0;
  const parts = [names.length ? names.join(', ') : now?.sections ? `${now.sections} section${now.sections === 1 ? '' : 's'}` : '', photos ? `${photos} photo${photos === 1 ? '' : 's'}` : ''];
  return parts.filter(Boolean).join(' · ');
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
  otherTitle: { marginTop: spacing.sm, marginBottom: spacing.sm },
});
