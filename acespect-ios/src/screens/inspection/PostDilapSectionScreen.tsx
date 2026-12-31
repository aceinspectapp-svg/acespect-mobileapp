import React, { useContext, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Switch, Text, View, type ViewStyle } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Crypto from 'expo-crypto';
import { Ionicons } from '@expo/vector-icons';
import type { AppScreenProps } from '../../navigation/types';
import { useInspectionDraft } from '../../context/InspectionDraftContext';
import { useInspectionPosition } from '../../hooks/useInspectionPosition';
import { InspectionHeader } from '../../components/inspection/InspectionHeader';
import { PhotoBackupBar } from '../../components/inspection/PhotoBackupBar';
import { BeforeAfterPhotos, BeforeAfterTools } from '../../components/inspection/BeforeAfterPhotos';
import { PhotoViewer, type ViewerPhoto } from '../../components/inspection/PhotoViewer';
import { FieldLabel, PillSelect, PlainTextInput } from '../../components/inspection/fieldKit';
import { ChipMultiSelectFieldRenderer, PhotosFieldRenderer } from '../../components/inspection/fieldRenderers/leafRenderers';
import { applyChange, type AnswerTree, type AnswerValue } from '../../components/inspection/fieldRenderers/types';
import { MissingContext, MissingMark, QuestionAnchor, ScrollHereContext, useMissing, useMissingAnswers, useOpenForJump, useScrollHere } from '../../components/inspection/fieldRenderers/missing';
import { missingList } from '../../utils/missingAnswers';
import { useSectionAnswers } from '../../hooks/useSectionAnswers';
import { photoFilesIn } from '../../utils/answerPath';
import { ScrollIntoViewContext, useKeyboardAwareScroll } from '../../components/ui/KeyboardScroll';
import { Button, SegmentedToggle } from '../../components/ui';
import { mediaUri } from '../../config/api';
import { getPhotoNumber } from '../../services/photoNumbers';
import { photoFileGone, uploadedUrl } from '../../services/syncManager';
import { colors, radius, spacing } from '../../theme';
import {
  asksObscured, findSection, isAsked, NOT_OBSCURED, obscuredNow, obscuredOptions, obscuredWords, observationGaps, paragraphGaps, recordedAtEnd, recordedWith,
  sectionKeyFor, sectionStatus, unfinishedIn, useOriginal, whereWords,
} from '../../services/postDilap';
import {
  POST_DILAP_DESCRIPTION_ID, type BaselineMeta, type BaselineParagraph, type BaselinePhoto, type BaselineSection, type NewObservation, type ParagraphAnswer,
  type ParagraphStatus, type PostDilapAnswers, type PreExisting,
} from '../../types/postDilap';

