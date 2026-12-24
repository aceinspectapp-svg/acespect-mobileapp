import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ScrollIntoViewContext, useKeyboardAwareScroll } from '../../components/ui/KeyboardScroll';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { colors, radius, spacing, typography } from '../../theme';
import { Button, ProgressBar } from '../../components/ui';
import { InspectionHeader } from '../../components/inspection/InspectionHeader';
import { SectionCard } from '../../components/inspection/SectionCard';
import { FieldListRenderer, SectionNavRenderer } from '../../components/inspection/fieldRenderers';
import { AreaSectionContext } from '../../components/inspection/fieldRenderers/areaPlace';
import { AiAreaContext } from '../../components/inspection/aiComment/AiScope';
import { applyChange, withAutoAnswers, type AnswerChange, type AnswerTree } from '../../components/inspection/fieldRenderers/types';
import { useSectionAnswers } from '../../hooks/useSectionAnswers';
import { useInspectionPosition } from '../../hooks/useInspectionPosition';
import { useInspectionDraft, BaselineSectionRef } from '../../context/InspectionDraftContext';
import { ActiveTemplate, getActiveTemplateCached, TemplateField } from '../../services/templateApi';
import { flattenSectionToDraft } from '../../utils/flattenSectionToDraft';
import { missingAnswers, missingList } from '../../utils/missingAnswers';
import { screenStep } from '../../utils/answerPath';
import { MissingContext, ScrollHereContext, useMissingAnswers, useScrollHere } from '../../components/inspection/fieldRenderers/missing';
import { InspectionDraftSelection } from '../../types/inspection';
import { INSPECTION_TYPES, PROPERTY_LABELS } from '../../constants/inspectionData';
import { getSectionGroupsForProperty, getSectionTitle } from '../../constants/inspectionSections';
import { getBaselineSections as fetchBaselineSections } from '../../services/inspectionApi';
import { mediaUri } from '../../config/api';
import { pinAllSectionTemplates } from '../../utils/pinAllSectionTemplates';
import { PhotoBackupBar } from '../../components/inspection/PhotoBackupBar';
import { PreviousStageItems } from '../../components/inspection/PreviousStageItems';
import { asTemplateField, usePreviousStage } from '../../hooks/usePreviousStage';
import { fieldsFor, withoutOwnRequirements } from '../../previousStage/logic';

/**
 * Every Post-Dilapidation job asks the same opinion of every section, on top
 * of whatever that section's own template already asks: has anything
 * changed since the baseline was recorded? Built here rather than stored on
 * the template, since it's the same three fields for every section
 * regardless of inspectionType/propertyType.
 */
const COMPARISON_FIELDS: TemplateField[] = [
  {
    key: 'comparisonResult', type: 'pill-select', label: 'Compared to the previous inspection', order: 0, required: true,
    options: [
      { value: 'no_change', label: 'No visibly significant change' },
      { value: 'changes', label: 'There are changes' },
    ],
  },
  {
    key: 'comparisonExplanation', type: 'textarea', label: 'What has changed?', order: 1, required: true,
    gate: { fieldKey: 'comparisonResult', equals: 'changes' },
  },
  {
    key: 'comparisonPhotos', type: 'photos', label: 'Photographic evidence of the change', order: 2, required: true,
    gate: { fieldKey: 'comparisonResult', equals: 'changes' },
  },
];

export interface DynamicSectionScreenProps {
  sectionKey: string;
  sectionName: string;
  icon: string;
  order: number;
  /**
   * Which template to fetch/render, if different from `sectionKey` itself --
   * every inspector-added custom section ("Add extra structure") gets its
   * own unique `sectionKey` for draft persistence, but they all render and
   * fetch the one shared `custom_structure` template. Defaults to
   * `sectionKey`, matching every fixed section screen.
   */
  templateKey?: string;
  onBack: () => void;
  onComplete: () => void;
  onGoHome: () => void;
  /** Only the very first section in the flow (Job Information) receives the
   *  wizard's fresh selection -- it pins inspectionTypeId/propertyTypeId
   *  onto the draft so every later section can read it back. */
  selection?: InspectionDraftSelection;
}

