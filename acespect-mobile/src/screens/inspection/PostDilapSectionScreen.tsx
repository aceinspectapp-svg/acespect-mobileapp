import React, { useMemo, useState } from 'react';
import { Alert, Image, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Crypto from 'expo-crypto';
import { Ionicons } from '@expo/vector-icons';
import type { AppScreenProps } from '../../navigation/types';
import { useInspectionDraft } from '../../context/InspectionDraftContext';
import { useInspectionPosition } from '../../hooks/useInspectionPosition';
import { InspectionHeader } from '../../components/inspection/InspectionHeader';
import { PhotoBackupBar } from '../../components/inspection/PhotoBackupBar';
import { FieldLabel, PillSelect, PlainTextInput } from '../../components/inspection/fieldKit';
import { PhotosFieldRenderer } from '../../components/inspection/fieldRenderers/leafRenderers';
import { applyChange, type AnswerTree, type AnswerValue } from '../../components/inspection/fieldRenderers/types';
import { MissingContext, MissingMark, QuestionAnchor, ScrollHereContext, useMissing, useMissingAnswers, useScrollHere } from '../../components/inspection/fieldRenderers/missing';
import { missingList } from '../../utils/missingAnswers';
import { useSectionAnswers } from '../../hooks/useSectionAnswers';
import { photoFilesIn } from '../../utils/answerPath';
import { ScrollIntoViewContext, useKeyboardAwareScroll } from '../../components/ui/KeyboardScroll';
import { Button, SegmentedToggle } from '../../components/ui';
import { mediaUri } from '../../config/api';
import { colors, radius, spacing } from '../../theme';
import { findSection, isAsked, paragraphGaps, sectionKeyFor, sectionStatus, unfinishedIn, useOriginal } from '../../services/postDilap';
import type { BaselineParagraph, BaselinePhoto, NewObservation, ParagraphAnswer, ParagraphStatus, PostDilapAnswers, PreExisting } from '../../types/postDilap';

/**
 * Post-dilapidation, on site: one section of the ORIGINAL report. Each original paragraph is a card with its wording and photos; the
 * inspector says what it is like now. They only pick answers and write short notes: the office writes the report's sentences.
 *
 * Saved as PostDilapAnswers under the section key `pd_<original section id>` (types/postDilap.ts).
 */

const STATUS_OPTIONS: { value: ParagraphStatus; label: string; color: string }[] = [
  { value: 'no_change', label: 'No visible significant change', color: colors.success },
  { value: 'changed', label: 'Changed', color: colors.danger },
  { value: 'repaired', label: 'Repaired', color: colors.accentBlueFg },
  { value: 'removed', label: 'Removed', color: colors.warning },
  { value: 'not_accessible', label: 'Not accessible now', color: colors.textSecondary },
];
const NOT_INSPECTED_OPTIONS: { value: ParagraphStatus; label: string; color: string }[] = [
  { value: 'inspected_now', label: 'Inspected now', color: colors.accentBlueFg },
  { value: 'not_accessible', label: 'Still not accessible', color: colors.textSecondary },
];
const PRE_EXISTING: { value: PreExisting; label: string }[] = [
  { value: 'no', label: 'No' },
  { value: 'yes', label: 'Yes' },
  { value: 'unsure', label: 'Unsure' },
];
/** "Other" is not in this list: the picker adds its own, with a box to type what it is (`allowOther`). */
const DEFECT_TYPES = ['Crack', 'Chip / spall', 'Damage', 'Stain / water mark', 'Movement / gap', 'Missing'].map((l) => ({ value: l, label: l }));

/** "Show the original photo next to the new one": off when nothing changed, suggested on when something did. */
const suggestShowOriginal = (s: ParagraphStatus) => s === 'changed' || s === 'repaired' || s === 'removed';

export function PostDilapSectionScreen({ navigation, route }: AppScreenProps<'PostDilapSection'>) {
  const { baselineSectionId, title, order } = route.params;
  const draft = useInspectionDraft();
  useInspectionPosition(sectionKeyFor(baselineSectionId), title);
  const { original, error } = useOriginal(draft.getTop().assignmentId);
  const section = useMemo(() => (original ? findSection(original, baselineSectionId) : undefined), [original, baselineSectionId]);
  const key = sectionKeyFor(baselineSectionId);
  const keyboardScroll = useKeyboardAwareScroll();
  const [viewer, setViewer] = useState<string | null>(null);

  const { answers: stored, change } = useSectionAnswers(key);
  // Obscured-by starts as the original's wording, once the original is here.
  const filled = (a: AnswerTree): PostDilapAnswers => ({
    baselineSectionId,
    ...(section?.obscuredBy ? { obscuredBy: section.obscuredBy } : {}),
    ...(a as unknown as Partial<PostDilapAnswers>),
  });
  const answers = filled(stored);
  const unfinished = section ? unfinishedIn(section, answers) : [];
  const marks = useMissingAnswers(unfinished);
  const scrollHere = useScrollHere(keyboardScroll.scrollRef);

  // Every change is made to the answers as they are at that moment (useSectionAnswers), not to the copy this screen last drew.
  const save = (make: (latest: PostDilapAnswers) => PostDilapAnswers) =>
    change((latest) => {
      const next = make(filled(latest));
      if (section) {
        draft.setSection({ key, name: title, icon: '🔁', order, status: sectionStatus(section, next), reportText: '', fields: {} });
      }
      return next as unknown as AnswerTree;
    });
  const setParagraph = (id: string, patch: Patch<ParagraphAnswer>) =>
    save((a) => ({ ...a, paragraphs: { ...a.paragraphs, [id]: patched(a.paragraphs?.[id] ?? {}, patch) } }));
  const setObservation = (id: string, patch: Patch<NewObservation>) =>
    save((a) => ({ ...a, newObservations: (a.newObservations ?? []).map((o) => (o.id === id ? patched(o, patch) : o)) }));

  const finish = () => {
    if (!section) return;
    const gaps = unfinished;
    save((a) => a); // records the status even when nothing was touched
    if (gaps.length === 0) {
      navigation.navigate({ name: 'InspectionSections', params: { completedId: key }, merge: true } as never);
      return;
    }
    marks.show();
    Alert.alert('Not finished yet', `${missingList(gaps)}\n\nYou can come back to it later.`, [
      { text: 'Keep going', style: 'cancel', onPress: () => marks.jumpTo(gaps[0]) },
      { text: 'Leave for now', onPress: () => navigation.goBack() },
    ]);
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <InspectionHeader title={title} subtitle={section ? `${section.group}${section.level ? ` · ${section.level}` : ''}` : undefined} onBack={() => navigation.goBack()} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={0}>
        {!section ? (
          <View style={styles.center}>
            <Text style={styles.muted}>{error ?? (original ? 'This section is no longer in the original report.' : 'Loading the original report…')}</Text>
          </View>
        ) : (
          <ScrollIntoViewContext.Provider value={keyboardScroll.value}>
          <MissingContext.Provider value={marks.value}>
          <ScrollHereContext.Provider value={scrollHere.value}>
            <ScrollView
              ref={keyboardScroll.scrollRef}
              onScroll={keyboardScroll.onScroll}
              scrollEventThrottle={16}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={[styles.body, { paddingBottom: spacing.xxxl + keyboardScroll.extraBottom }]}
            >
              <View ref={scrollHere.content} collapsable={false} style={styles.content}>
              <PhotoBackupBar compact />

              {(section.photoRef || section.photos.length > 0) && (
                <View style={styles.card}>
                  <Text style={styles.cardKicker}>ORIGINAL SECTION PHOTOS</Text>
                  {!!section.photoRef && <Text style={styles.original}>{section.photoRef}</Text>}
                  <OriginalPhotos photos={section.photos} onView={setViewer} />
                </View>
              )}

              {baselineSectionId !== 'description' && (
                <View style={styles.card}>
                  <PhotosFieldRenderer
                    field={{ key: 'sectionPhotos', label: 'Photos of this section now', type: 'photos', order: 0 }}
                    value={answers.sectionPhotos as AnswerValue}
                    onChange={(v) => save((a) => ({ ...a, sectionPhotos: applyChange(a.sectionPhotos, v) as string[] }))}
                    path={[key, 'sectionPhotos']}
                  />
                  <FieldLabel>Obscured by (furniture, cars, stock … — leave empty if nothing)</FieldLabel>
                  <PlainTextInput value={answers.obscuredBy ?? ''} onChangeText={(v) => save((a) => ({ ...a, obscuredBy: v }))} placeholder="e.g. Furniture and stored items" />
                </View>
              )}

              {section.paragraphs.length === 0 && <Text style={styles.muted}>The original has no wording for this section. Add photos, and any new observation, below.</Text>}

              {section.paragraphs.map((p, i) => !isAsked(p) ? (
                <View key={p.id} style={styles.card}>
                  <Text style={styles.cardKicker}>FROM THE ORIGINAL REPORT · NOTHING TO ANSWER</Text>
                  <Text style={styles.original}>{p.text}</Text>
                  <OriginalPhotos photos={p.photos} onView={setViewer} />
                </View>
              ) : (
                <ParagraphCard
                  key={p.id}
                  index={i}
                  paragraph={p}
                  answer={answers.paragraphs?.[p.id]}
                  isDescription={baselineSectionId === 'description'}
                  photoPath={[key, 'paragraphs', p.id, 'photos']}
                  onView={setViewer}
                  onChange={(patch) => setParagraph(p.id, patch)}
                />
              ))}

              {(answers.newObservations ?? []).map((o, i) => (
                <ObservationCard
                  key={o.id}
                  index={i}
                  observation={o}
                  photoPath={[key, 'newObservations', String(i), 'photos']}
                  onChange={(patch) => setObservation(o.id, patch)}
                  onRemove={() =>
                    Alert.alert('Remove this new observation?', undefined, [
                      { text: 'Keep', style: 'cancel' },
                      { text: 'Remove', style: 'destructive', onPress: () => {
                        save((a) => ({ ...a, newObservations: (a.newObservations ?? []).filter((x) => x.id !== o.id) }));
                        draft.removePhotos(photoFilesIn(o.photos)); // its photos go with it
                      } },
                    ])
                  }
                />
              ))}

              {baselineSectionId !== 'description' && (
                <Button
                  label="New observation (not in the original)"
                  leftIcon="add-circle-outline"
                  variant="outline"
                  onPress={() => save((a) => ({ ...a, newObservations: [...(a.newObservations ?? []), { id: Crypto.randomUUID(), showOriginal: true }] }))}
                />
              )}
              <View style={{ height: spacing.md }} />
              <Button label="Done with this section" variant="successGradient" rightIcon="checkmark" onPress={finish} />
              </View>
            </ScrollView>
          </ScrollHereContext.Provider>
          </MissingContext.Provider>
          </ScrollIntoViewContext.Provider>
        )}
      </KeyboardAvoidingView>

      <Modal visible={viewer !== null} transparent animationType="fade" onRequestClose={() => setViewer(null)}>
        <Pressable style={styles.viewer} onPress={() => setViewer(null)}>
          <SafeAreaView style={{ flex: 1, justifyContent: 'center' }}>
            {viewer && <Image source={{ uri: mediaUri(viewer) }} style={styles.viewerImage} resizeMode="contain" />}
            <Text style={styles.viewerHint}>Original photo · tap to close</Text>
          </SafeAreaView>
        </Pressable>
      </Modal>
    </View>
  );
}

/** What changes in a card: the new values, or how to work them out from the card as it is when the change is applied (a photo arriving). */
type Patch<T> = Partial<T> | ((latest: T) => Partial<T>);
const patched = <T,>(cur: T, patch: Patch<T>): T => ({ ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) });