/**
 * Post-dilapidation, on site: one section of the ORIGINAL report. Each original paragraph is a card: its wording, its photos with the new
 * ones beside them, what it is like now, and any new defect. They only pick answers and write short comments: the office writes the
 * report's sentences. The Description and Overview asks about the scope and the limitations instead.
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
  const propertyTypeId = draft.getTop().propertyTypeId;
  const isDescription = baselineSectionId === POST_DILAP_DESCRIPTION_ID;
  const keyboardScroll = useKeyboardAwareScroll();
  const [viewer, setViewer] = useState<{ photos: ViewerPhoto[]; index: number } | null>(null);

  const { answers: stored, change } = useSectionAnswers(key);
  const filled = (a: AnswerTree): PostDilapAnswers => ({ baselineSectionId, ...(a as unknown as Partial<PostDilapAnswers>) });
  const answers = filled(stored);
  const unfinished = section ? unfinishedIn(section, answers) : [];
  const marks = useMissingAnswers(unfinished);
  const scrollHere = useScrollHere(keyboardScroll.scrollRef);

  // Every change is made to the answers as they are at that moment (useSectionAnswers), not to the copy this screen last drew.
  const write = (make: (latest: PostDilapAnswers) => PostDilapAnswers) =>
    change((latest) => {
      const next = make(filled(latest));
      if (section) {
        draft.setSection({ key, name: title, icon: '🔁', order, status: sectionStatus(section, next), reportText: '', fields: {} });
      }
      return next as unknown as AnswerTree;
    });
  const save = (make: (latest: PostDilapAnswers) => PostDilapAnswers) => write((a) => ({ ...make(a), form: 2 }));
  const setParagraph = (id: string, patch: Patch<ParagraphAnswer>) =>
    save((a) => ({ ...a, paragraphs: { ...a.paragraphs, [id]: patched(a.paragraphs?.[id] ?? {}, patch) } }));
  const setObservation = (id: string, patch: Patch<NewObservation>) =>
    save((a) => ({ ...a, newObservations: (a.newObservations ?? []).map((o) => (o.id === id ? patched(o, patch) : o)) }));
  const addObservation = (o: Partial<NewObservation>) =>
    save((a) => ({ ...a, newObservations: [...(a.newObservations ?? []), { id: Crypto.randomUUID(), ...o }] }));

  const finish = () => {
    if (!section) return;
    const gaps = unfinished;
    write((a) => a); // records the status even when nothing was touched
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

  /** Full screen: from this photo on through every photo of the section, the original and the new ones, in the order of the page. */
  const openPhoto = (uri: string) => {
    if (!section) return;
    const photos = photosOnPage(section, answers, title);
    setViewer({ photos, index: Math.max(0, photos.findIndex((p) => p.uri === uri)) });
  };

  const observationCard = ({ o, at }: { o: NewObservation; at: number }, name: string, beside?: ParagraphAnswer) => (
    <ObservationCard
      key={o.id}
      title={name}
      observation={o}
      where={whereWords(propertyTypeId)}
      linked={!!beside}
      gaps={observationGaps(o, beside)}
      place={[key, 'newObservations', String(at)]}
      onOpen={openPhoto}
      onChange={(patch) => setObservation(o.id, patch)}
      onRemove={() =>
        Alert.alert(`Remove this ${beside ? 'new defect' : 'new observation'}?`, undefined, [
          { text: 'Keep', style: 'cancel' },
          { text: 'Remove', style: 'destructive', onPress: () => {
            save((a) => ({ ...a, newObservations: (a.newObservations ?? []).filter((x) => x.id !== o.id) }));
            draft.removePhotos(photoFilesIn(o.photos)); // its photos go with it
          } },
        ])
      }
    />
  );

  // The original's photos have their new ones beside them, and every paragraph has a place for others. The section's own place is for
  // photos the original had without a paragraph, for a section without wording, and for what was put there on app 1.4.0.
  const ownPhotos = !!section && !isDescription && (section.photos.length > 0 || !section.paragraphs.some(isAsked) || !!answers.sectionPhotos?.length);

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
          <BeforeAfterTools sectionKey={key} change={(make) => save((a) => make(a as unknown as AnswerTree) as unknown as PostDilapAnswers)} onOpen={openPhoto}>
            <ScrollView
              ref={keyboardScroll.scrollRef}
              onScroll={keyboardScroll.onScroll}
              scrollEventThrottle={16}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={[styles.body, { paddingBottom: spacing.xxxl + keyboardScroll.extraBottom }]}
            >
              <View ref={scrollHere.content} collapsable={false} style={styles.content}>
              <PhotoBackupBar compact />

              {isDescription && <DescriptionCards sectionKey={key} section={section} meta={original!.meta} answers={answers} save={save} setParagraph={setParagraph} />}

              {(ownPhotos || !!section.photoRef) && (
                <Card title="PHOTOS OF THIS SECTION">
                  {!!section.photoRef && <Text style={styles.original}>{section.photoRef}</Text>}
                  <BeforeAfterPhotos photos={section.photos} after={answers.after} owner="" name={title} />
                  {ownPhotos && (
                    <View style={styles.block}>
                      <PhotosFieldRenderer
                        field={{ key: 'sectionPhotos', label: section.photos.length ? 'Other new photos of this section' : 'Photos of this section now', type: 'photos', order: 0 }}
                        value={answers.sectionPhotos as AnswerValue}
                        onChange={(v) => save((a) => ({ ...a, sectionPhotos: applyChange(a.sectionPhotos, v) as string[] }))}
                        path={[key, 'sectionPhotos']}
                        onOpen={openPhoto}
                      />
                    </View>
                  )}
                </Card>
              )}

              {!isDescription && section.paragraphs.length === 0 && <Text style={styles.muted}>The original has no wording for this section. Add photos, and any new observation, below.</Text>}

              {!isDescription && section.paragraphs.map((p, i) => {
                if (!isAsked(p)) {
                  return (
                    <Card key={p.id} title="FROM THE ORIGINAL REPORT · NOTHING TO ANSWER">
                      <Text style={styles.original}>{p.text}</Text>
                      <BeforeAfterPhotos photos={p.photos} after={answers.paragraphs?.[p.id]?.after} owner={p.id} name={`Paragraph ${i + 1}`} />
                    </Card>
                  );
                }
                const answer = answers.paragraphs?.[p.id];
                const defects = recordedWith(answers, p);
                return (
                  <ParagraphCard
                    key={p.id}
                    index={i}
                    paragraph={p}
                    answer={answer}
                    place={[key, 'paragraphs', p.id]}
                    defects={defects}
                    onOpen={openPhoto}
                    onChange={(patch) => setParagraph(p.id, patch)}
                    onNewDefect={() => addObservation({ paragraphId: p.id })}
                  >
                    {defects.map((d, n) => observationCard(d, `NEW DEFECT ${n + 1}`, answer ?? {}))}
                  </ParagraphCard>
                );
              })}

              {recordedAtEnd(section, answers).map((x, n) => observationCard(x, `NEW OBSERVATION ${n + 1}`))}

              {!isDescription && (
                <Button
                  label="New observation (not in the original)"
                  leftIcon="add-circle-outline"
                  variant="outline"
                  onPress={() => addObservation({ showOriginal: true })}
                />
              )}

              {asksObscured(section) && (
                <Card title="WHAT IS IN THE WAY NOW" place={[key, 'obscuredNow']} done={obscuredWords(answers).length > 0} folded={obscuredWords(answers).join(' · ') || 'No answer yet'}>
                  <ChipMultiSelectFieldRenderer
                    field={{
                      key: 'obscuredNow', label: 'Is the area obscured now?', type: 'chip-multiselect', order: 0, required: true, allowOther: true,
                      options: [{ value: NOT_OBSCURED, label: NOT_OBSCURED, exclusive: true }, ...obscuredOptions(propertyTypeId, section).map((o) => ({ value: o, label: o }))],
                    }}
                    value={obscuredNow(answers)}
                    onChange={(v) => save((a) => ({ ...a, obscuredBy: undefined, obscuredNow: applyChange(obscuredNow(a), v) as string[] }))}
                    path={[key, 'obscuredNow']}
                  />
                </Card>
              )}
              <View style={{ height: spacing.md }} />
              <Button label="Done with this section" variant="successGradient" rightIcon="checkmark" onPress={finish} />
              </View>
            </ScrollView>
          </BeforeAfterTools>
          </ScrollHereContext.Provider>
          </MissingContext.Provider>
          </ScrollIntoViewContext.Provider>
        )}
      </KeyboardAvoidingView>

      <PhotoViewer
        photos={viewer?.photos ?? []}
        index={viewer?.index ?? null}
        onIndex={(index) => setViewer((v) => v && { ...v, index })}
        onClose={() => setViewer(null)}
      />
    </View>
  );
}