/**
 * Why the section needs a defect, for the leave-section alert: '"Any damage / defects?" is Yes' where every list that needs one belongs to
 * its own yes / no question ("Any damage / defects?", "Any defects identified at this stage?", "Notable Cracking?"); 'The condition here is
 * Average or Poor' where none does; where a section has both (Investigations: the condition's list and "Notable Cracking?"), neither --
 * the list of what is missing follows.
 */
function defectReason(fields: TemplateField[]): string {
  const lists: TemplateField[] = [];
  const walk = (level: TemplateField[]) => {
    for (const f of level) {
      if (f.repeat?.requireWhen) lists.push(f);
      walk(f.itemFields ?? []);
    }
  };
  walk(fields);
  const own = (f: TemplateField) => !!f.gate?.fieldKey && f.repeat?.requireWhen?.fieldKey === f.gate.fieldKey;
  const first = lists.find(own);
  if (!first) return 'The condition here is Average or Poor, so at least one defect';
  if (!lists.every(own)) return 'At least one defect';
  const levelOf = (level: TemplateField[]): TemplateField[] | undefined =>
    level.includes(first) ? level : level.map((f) => levelOf(f.itemFields ?? [])).find(Boolean);
  const label = levelOf(fields)?.find((q) => q.key === first.gate?.fieldKey)?.label.replace(/\s*\*$/, '') ?? 'Any damage / defects?';
  return `"${label}" is Yes, so at least one defect`;
}

/**
 * Generic section screen driven entirely by an admin-published template.
 * Replaces the hardcoded per-section screens: fetches (and pins, for the
 * lifetime of this draft) the active template for
 * (inspectionType, propertyType, sectionKey), renders its fields via
 * FieldListRenderer, and flattens the answers back into the exact
 * DraftSection shape the submit payload already expects.
 */