function OriginalPhotos({ photos, onView }: { photos: BaselinePhoto[]; onView: (url: string) => void }) {
  if (photos.length === 0) return null;
  return (
    <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: spacing.sm }}>
      {photos.map((ph, i) => (
        <Pressable key={`${ph.id}-${i}`} onPress={() => onView(ph.url)} accessibilityLabel="Open original photo">
          <Image source={{ uri: mediaUri(ph.url) }} style={styles.thumb} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

function ShowOriginalSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.switchRow}>
      <Text style={styles.switchLabel}>Show the original photo next to the new one in the report</Text>
      <Switch value={value} onValueChange={onChange} />
    </View>
  );
}

function ParagraphCard({ index, paragraph: p, answer, isDescription, photoPath, onView, onChange }: {
  index: number;
  paragraph: BaselineParagraph;
  answer: ParagraphAnswer | undefined;
  isDescription: boolean;
  photoPath: string[];
  onView: (url: string) => void;
  onChange: (patch: Patch<ParagraphAnswer>) => void;
}) {
  const notInspected = p.kind === 'not_inspected';
  const options = notInspected ? NOT_INSPECTED_OPTIONS : isDescription ? STATUS_OPTIONS.slice(0, 2) : STATUS_OPTIONS;
  const status = answer?.status;
  const gaps = paragraphGaps(answer);
  const place = photoPath.slice(0, -1);
  const unfinished = useMissing().has(place);
  const wantsPhotos = status === 'changed' || status === 'repaired' || status === 'inspected_now';
  const noteLabel =
    status === 'inspected_now' ? 'What you see now' :
    status === 'removed' ? 'Note: what was removed' :
    status === 'changed' ? (isDescription ? 'What has changed (the report keeps the original description and adds this)' : 'Note: what has changed') :
    'Note (optional)';

  return (
    <View style={[styles.card, status && gaps.length === 0 && styles.cardDone, unfinished && styles.cardUnfinished]}>
      <QuestionAnchor path={place} />
      <MissingMark show={unfinished} />
      <Text style={styles.cardKicker}>
        {isDescription ? 'ORIGINAL DESCRIPTION' : notInspected ? `PARAGRAPH ${index + 1} · NOT INSPECTED LAST TIME` : `PARAGRAPH ${index + 1}`}
      </Text>
      {!!p.text && <Text style={styles.original}>{p.text}</Text>}
      {!!p.priorUpdate && (
        <Text style={[styles.original, styles.prior]}>
          <Text style={{ fontWeight: '700', fontStyle: 'normal' }}>Last inspection: </Text>
          {p.priorUpdate}
        </Text>
      )}
      <OriginalPhotos photos={p.photos} onView={onView} />

      <View style={{ marginTop: spacing.md }}>
        <PillSelect
          options={options}
          value={status}
          onChange={(v) => {
            const s = v as ParagraphStatus;
            onChange({
              status: s,
              ...(answer?.showOriginal === undefined || status !== s ? { showOriginal: suggestShowOriginal(s) } : {}),
            });
            // The note was written for the answer before; the report would print it with this one.
            const note = answer?.note?.trim();
            if (status && status !== s && note) {
              Alert.alert('Keep the note?', `"${note}"\n\nThe answer is now "${options.find((o) => o.value === s)!.label}", and the report prints the note with it.`, [
                { text: 'Keep', style: 'cancel' },
                { text: 'Clear', style: 'destructive', onPress: () => onChange({ note: '' }) },
              ]);
            }
          }}
        />
      </View>

      {!!status && (
        <View style={{ marginTop: spacing.sm }}>
          <FieldLabel required={gaps.length > 0}>{noteLabel}</FieldLabel>
          <PlainTextInput
            value={answer?.note ?? ''}
            onChangeText={(v) => onChange({ note: v })}
            multiline
            placeholder={status === 'no_change' ? 'Anything worth adding (optional)' : status === 'removed' ? 'e.g. The garage has been removed' : undefined}
          />
        </View>
      )}
      {/* Also for "Not accessible now": photos taken before the answer changed are in the report, so they have to be seen, and can be removed. */}
      {!!status && !isDescription && (
        <>
          <PhotosFieldRenderer
            field={{ key: 'photos', label: wantsPhotos ? 'New photos' : 'New photos (optional)', type: 'photos', order: 0 }}
            value={answer?.photos as AnswerValue}
            onChange={(v) => onChange((a) => ({ photos: applyChange(a.photos, v) as string[] }))}
            path={photoPath}
          />
          {p.photos.length > 0 && status !== 'not_accessible' && <ShowOriginalSwitch value={!!answer?.showOriginal} onChange={(v) => onChange({ showOriginal: v })} />}
        </>
      )}
    </View>
  );
}