/** Every photo of a section in the order of its page. */
function photosOnPage(section: BaselineSection, a: PostDilapAnswers, name: string): ViewerPhoto[] {
  const now = (uris: string[] | undefined, what: string): ViewerPhoto[] =>
    (uris ?? []).map((uri) => ({ uri, name: what, section: name, number: getPhotoNumber(uri), unsent: !uploadedUrl(uri), missing: photoFileGone(uri) }));
  const pairs = (photos: BaselinePhoto[], after: Record<string, string[]> | undefined): ViewerPhoto[] => [
    ...photos.flatMap((p) => [{ uri: mediaUri(p.url), name: 'Before', section: name, unsent: false, missing: false }, ...now(after?.[p.id], 'After')]),
    ...Object.keys(after ?? {}).filter((id) => !photos.some((p) => p.id === id)).flatMap((id) => now(after![id], 'After')),
  ];
  const items = (list: { o: NewObservation }[], what: string) => list.flatMap(({ o }) => now(o.photos, what));
  return [
    ...pairs(section.photos, a.after),
    ...now(a.sectionPhotos, 'New'),
    ...section.paragraphs.flatMap((p) => {
      const answer = a.paragraphs?.[p.id];
      return [...pairs(p.photos, answer?.after), ...now(answer?.photos, 'New'), ...items(recordedWith(a, p), 'New defect')];
    }),
    ...items(recordedAtEnd(section, a), 'New observation'),
  ];
}