export function DynamicSectionScreen({
  sectionKey,
  sectionName,
  icon,
  order,
  templateKey = sectionKey,
  onBack,
  onComplete,
  onGoHome,
  selection,
}: DynamicSectionScreenProps) {
  const draft = useInspectionDraft();
  useInspectionPosition(sectionKey, sectionName); // where the inspector is, for when they leave (services/inspectionExit.ts)
  const keyboardScroll = useKeyboardAwareScroll();
  const [template, setTemplate] = useState<ActiveTemplate | null>(null);
  const [loadError, setLoadError] = useState(false);
  // Restore whatever was already filled in for this section -- a fresh {}
  // here is what made revisiting a section (hub -> section -> hub -> same
  // section again, which remounts this screen) show a blank form even
  // though the answers were already captured.
  const { answers: saved, change, latest: latestSaved, isOpen } = useSectionAnswers(sectionKey);
  // "Any damage / defects?" follows the condition: shown, checked and saved as the form sets it (withAutoAnswers).
  const formFields = template?.fields;
  const answers = useMemo(() => (formFields ? withAutoAnswers(formFields, saved) : saved), [formFields, saved]);
  const latest = () => (formFields ? withAutoAnswers(formFields, latestSaved()) : latestSaved());
  const scrollHere = useScrollHere(keyboardScroll.scrollRef);

  // Construction Stage, Previous Defects / Client List of Issues: the office's previous stage details, when loaded, replace the section's
  // own questions with the items and their answers (previousStage/logic.ts); with none loaded the section is exactly as before.
  const prev = usePreviousStage({
    sectionKey,
    enabled: draft.getTop().inspectionTypeId === 'construction_stage',
    inspectionId: draft.getTop().assignmentId ?? draft.getTop().draftId,
    answers,
    current: () => latestSaved(),
    replace: (next) => replaceAnswers(next),
  });
  /** The loaded items' questions for these answers ([] when none are loaded). */
  const prevQuestions = (tree: AnswerTree): TemplateField[] => (fieldsFor(sectionKey, tree) ?? []).filter((f) => f.type !== 'reference').map(asTemplateField);

  // Post-Dilapidation: this job is being assessed against an earlier
  // inspection. `undefined` = not checked yet, `null` = checked, no entry
  // for this section (a normal job, or a section the baseline never had).
  const isPostDilapidation = !!draft.getTop().baselineInspectionId;
  const [baselineSection, setBaselineSection] = useState<BaselineSectionRef | null | undefined>(undefined);
  useEffect(() => {
    if (!isPostDilapidation || !draft.getTop().assignmentId) {
      setBaselineSection(null);
      return;
    }
    const cached = draft.getBaselineSections();
    if (cached) {
      setBaselineSection(cached.find((s) => s.key === sectionKey) ?? null);
      return;
    }
    fetchBaselineSections(draft.getTop().assignmentId as string)
      .then((sections) => {
        draft.setBaselineSections(sections);
        setBaselineSection(sections.find((s) => s.key === sectionKey) ?? null);
      })
      .catch(() => setBaselineSection(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionKey, isPostDilapidation]);

  // The previous inspection's photos come as signed links that stop working after about 15 minutes. When one fails to load (the link has
  // lapsed while this screen was open), ask the server for the section again -- at most once every 20 seconds -- and the photos come back.
  const lastBaselineReload = useRef(0);
  const reloadBaseline = () => {
    const assignmentId = draft.getTop().assignmentId as string | undefined;
    if (!assignmentId || Date.now() - lastBaselineReload.current < 20_000) return;
    lastBaselineReload.current = Date.now();
    fetchBaselineSections(assignmentId)
      .then((sections) => {
        draft.setBaselineSections(sections);
        setBaselineSection(sections.find((s) => s.key === sectionKey) ?? null);
      })
      .catch(() => undefined);
  };

  // Job Information is first in the flow and owns the wizard's fresh
  // selection -- pin the raw ids onto the draft so every later section can
  // address templates without re-threading navigation params.
  useEffect(() => {
    if (!selection) return;
    const typeDef = INSPECTION_TYPES.find((t) => t.id === selection.inspectionTypeId);
    draft.setTop({
      inspectionTypeId: selection.inspectionTypeId,
      propertyTypeId: selection.propertyTypeId,
      inspectionType: typeDef?.title ?? selection.inspectionTypeId,
      propertyType: PROPERTY_LABELS[selection.propertyTypeId] ?? selection.propertyTypeId,
    });
    // Snapshot every section's template up front -- see pinAllSectionTemplates.
    pinAllSectionTemplates(draft, selection.inspectionTypeId, selection.propertyTypeId, selection.stageId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { inspectionTypeId, propertyTypeId } = draft.getTop();
  const pinKey = `${inspectionTypeId}:${propertyTypeId}:${templateKey}`;
  const displayName = getSectionTitle(sectionKey, propertyTypeId, sectionName, inspectionTypeId);
  // A defect's Location is chosen from the inspection's sections and the area it is logged in (fieldRenderers/areaPlace.tsx).
  const stageId = draft.getTop().stageId;
  const customNames = draft.getAllSections().filter((s) => s.key.startsWith('custom_')).map((s) => s.name).join('\n');
  const areaSection = useMemo(() => {
    const hub = getSectionGroupsForProperty(propertyTypeId, inspectionTypeId, stageId).flatMap((g) => g.sections.map((s) => s.title));
    return { section: displayName, sections: [...hub, ...(customNames ? customNames.split('\n') : [])] };
  }, [propertyTypeId, inspectionTypeId, stageId, customNames, displayName]);

  useEffect(() => {
    if (!inspectionTypeId || !propertyTypeId) return;
    const pinned = draft.getActiveTemplate(pinKey);
    if (pinned) {
      setTemplate(pinned);
      return;
    }
    setLoadError(false);
    getActiveTemplateCached(inspectionTypeId, propertyTypeId, templateKey)
      .then((t) => {
        draft.setActiveTemplate(pinKey, t);
        setTemplate(t);
      })
      .catch(() => setLoadError(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspectionTypeId, propertyTypeId, templateKey]);

  // The section saves itself a few seconds after the last edit (and so is copied to the server by the background saver), instead of only
  // when the inspector leaves the screen the "right" way. Leaving by the system back gesture, switching apps, or the app being closed
  // during a long photo session used to leave the server holding nothing but Job Information. It runs even if the screen has closed in
  // the meantime, so the last edits are never dropped.
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveLatest = useRef<() => void>(() => undefined);

  function setAnswer(key: string, value: AnswerChange) {
    change((prev) => {
      const next = { ...prev, [key]: applyChange(prev[key], value) };
      return formFields ? withAutoAnswers(formFields, next) : next;
    });
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => {
      autosaveTimer.current = null;
      saveLatest.current();
    }, 3000);
  }

  /** The office's items copied in (or updated): saved like an edit. */
  function replaceAnswers(next: AnswerTree) {
    change(() => next);
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => {
      autosaveTimer.current = null;
      saveLatest.current();
    }, 1000);
  }

  function retry() {
    if (!inspectionTypeId || !propertyTypeId) return;
    setLoadError(false);
    getActiveTemplateCached(inspectionTypeId, propertyTypeId, templateKey)
      .then((t) => {
        draft.setActiveTemplate(pinKey, t);
        setTemplate(t);
      })
      .catch(() => setLoadError(true));
  }

  // Comparison fields fold into the same completion/save checks as the
  // section's own template fields -- they live in the same `answers` tree,
  // just under their own keys, so this is a plain concat rather than a
  // second parallel completion mechanism.
  const allFields = useMemo(
    () => (isPostDilapidation ? [...(template?.fields ?? []), ...COMPARISON_FIELDS] : template?.fields ?? []),
    [template, isPostDilapidation],
  );

  // Split from the general softness every other `required` field gets
  // (recommended, never blocking -- see the footer hint below): a
  // mandatory-defect rule exists specifically because Condition = Average/
  // Poor without a recorded defect is a real inspection gap, not a
  // forgotten nice-to-have, so it's the one thing in this screen that
  // actually blocks leaving rather than just nagging.
  const missingIn = useCallback(
    (tree: AnswerTree) => [
      // While previous stage items show, the section's own (hidden) questions are not required; each item's answers are.
      ...missingAnswers(withoutOwnRequirements(sectionKey, template?.fields ?? [], tree), tree, { nav: template?.layout?.mode === 'section-nav' }),
      ...missingAnswers(prevQuestions(tree), tree).map((m) => ({ ...m, label: prev.missingLabels.get(m.steps[0] ?? '') ?? m.label })),
      ...(isPostDilapidation ? missingAnswers(COMPARISON_FIELDS, tree) : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [template, isPostDilapidation, sectionKey, prev.missingLabels],
  );
  const missing = useMemo(() => missingIn(answers), [missingIn, answers]);
  const defectsComplete = !!template && !missing.some((m) => m.kind === 'defect');
  const requiredFieldsComplete = !!template && !missing.some((m) => m.kind === 'answer');
  // The red marks are off until the inspector actually tries to leave an incomplete section -- a fresh section shouldn't look like it's
  // already full of errors. Once on, each mark clears itself as its answer is filled in.
  const marks = useMissingAnswers(missing);

  /** Pure save -- no navigation. Shared by every leave path below. */
  function persistSection(status: 'complete' | 'partial') {
    if (!template || !isOpen()) return;
    const tree = latest();
    if (tree !== latestSaved()) change(() => tree);
    const { fields, damages, reportText } = flattenSectionToDraft(allFields, tree);
    draft.setSection({
      key: sectionKey,
      name: displayName,
      icon,
      order,
      status,
      reportText,
      fields,
      damages,
    });
  }

  // What the autosave above writes: complete only when everything required is filled in, otherwise a draft ("partial").
  saveLatest.current = () => {
    // latest(), not `answers`: the screen may have closed since they were drawn
    persistSection(missingIn(latest()).length === 0 ? 'complete' : 'partial');
  };

  // The app going to the background may be the last thing it does: what the autosave was still waiting to save is saved now.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'background' || !autosaveTimer.current) return;
      clearTimeout(autosaveTimer.current);
      autosaveTimer.current = null;
      saveLatest.current();
      void draft.flush();
    });
    return () => sub.remove();
  }, [draft]);

  /**
   * Gate for every way to leave this screen -- the header/footer Back, the
   * Home icon, and the Complete Section button all route through this, each
   * passing its own actual destination as `leaveFn` (they're not the same:
   * Home goes to `popToTop`, Back/Complete land on the hub).
   *   - Defects unmet: hard block, no escape hatch -- `leaveFn` is never
   *     called. This is the one case with no way out except fixing it.
   *   - Other required fields unmet: same choice `handleComplete` always
   *     offered, just now available from every exit, not only the button --
   *     stay and finish, or save partial and go.
   *   - Fully valid: no prompt, just persist as complete and go -- so
   *     leaving via Back after correctly finishing every field doesn't
   *     silently leave the section's status stuck on whatever it was
   *     before, unlike tapping Complete Section explicitly.
   */
  function attemptLeave(leaveFn: () => void) {
    if (!template) {
      leaveFn();
      return;
    }
    if (!defectsComplete) {
      marks.show();
      const defects = missing.filter((m) => m.kind === 'defect');
      Alert.alert(
        'Defect details required',
        // A form with "Any damage / defects?" asks for a defect on Yes, whatever the condition.
        `${defectReason(template.fields)} must be recorded before you can leave this section.\n\n${missingList(defects)}`,
        [{ text: 'OK', onPress: () => marks.jumpTo(defects[0]) }],
      );
      return;
    }
    if (!requiredFieldsComplete) {
      marks.show();
      const keepEditing = () => marks.jumpTo(missing[0]);
      Alert.alert(
        'Section incomplete',
        `Still to fill in:\n${missingList(missing)}\n\nSave this as a draft and finish it later, or keep editing and complete it now.`,
        [
          // Closes the alert, stays on the screen and goes to the first missing answer.
          { text: 'Keep Editing', style: 'cancel', onPress: keepEditing },
          { text: 'Save as Draft', onPress: () => { persistSection('partial'); leaveFn(); } },
        ],
        // Tapping the dimmed area outside the box (Android only -- iOS's
        // native Alert has no backdrop-tap gesture at all) should count the
        // same as tapping "Keep Editing": stay put, no save.
        { cancelable: true, onDismiss: keepEditing },
      );
      return;
    }
    persistSection('complete');
    leaveFn();
  }

  const handleBack = () => attemptLeave(onBack);
  const handleGoHome = () => attemptLeave(onGoHome);
  const handleComplete = () => attemptLeave(onComplete);

  // Android's own back button (or back gesture) leaves the screen like Back does, so it goes through the same check. It used to skip it.
  // Only while this screen is the one on top; an open room / defect window closes first (its own onRequestClose).
  const onSystemBack = useRef(handleBack);
  onSystemBack.current = handleBack;
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        onSystemBack.current();
        return true;
      });
      return () => sub.remove();
    }, []),
  );

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <InspectionHeader
        title={displayName}
        subtitle={icon}
        onBack={handleBack}
        actions={[
          {
            icon: 'save-outline',
            accessibilityLabel: 'Save draft',
            // Was a no-op alert -- claimed to save without ever calling
            // persistSection. Now actually writes the current answers as
            // partial, same as the Save as Draft choice everywhere else.
            onPress: () => {
              persistSection('partial');
              Alert.alert('Draft saved', `${displayName} saved locally.`);
            },
          },
          { icon: 'home-outline', accessibilityLabel: 'Home', onPress: handleGoHome },
        ]}
      />
      <View style={styles.progressWrap}>
        <ProgressBar progress={0.6} />
      </View>

      {/* Keeps the footer's Back/Complete buttons above the keyboard instead
          of hidden behind it -- wraps the scroll area and footer together so
          both shift up as one when a text field is focused. */}
      <KeyboardAvoidingView
        style={styles.keyboardAvoider}
        behavior="padding"
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      >
        {!template ? (
          <View style={styles.loadingWrap}>
            {loadError ? (
              <>
                <Text style={styles.helper}>Couldn't load this section's form.</Text>
                <Button label="Retry" variant="outline" onPress={retry} />
              </>
            ) : (
              <ActivityIndicator color={colors.accentBlueFg} />
            )}
          </View>
        ) : (
          <ScrollIntoViewContext.Provider value={keyboardScroll.value}>
          <MissingContext.Provider value={marks.value}>
          <ScrollHereContext.Provider value={scrollHere.value}>
          <ScrollView ref={keyboardScroll.scrollRef} onScroll={keyboardScroll.onScroll} scrollEventThrottle={16} keyboardShouldPersistTaps="handled" style={styles.body} contentContainerStyle={styles.bodyContent} showsVerticalScrollIndicator={false}>
            <View ref={scrollHere.content} collapsable={false}>
            <PhotoBackupBar compact />
            {isPostDilapidation && baselineSection && (
              <View style={styles.baselineCard}>
                <Text style={styles.baselineLabel}>PREVIOUSLY RECORDED</Text>
                <Text style={styles.baselineText}>
                  {baselineSection.reportText || 'No summary was recorded for this section.'}
                </Text>
                {baselineSection.photos.length > 0 && (
                  <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={styles.baselinePhotos}>
                    {baselineSection.photos.map((uri) => (
                      <Image key={uri} source={{ uri: mediaUri(uri) }} style={styles.baselinePhoto} onError={reloadBaseline} />
                    ))}
                  </ScrollView>
                )}
              </View>
            )}
            {isPostDilapidation && baselineSection === null && (
              <View style={styles.baselineCard}>
                <Text style={styles.baselineText}>
                  The previous inspection didn't record this section — give your own assessment below.
                </Text>
              </View>
            )}

            <AiAreaContext.Provider value={displayName}>
            <AreaSectionContext.Provider value={areaSection}>
            <SectionCard title={displayName.toUpperCase()} accent="blue">
              {prev.refFields && prev.fields ? (
                <PreviousStageItems
                  refFields={prev.refFields}
                  fields={prev.fields}
                  scope={answers}
                  onChange={setAnswer}
                  path={[sectionKey]}
                  photosOf={prev.photosOf}
                  updated={prev.updated}
                />
              ) : template.layout?.mode === 'section-nav' ? (
                <SectionNavRenderer
                  fields={template.fields}
                  layout={template.layout}
                  scope={answers}
                  onChange={setAnswer}
                  path={[sectionKey]}
                />
              ) : (
                <FieldListRenderer
                  fields={template.fields}
                  scope={answers}
                  onChange={setAnswer}
                  path={[sectionKey]}
                />
              )}
            </SectionCard>
            </AreaSectionContext.Provider>

            {isPostDilapidation && (
              <SectionCard title="COMPARED TO PREVIOUS INSPECTION" accent="blue">
                <FieldListRenderer
                  fields={COMPARISON_FIELDS}
                  scope={answers}
                  onChange={setAnswer}
                  path={[sectionKey, screenStep('comparison')]}
                />
              </SectionCard>
            )}
            </AiAreaContext.Provider>
            <View style={{ height: keyboardScroll.extraBottom }} />
            </View>
          </ScrollView>
          </ScrollHereContext.Provider>
          </MissingContext.Provider>
          </ScrollIntoViewContext.Provider>
        )}

        <SafeAreaView edges={['bottom']} style={styles.footer}>
          <View style={styles.footerRow}>
            <Button label="Back" variant="outline" leftIcon="chevron-back" fitContent onPress={handleBack} />
            <Button
              label="Complete Section"
              variant="primaryGradient"
              rightIcon="checkmark"
              disabled={!template}
              onPress={handleComplete}
              style={styles.completeBtn}
            />
          </View>
          {template && !defectsComplete && (
            <Text style={styles.footerHintBlocking}>
              Defect details are required before you can leave this section
            </Text>
          )}
          {template && defectsComplete && !requiredFieldsComplete && (
            <Text style={styles.footerHint}>
              You can complete with required fields blank, but they're recommended
            </Text>
          )}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  progressWrap: { backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  keyboardAvoider: { flex: 1 },
  baselineCard: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  baselineLabel: { ...typography.caption, fontWeight: '700', color: colors.textMuted, letterSpacing: 0.5, marginBottom: spacing.xs },
  baselineText: { ...typography.bodySm, color: colors.textPrimary },
  baselinePhotos: { marginTop: spacing.sm },
  baselinePhoto: { width: 72, height: 72, borderRadius: radius.md, marginRight: spacing.sm, backgroundColor: colors.border },
  body: { flex: 1 },
  bodyContent: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  helper: { ...typography.caption, color: colors.accentBlueFg, textAlign: 'center', paddingHorizontal: spacing.xl },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.lg, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  completeBtn: { flex: 1 },
  footerHint: { ...typography.caption, color: colors.textMuted, textAlign: 'center', marginTop: spacing.sm },
  footerHintBlocking: { ...typography.caption, color: colors.danger, fontWeight: '700', textAlign: 'center', marginTop: spacing.sm },
});