/** A typed size as a number ("0.5", "0,5", ".5", "1,200"); undefined for an empty box, or anything that is not one number. */
function sizeOf(typed: string): number | undefined {
  const t = typed.trim().replace(/\s*mm$/i, '');
  const plain = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d*)?$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  return /^(?:\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : undefined;
}

/** A size in millimetres. The box keeps what is typed ("0." on the way to "0.5"); the answer is the number it says so far. */
function SizeInput({ label, value, onChange }: { label: string; value: number | undefined; onChange: (v: number | undefined) => void }) {
  const [typed, setTyped] = useState<string>();
  const shown = typed !== undefined && sizeOf(typed) === value ? typed : value?.toString() ?? '';
  return (
    <View style={{ flex: 1 }}>
      <FieldLabel>{label}</FieldLabel>
      <PlainTextInput keyboardType="numeric" value={shown} onChangeText={(v) => { setTyped(v); onChange(sizeOf(v)); }} />
      {value === undefined && /[^\s.,]/.test(shown) && <Text style={styles.sizeHint}>One number only, e.g. 2.5</Text>}
    </View>
  );
}

function ObservationCard({ index, observation: o, photoPath, onChange, onRemove }: {
  index: number;
  observation: NewObservation;
  photoPath: string[];
  onChange: (patch: Patch<NewObservation>) => void;
  onRemove: () => void;
}) {
  const place = photoPath.slice(0, -1);
  const unfinished = useMissing().has(place);
  return (
    <View style={[styles.card, styles.newCard, unfinished && styles.cardUnfinished]}>
      <QuestionAnchor path={place} />
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <MissingMark show={unfinished} />
        <Text style={[styles.cardKicker, { flex: 1, color: colors.danger }]}>NEW OBSERVATION {index + 1}</Text>
        <Pressable onPress={onRemove} accessibilityLabel="Remove new observation" hitSlop={10}>
          <Ionicons name="trash-outline" size={18} color={colors.danger} />
        </Pressable>
      </View>
      <FieldLabel required>Where (room / side, element)</FieldLabel>
      <PlainTextInput value={o.location ?? ''} onChangeText={(v) => onChange({ location: v })} placeholder="e.g. North wall, near the window" />
      <FieldLabel>Element</FieldLabel>
      <PlainTextInput value={o.element ?? ''} onChangeText={(v) => onChange({ element: v })} placeholder="e.g. Plasterboard wall, concrete panel" />
      <FieldLabel required>What it is</FieldLabel>
      <PillSelect options={DEFECT_TYPES} value={o.defectType === 'Other' ? 'other' : o.defectType} onChange={(v) => onChange({ defectType: v })} allowOther />
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <SizeInput label="Width (mm)" value={o.widthMm} onChange={(v) => onChange({ widthMm: v })} />
        <SizeInput label="Length (mm)" value={o.lengthMm} onChange={(v) => onChange({ lengthMm: v })} />
      </View>
      <FieldLabel>Notes</FieldLabel>
      <PlainTextInput value={o.notes ?? ''} onChangeText={(v) => onChange({ notes: v })} multiline />
      <FieldLabel required>Visible in the original photos?</FieldLabel>
      <SegmentedToggle options={PRE_EXISTING} value={o.preExisting ?? null} onChange={(v) => onChange({ preExisting: v })} />
      <View style={{ height: spacing.md }} />
      <PhotosFieldRenderer
        field={{ key: 'photos', label: 'Photos', type: 'photos', order: 0, required: true }}
        value={o.photos as AnswerValue}
        onChange={(v) => onChange((a) => ({ photos: applyChange(a.photos, v) as string[] }))}
        path={photoPath}
      />
      <ShowOriginalSwitch value={o.showOriginal !== false} onChange={(v) => onChange({ showOriginal: v })} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  body: { padding: spacing.lg },
  content: { gap: spacing.md },
  cardUnfinished: { borderColor: colors.danger },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  muted: { color: colors.textSecondary, fontSize: 13, textAlign: 'center' },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.border },
  cardDone: { borderColor: colors.statusBorder },
  newCard: { borderColor: colors.primaryTint, borderWidth: 1.5 },
  cardKicker: { fontSize: 11, fontWeight: '700', color: colors.textMuted, letterSpacing: 0.5, marginBottom: spacing.xs },
  original: { fontSize: 14, lineHeight: 20, color: colors.textPrimary },
  prior: { marginTop: spacing.xs, fontStyle: 'italic', color: colors.textSecondary },
  thumb: { width: 96, height: 72, borderRadius: radius.sm, marginRight: spacing.sm, backgroundColor: colors.surfaceAlt },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.sm },
  switchLabel: { flex: 1, fontSize: 13, color: colors.textSecondary },
  sizeHint: { fontSize: 12, color: colors.danger, marginTop: spacing.xs },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)' },
  viewerImage: { width: '100%', height: '80%' },
  viewerHint: { color: '#fff', textAlign: 'center', marginTop: spacing.md, fontSize: 12 },
});