/** What changes in a card: the new values, or how to work them out from the card as it is when the change is applied (a photo arriving). */
type Patch<T> = Partial<T> | ((latest: T) => Partial<T>);
const patched = <T,>(cur: T, patch: Patch<T>): T => ({ ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) });

/**
 * One card of the page. A tap on its header folds it away, and opens it again: what is finished need not be scrolled past. The "Not finished
 * yet" message opens the card it goes to. `place`: what the card answers; `holds`: the places in the list of new items that are inside it.
 */
function Card({ title, place, holds = [], done, folded, style, tint, onRemove, removeLabel, children }: {
  title: string;
  place?: string[];
  holds?: string[];
  done?: boolean;
  /** What the header says while the card is folded away. */
  folded?: string;
  style?: ViewStyle;
  tint?: string;
  onRemove?: () => void;
  removeLabel?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const { has } = useMissing();
  const items = [place?.[0] ?? '', 'newObservations'];
  const unfinished = (!!place && has(place)) || holds.some((at) => has([...items, at]));
  useOpenForJump(place?.slice(0, -1) ?? items, (step) => { if (place && step === place[place.length - 1]) setOpen(true); });
  useOpenForJump(items, (step) => { if (holds.includes(step)) setOpen(true); });
  return (
    <View style={[styles.card, done && styles.cardDone, style, unfinished && styles.cardUnfinished]}>
      {place && <QuestionAnchor path={place} />}
      <View style={styles.header}>
        <Pressable onPress={() => setOpen(!open)} style={styles.headerTap} hitSlop={8} accessibilityRole="button" accessibilityLabel={`${open ? 'Close' : 'Open'} ${title}`} accessibilityState={{ expanded: open }}>
          <MissingMark show={unfinished} />
          <Text style={[styles.cardKicker, { flex: 1 }, tint ? { color: tint } : null]}>{title}</Text>
          {done && !unfinished && <Ionicons name="checkmark-circle" size={18} color={colors.success} />}
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />
        </Pressable>
        {onRemove && (
          <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={removeLabel} hitSlop={10}>
            <Ionicons name="trash-outline" size={18} color={colors.danger} />
          </Pressable>
        )}
      </View>
      {open ? children : !!folded && <Text style={styles.folded} numberOfLines={2}>{folded}</Text>}
    </View>
  );
}

/** A small button inside a card: "New defect", "Another comment". */
function SmallButton({ label, icon = 'add', onPress }: { label: string; icon?: keyof typeof Ionicons.glyphMap; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.small, pressed && { opacity: 0.7 }]} hitSlop={6} accessibilityRole="button">
      <Ionicons name={icon} size={16} color={colors.barBlue} />
      <Text style={styles.smallText}>{label}</Text>
    </Pressable>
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

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** With more original photos than this, the card has a link past them to its status. */
const MANY_PHOTOS = 6;

function ParagraphCard({ index, paragraph: p, answer, place, defects, onOpen, onChange, onNewDefect, children }: {
  index: number;
  paragraph: BaselineParagraph;
  answer: ParagraphAnswer | undefined;
  /** [section, 'paragraphs', id] */
  place: string[];
  /** The new defects recorded with it (`children` are their cards), each with its place in the section's list. */
  defects: { o: NewObservation; at: number }[];
  onOpen: (uri: string) => void;
  onChange: (patch: Patch<ParagraphAnswer>) => void;
  onNewDefect: () => void;
  children: React.ReactNode;
}) {
  const notInspected = p.kind === 'not_inspected';
  const options = notInspected ? NOT_INSPECTED_OPTIONS : STATUS_OPTIONS;
  const status = answer?.status;
  const gaps = paragraphGaps(answer, defects.length);
  const comments = [answer?.note ?? '', ...(answer?.moreNotes ?? [])];
  const typed = comments.map((t) => t.trim()).filter(Boolean);
  const { scrollTo } = useContext(ScrollHereContext);
  const statusAt = useRef<React.ComponentRef<typeof View>>(null);
  const commentLabel =
    status === 'inspected_now' ? 'What you see now' :
    status === 'removed' ? 'Comment: what was removed' :
    status === 'changed' ? 'Comment: what has changed' :
    'Comment (optional)';
  const setComment = (i: number, text: string | undefined) =>
    onChange((a) => (i === 0 ? { note: text } : { moreNotes: (a.moreNotes ?? []).flatMap((t, j) => (j !== i - 1 ? [t] : text === undefined ? [] : [text])) }));
  const newPhotos = Object.values(answer?.after ?? {}).flat().length + (answer?.photos?.length ?? 0);

  return (
    <Card
      title={notInspected ? `PARAGRAPH ${index + 1} · NOT INSPECTED LAST TIME` : `PARAGRAPH ${index + 1}`}
      place={place}
      holds={defects.map(({ at }) => String(at))}
      done={!!status && gaps.length === 0 && defects.every(({ o }) => observationGaps(o, answer).length === 0)}
      folded={[
        options.find((o) => o.value === status)?.label ?? 'No answer yet',
        newPhotos > 0 && count(newPhotos, 'new photo'),
        defects.length > 0 && count(defects.length, 'new defect'),
        p.text || p.priorUpdate,
      ].filter(Boolean).join(' · ')}
    >
      {!!p.text && <Text style={styles.original}>{p.text}</Text>}
      {!!p.priorUpdate && <LastInspection text={p.priorUpdate} />}

      {p.photos.length > MANY_PHOTOS && (
        <Pressable onPress={() => scrollTo(statusAt.current)} hitSlop={8} accessibilityRole="button" style={{ marginTop: spacing.sm }}>
          <Text style={styles.link}>{count(p.photos.length, 'original photo')} · go to the status below them</Text>
        </Pressable>
      )}
      <BeforeAfterPhotos photos={p.photos} after={answer?.after} owner={p.id} name={`Paragraph ${index + 1}`} />
      <View style={styles.block}>
        <PhotosFieldRenderer
          field={{ key: 'photos', label: p.photos.length ? 'Other new photos' : 'New photos', type: 'photos', order: 0 }}
          value={answer?.photos as AnswerValue}
          onChange={(v) => onChange((a) => ({ photos: applyChange(a.photos, v) as string[] }))}
          path={[...place, 'photos']}
          onOpen={onOpen}
        />
      </View>

      <View ref={statusAt} collapsable={false} style={[styles.row, styles.block, styles.aboveButtons]}>
        <View style={{ flex: 1 }}><FieldLabel required>Status now</FieldLabel></View>
        <SmallButton label="New defect" icon="add-circle-outline" onPress={onNewDefect} />
      </View>
      <PillSelect
        options={options}
        value={status}
        onChange={(v) => {
          const s = v as ParagraphStatus;
          onChange({
            status: s,
            ...(answer?.showOriginal === undefined || status !== s ? { showOriginal: suggestShowOriginal(s) } : {}),
          });
          // The comment was written for the answer before; the report would print it with this one.
          if (status && status !== s && typed.length > 0) {
            Alert.alert(typed.length > 1 ? 'Keep the comments?' : 'Keep the comment?', `${typed.map((t) => `"${t}"`).join('\n')}\n\nThe answer is now "${options.find((o) => o.value === s)!.label}", and the report prints ${typed.length > 1 ? 'the comments' : 'the comment'} with it.`, [
              { text: 'Keep', style: 'cancel' },
              { text: 'Clear', style: 'destructive', onPress: () => onChange({ note: '', moreNotes: undefined }) },
            ]);
          }
        }}
      />

      {!!status && (
        <View style={styles.block}>
          {comments.map((text, i) => (
            <View key={i} style={i > 0 && styles.block}>
              {i === 0 ? <FieldLabel required={gaps.length > 0}>{commentLabel}</FieldLabel> : (
                <View style={styles.row}>
                  <View style={{ flex: 1 }}><FieldLabel>Comment {i + 1}</FieldLabel></View>
                  <Pressable onPress={() => setComment(i, undefined)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remove comment ${i + 1}`}>
                    <Ionicons name="trash-outline" size={16} color={colors.danger} />
                  </Pressable>
                </View>
              )}
              <PlainTextInput
                value={text}
                onChangeText={(v) => setComment(i, v)}
                multiline
                placeholder={i > 0 ? 'Another comment' : status === 'no_change' ? 'Anything worth adding (optional)' : status === 'removed' ? 'e.g. The garage has been removed' : undefined}
              />
            </View>
          ))}
          <View style={[styles.row, styles.small2]}>
            {typed.length === comments.length && <SmallButton label="Another comment" onPress={() => onChange((a) => ({ moreNotes: [...(a.moreNotes ?? []), ''] }))} />}
            {status === 'changed' && <SmallButton label="Add a new defect" icon="add-circle-outline" onPress={onNewDefect} />}
          </View>
        </View>
      )}

      {children}

      {!!status && p.photos.length > 0 && status !== 'not_accessible' && <ShowOriginalSwitch value={!!answer?.showOriginal} onChange={(v) => onChange({ showOriginal: v })} />}
    </Card>
  );
}

const LastInspection = ({ text }: { text: string }) => (
  <Text style={[styles.original, styles.prior]}>
    <Text style={{ fontWeight: '700', fontStyle: 'normal' }}>Last inspection: </Text>
    {text}
  </Text>
);

/** A list the office typed, one point per line. */
const Points = ({ title, text }: { title: string; text: string | undefined }) => {
  const points = (text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (points.length === 0) return null;
  return (
    <View style={styles.block}>
      <Text style={styles.cardKicker}>{title}</Text>
      {points.map((l, i) => <Text key={i} style={styles.original}>• {l}</Text>)}
    </View>
  );
};

/** Description and Overview: the original's description and scope, what the office added for this job, and the two questions about them. */
function DescriptionCards({ sectionKey, section, meta, answers, save, setParagraph }: {
  sectionKey: string;
  section: BaselineSection;
  meta: BaselineMeta;
  answers: PostDilapAnswers;
  save: (make: (latest: PostDilapAnswers) => PostDilapAnswers) => void;
  setParagraph: (id: string, patch: Patch<ParagraphAnswer>) => void;
}) {
  const description = section.paragraphs[0];
  // Written on app 1.4.0, which asked whether the description had changed: the report prints it after the description, so it stays in sight.
  const earlier = answers.paragraphs?.[POST_DILAP_DESCRIPTION_ID]?.note;
  const [hadNote] = useState(!!earlier?.trim());
  return (
    <>
      <Card title="ORIGINAL DESCRIPTION">
        {description ? <Text style={styles.original}>{description.text}</Text> : <Text style={styles.muted}>The original has no description.</Text>}
        {!!description?.priorUpdate && <LastInspection text={description.priorUpdate} />}
        {hadNote && (
          <View style={styles.block}>
            <FieldLabel>Your earlier comment on the description (the report prints it)</FieldLabel>
            <PlainTextInput value={earlier ?? ''} onChangeText={(note) => setParagraph(POST_DILAP_DESCRIPTION_ID, { note })} multiline />
          </View>
        )}
      </Card>

      <Card title="SCOPE" place={[sectionKey, 'scope']} done={answers.scope === 'same' || (answers.scope === 'different' && !!answers.scopeNote?.trim())}>
        <Text style={styles.cardKicker}>ORIGINAL SCOPE</Text>
        {meta.scope?.trim() ? <Text style={styles.original}>{meta.scope.trim()}</Text> : <Text style={styles.muted}>The original has no scope.</Text>}
        <Points title="ADDITIONS AND VARIATIONS FOR THIS JOB" text={meta.extras?.scopeChanges} />
        <Points title="EXTRA CONCERNS OF THE CLIENT (NOT PRINTED)" text={meta.extras?.clientConcerns} />
        <View style={styles.block}>
          <FieldLabel required>Is the scope of this inspection the same?</FieldLabel>
          <SegmentedToggle options={[{ value: 'same', label: 'Same' }, { value: 'different', label: 'Different' }]} value={answers.scope ?? null} onChange={(scope) => save((a) => ({ ...a, scope }))} />
        </View>
        {answers.scope === 'different' && (
          <View style={styles.block}>
            <FieldLabel required>What is different</FieldLabel>
            <PlainTextInput value={answers.scopeNote ?? ''} onChangeText={(scopeNote) => save((a) => ({ ...a, scopeNote }))} multiline placeholder="e.g. The rear garage was added to the inspection" />
          </View>
        )}
      </Card>

      <Card title="LIMITATIONS" place={[sectionKey, 'limitations']} done={answers.limitations === 'no' || (answers.limitations === 'yes' && !!answers.limitationsNote?.trim())}>
        <FieldLabel required>Are there any limitations?</FieldLabel>
        <SegmentedToggle options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} value={answers.limitations ?? null} onChange={(limitations) => save((a) => ({ ...a, limitations }))} />
        {answers.limitations === 'yes' && (
          <View style={styles.block}>
            <FieldLabel required>What are the limitations</FieldLabel>
            <PlainTextInput value={answers.limitationsNote ?? ''} onChangeText={(limitationsNote) => save((a) => ({ ...a, limitationsNote }))} multiline placeholder="e.g. There was no access to the locked shed" />
          </View>
        )}
      </Card>
    </>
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

/** A new defect inside a paragraph's card (`linked`), or a new observation at the end of the section. */
function ObservationCard({ title, observation: o, where, linked, gaps, place, onOpen, onChange, onRemove }: {
  title: string;
  observation: NewObservation;
  where: { label: string; example: string };
  linked: boolean;
  /** What it still needs. */
  gaps: string[];
  /** [section, 'newObservations', its place in the list] */
  place: string[];
  onOpen: (uri: string) => void;
  onChange: (patch: Patch<NewObservation>) => void;
  onRemove: () => void;
}) {
  return (
    <Card
      title={title}
      place={place}
      done={gaps.length === 0}
      folded={[(o.defectType ?? '').replace(/^(?:__other__:|other$)/i, ''), o.location].filter((t) => t?.trim()).join(' · ') || 'Nothing filled in yet'}
      style={linked ? styles.linked : styles.newCard}
      tint={colors.danger}
      onRemove={onRemove}
      removeLabel={linked ? 'Remove new defect' : 'Remove new observation'}
    >
      <FieldLabel required>{where.label}</FieldLabel>
      <PlainTextInput value={o.location ?? ''} onChangeText={(v) => onChange({ location: v })} placeholder={where.example} />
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
        field={{ key: 'photos', label: linked ? 'Photos of this defect' : 'Photos', type: 'photos', order: 0, required: !linked || gaps.includes('a photo') }}
        value={o.photos as AnswerValue}
        onChange={(v) => onChange((a) => ({ photos: applyChange(a.photos, v) as string[] }))}
        path={[...place, 'photos']}
        onOpen={onOpen}
      />
      {/* A defect recorded with a paragraph stands beside that one's photos, whose own switch shows the original. */}
      {!linked && <ShowOriginalSwitch value={o.showOriginal !== false} onChange={(v) => onChange({ showOriginal: v })} />}
    </Card>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  body: { padding: spacing.lg },
  content: { gap: spacing.md },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  muted: { color: colors.textSecondary, fontSize: 13, textAlign: 'center' },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.border },
  cardDone: { borderColor: colors.statusBorder },
  cardUnfinished: { borderColor: colors.danger },
  newCard: { borderColor: colors.primaryTint, borderWidth: 1.5 },
  linked: { borderColor: colors.primaryTint, borderWidth: 1.5, backgroundColor: colors.background, padding: spacing.md, marginTop: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.xs },
  headerTap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 28 },
  cardKicker: { fontSize: 11, fontWeight: '700', color: colors.textMuted, letterSpacing: 0.5 },
  folded: { fontSize: 13, color: colors.textSecondary },
  original: { fontSize: 14, lineHeight: 20, color: colors.textPrimary },
  prior: { marginTop: spacing.xs, fontStyle: 'italic', color: colors.textSecondary },
  block: { marginTop: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  small: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.barBlue, backgroundColor: colors.surface },
  smallText: { fontSize: 13, fontWeight: '700', color: colors.barBlue },
  small2: { flexWrap: 'wrap', marginTop: spacing.sm },
  aboveButtons: { marginBottom: spacing.sm },
  link: { fontSize: 13, fontWeight: '600', color: colors.barBlue },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.md },
  switchLabel: { flex: 1, fontSize: 13, color: colors.textSecondary },
  sizeHint: { fontSize: 12, color: colors.danger, marginTop: spacing.xs },
});
