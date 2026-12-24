import React, { useState, useEffect } from 'react';
import { noteSubScreen } from '../../../services/inspectionExit';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { EmojiGlyph } from '../EmojiGlyph';
import { colors, radius, spacing, typography } from '../../../theme';
import { Button, ProgressBar } from '../../ui';
import type { TemplateField, TemplateFieldType, TemplateLayout } from '../../../services/templateApi';
import { AnswerChange, AnswerTree, AnswerValue, FieldRendererProps, applyChange, autoYesReason, isAutoYes, isGateSatisfied, isRepeatRequirementMet, withGroupLeads, withoutHiddenAnswers } from './types';
import { AreaLevelsContext, AreaPickerRenderer, firstLocation, useAreaPlace } from './areaPlace';
import { useInspectionDraft } from '../../../context/InspectionDraftContext';
import { photoFilesIn, screenStep } from '../../../utils/answerPath';
import { computeCategoryGroups, defaultInstanceLabel, instancesOf } from '../../../utils/missingAnswers';
import { MissingMark, QuestionAnchor, WindowScroll, useMissing, useOpenForJump } from './missing';
import { DEFECT_DETAIL_FIELDS, defectKey, defectScope, isDefectOpen } from './defectDetail';
import { meetsAllRequiredFields } from '../../../utils/flattenSectionToDraft';
import {
  ChipMultiSelectFieldRenderer,
  ColorSelectFieldRenderer,
  DateFieldRenderer,
  NumericFieldRenderer,
  PhotosFieldRenderer,
  PillSelectFieldRenderer,
  SelectTilesFieldRenderer,
  TextFieldRenderer,
  TextareaFieldRenderer,
  TileMultiSelectFieldRenderer,
  YesNoFieldRenderer,
} from './leafRenderers';

/**
 * Renders one level of a template's fields against one scope of the answer
 * tree -- the mobile equivalent of the web admin's recursive
 * `FieldListEditor`. `RepeatingGroupFieldRenderer`/`DamageListFieldRenderer`
 * call this again for each instance, which is how nested repetition (e.g.
 * InternalAreas' room types containing addable instances containing a
 * damage-list) "just works" without special-casing.
 */
export function FieldListRenderer({
  fields,
  scope,
  onChange,
  path,
}: {
  fields: TemplateField[];
  scope: AnswerTree;
  onChange: (key: string, value: AnswerChange) => void;
  path: string[];
}) {
  // Hidden questions' saved answers set aside, so a chain of gates hides all the way down (see withoutHiddenAnswers).
  const { has, is } = useMissing();
  const shown = withoutHiddenAnswers(fields, scope);
  const visible = withGroupLeads(fields, shown).filter((f) => isGateSatisfied(f, shown)).sort((a, b) => a.order - b.order);
  // A section-letter band only earns its place when it's actually dividing
  // this list into more than one named group -- a template where every
  // field shares the same letter (e.g. Job Information's whole form under
  // "A") would otherwise show a single, meaningless "SECTION A" banner.
  const distinctLetters = new Set(visible.map((f) => f.sectionLetter).filter(Boolean));
  const lettersAreMeaningful = distinctLetters.size > 1;
  let lastLetter: string | undefined;
  // A defect's Location finds the side, room or structure it is in from here (areaPlace.tsx).
  const areaLevels = React.useContext(AreaLevelsContext);
  const areaValue = React.useMemo(() => [...areaLevels, { fields, scope, path }], [areaLevels, fields, scope, path]);

  return (
    <AreaLevelsContext.Provider value={areaValue}>
      {visible.map((field) => {
        const Renderer = field.type === 'text' && field.areaPicker ? AreaPickerRenderer : FIELD_RENDERERS[field.type];
        if (!Renderer) return null;
        const showLetterHeader = lettersAreMeaningful && field.sectionLetter && field.sectionLetter !== lastLetter;
        // A field with no letter (e.g. "Number of storeys") sits inside the current group: it must not reset it, or the same band prints again after it.
        if (field.sectionLetter) lastLetter = field.sectionLetter;
        return (
          <React.Fragment key={field.key}>
            {showLetterHeader && (
              <View style={styles.letterHeaderBand}>
                <Text style={styles.letterHeaderText}>
                  {field.sectionLetter && field.sectionLetter.length <= 2 ? `SECTION ${field.sectionLetter}` : field.sectionLetter}
                </Text>
                <MissingMark show={visible.some((f) => f.sectionLetter === field.sectionLetter && hasBelow(has, path, f))} />
              </View>
            )}
            <QuestionAnchor path={[...path, field.key]} />
            <Renderer
              field={withGroupRequirement(field, visible, shown)}
              value={scope[field.key]}
              onChange={(v) => onChange(field.key, v)}
              path={[...path, field.key]}
              scope={shown}
              missing={is([...path, field.key])}
              locked={isAutoYes(field, shown)}
              lockedReason={autoYesReason(field, visible, shown)}
            />
            {isDefectOpen(field, scope) && (
              <View style={styles.defectCard}>
                <View style={styles.defectHeader}>
                  <Ionicons name="warning" size={16} color={colors.primary} />
                  <Text style={styles.defectTitle}>Defect details</Text>
                  <MissingMark show={has([...path, defectKey(field.key)])} />
                </View>
                <FieldListRenderer
                  fields={DEFECT_DETAIL_FIELDS}
                  scope={defectScope(field, scope)}
                  onChange={(k, v) => onChange(defectKey(field.key), (latest) => withAnswer(asAnswerTree(latest), k, v))}
                  path={[...path, defectKey(field.key)]}
                />
              </View>
            )}
          </React.Fragment>
        );
      })}
    </AreaLevelsContext.Provider>
  );
}

/**
 * An either/or question (`requiredGroup`) shows as optional -- no "*" -- once another question in its group is answered: filling
 * one makes the others optional (e.g. "Constructed — year or decade" / "Or under construction at stage"). Otherwise unchanged.
 */
function withGroupRequirement(field: TemplateField, siblings: TemplateField[], scope: AnswerTree): TemplateField {
  if (!field.required || !field.requiredGroup || isAnswered(scope[field.key])) return field;
  const otherAnswered = siblings.some((f) => f !== field && f.requiredGroup === field.requiredGroup && isAnswered(scope[f.key]));
  return otherAnswered ? { ...field, required: false } : field;
}

/** Something is missing in this question, or in the defect details under it. */
const hasBelow = (has: (path: string[]) => boolean, path: string[], field: TemplateField): boolean =>
  has([...path, field.key]) || (!!field.defectOn?.length && has([...path, defectKey(field.key)]));

/** The title of a repeating group, marked when something in one of its tabs / rooms / items is missing. */
function GroupTitle({ label, missing }: { label: string; missing: boolean }) {
  return (
    <View style={styles.groupTitleRow}>
      <Text style={[styles.groupLabel, styles.groupTitleText, missing && styles.missingText]}>{label}</Text>
      <MissingMark show={missing} />
    </View>
  );
}

/**
 * `tree` with one answer changed. Every list / tab / room below builds its new value this way, from the value as it is when the change is
 * applied (see AnswerChange) -- never from the one it last drew.
 */
function withAnswer(tree: AnswerTree, key: string, change: AnswerChange): AnswerTree {
  return { ...tree, [key]: applyChange(tree[key], change) };
}

function asAnswerTree(v: AnswerValue): AnswerTree {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as AnswerTree) : {};
}

/**
 * Whole-template navigation for the profiles whose sections carry many
 * sub-areas (Apartment's Internal has 13). Instead of one endless scroll, the
 * template's `sectionLetter` groups become a tap-through list, each opening in
 * its own full-screen form -- the same drill-down shape used inside a Part on
 * Public Assets, applied one level up. Opted into by the template's
 * `layout.mode === 'section-nav'`, never inferred.
 */
export function SectionNavRenderer({
  fields,
  layout,
  scope,
  onChange,
  path,
}: {
  fields: TemplateField[];
  layout: TemplateLayout;
  scope: AnswerTree;
  onChange: (key: string, value: AnswerChange) => void;
  path: string[];
}) {
  const [openLetter, setOpenLetter] = useState<string | null>(null);

  const ordered = [...fields].sort((a, b) => a.order - b.order);
  const order: string[] = [];
  const byLetter = new Map<string, TemplateField[]>();
  for (const f of ordered) {
    const letter = f.sectionLetter ?? 'General';
    if (!byLetter.has(letter)) {
      byLetter.set(letter, []);
      order.push(letter);
    }
    byLetter.get(letter)!.push(f);
  }
  const chrome = new Map((layout.groups ?? []).map((g) => [g.letter, g]));
  const openFields = openLetter ? byLetter.get(openLetter) : undefined;
  const { has } = useMissing();
  useOpenForJump(path, (step) => {
    const f = ordered.find((x) => x.key === step || defectKey(x.key) === step);
    if (f) setOpenLetter(f.sectionLetter ?? 'General');
  }, true);

  return (
    <>
      {order.map((letter) => {
        const groupFields = byLetter.get(letter)!;
        const filled = groupFields.some((f) => isAnswered(scope[f.key]));
        const meta = chrome.get(letter);
        const incomplete = groupFields.some((f) => hasBelow(has, path, f));
        return (
          <Pressable key={letter} style={[styles.navRow, incomplete && styles.rowIncomplete]} onPress={() => setOpenLetter(letter)}>
            <View style={styles.navRowIcon}>
              <EmojiGlyph text={meta?.icon ?? '📋'} size={20} color={colors.textSecondary} style={styles.navRowEmoji} />
            </View>
            <View style={styles.navRowText}>
              <Text style={[styles.navRowTitle, incomplete && styles.missingText]}>{letter}</Text>
              {!!meta?.hint && <Text style={styles.navRowHint} numberOfLines={1}>{meta.hint}</Text>}
            </View>
            {incomplete ? (
              <MissingMark show size={18} />
            ) : (
              <Ionicons
                name={filled ? 'checkmark-circle' : 'ellipse-outline'}
                size={18}
                color={filled ? colors.barBlue : colors.textMuted}
              />
            )}
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </Pressable>
        );
      })}
      <Modal visible={!!openFields} animationType="slide" onRequestClose={() => setOpenLetter(null)}>
        <SafeAreaProvider><SafeAreaView style={styles.categoryModalRoot} edges={['top', 'bottom']}>
          <View style={styles.categoryModalHeader}>
            <Pressable onPress={() => setOpenLetter(null)} hitSlop={8} style={styles.categoryModalBack}>
              <Ionicons name="chevron-back" size={20} color={colors.textPrimary} />
              <Text style={styles.categoryModalBackText}>Back</Text>
            </Pressable>
            <Text style={styles.categoryModalTitle} numberOfLines={1}>{openLetter}</Text>
            <View style={styles.categoryModalBack} />
          </View>
          <WindowScroll style={styles.categoryModalBody} contentContainerStyle={styles.categoryModalBodyContent}>
            {openFields && (
              <FieldListRenderer
                fields={openFields.map((f) => ({ ...f, sectionLetter: undefined }))}
                scope={scope}
                onChange={onChange}
                path={[...path, screenStep(openLetter ?? '')]}
              />
            )}
          </WindowScroll>
          <View style={styles.categoryModalFooter}>
            <Button label="Back" variant="outline" leftIcon="chevron-back" fitContent onPress={() => setOpenLetter(null)} />
            <Button
              label="Next"
              variant="primaryGradient"
              rightIcon="checkmark"
              style={styles.categoryModalFooterNext}
              onPress={() => setOpenLetter(null)}
            />
          </View>
        </SafeAreaView></SafeAreaProvider>
      </Modal>
    </>
  );
}

/**
 * repeating-group / damage-list share this renderer: both are a list of
 * instances, each rendering `itemFields` via FieldListRenderer. Only the
 * chrome (tab strip vs scrollable strip vs checklist rows) and defaults
 * differ, driven by `field.repeat`.
 */
export function RepeatingFieldRenderer(props: FieldRendererProps) {
  const presentation = props.field.repeat?.presentation ?? 'strip';
  if (presentation === 'checklist') return <ChecklistRenderer {...props} />;
  if (presentation === 'fixed-tabs' || presentation === 'nested') {
    return props.field.repeat?.collapsible ? <FixedListRenderer {...props} /> : <FixedTabsRenderer {...props} />;
  }
  return <StripListRenderer {...props} />;
}

/** Fixed rows, each an implicit yes/no + conditional note (e.g. NotesPostProject's movement checklist). */
function ChecklistRenderer({ field, value, onChange, path, missing }: FieldRendererProps) {
  const itemFields = field.itemFields ?? [];
  const record = asAnswerTree(value) as unknown as Record<string, AnswerTree>;
  const { has } = useMissing();
  return (
    <View style={[styles.block, missing && styles.missingBlock]}>
      <GroupTitle label={field.label} missing={has(path)} />
      {(field.repeat?.fixedInstances ?? []).map((inst) => {
        const instScope = record[inst.key] ?? {};
        return (
          <View key={inst.key} style={styles.checklistRow}>
            <FieldListRenderer
              fields={itemFields.map((f) => (f.key === 'value' ? { ...f, label: inst.label } : f))}
              scope={instScope}
              onChange={(k, v) => onChange((latest) => withAnswer(asAnswerTree(latest), inst.key, (cur) => withAnswer(asAnswerTree(cur), k, v)))}
              path={[...path, inst.key]}
            />
          </View>
        );
      })}
    </View>
  );
}

/** Fixed named tabs (Elevations' 4 sides, RoofChimneys' 2) or a fixed set with addable extra instances (InternalAreas' room types). */
function FixedTabsRenderer({ field, value, onChange, path, missing }: FieldRendererProps) {
  const repeat = field.repeat ?? { presentation: 'fixed-tabs' as const };
  const itemFields = field.itemFields ?? [];
  const record = asAnswerTree(value) as unknown as Record<string, AnswerTree>;
  // Derived from the answer tree rather than local state, so added instances
  // survive leaving and re-entering the section along with their answers.
  const allInstances = instancesOf(field, value);
  const [activeKey, setActiveKey] = useState<string>(allInstances[0]?.key ?? '');
  const active = allInstances.find((i) => i.key === activeKey) ?? allInstances[0];
  const { has } = useMissing();
  useOpenForJump(path, setActiveKey);
  // The tab in front of a section's own tab strip (Elevations → Rear) is part of where the inspector is (services/inspectionExit.ts).
  const sectionOfTabs = path.length === 2 ? String(path[0]) : undefined;
  const activeLabel = active?.label;
  useEffect(() => {
    if (sectionOfTabs && activeLabel) void noteSubScreen(sectionOfTabs, activeLabel);
  }, [sectionOfTabs, activeLabel]);

  function addInstance() {
    const key = `extra_${Date.now()}`;
    onChange((latest) => ({ ...asAnswerTree(latest), [key]: {} }));
    setActiveKey(key);
  }

  return (
    <View style={[styles.block, missing && styles.missingBlock]}>
      <GroupTitle label={field.label} missing={has(path)} />
      <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={styles.tabStrip}>
        {allInstances.map((inst) => {
          const isActive = inst.key === active?.key;
          const incomplete = has([...path, inst.key]);
          return (
            <Pressable
              key={inst.key}
              onPress={() => setActiveKey(inst.key)}
              style={[styles.tab, isActive && styles.tabActive, incomplete && styles.tabIncomplete]}
            >
              <Text style={[styles.tabText, isActive && styles.tabTextActive, incomplete && styles.tabTextIncomplete]}>{inst.label}</Text>
              <MissingMark show={incomplete} size={14} />
            </Pressable>
          );
        })}
        {repeat.addable && (
          <Pressable onPress={addInstance} style={styles.tab}>
            <Ionicons name="add" size={14} color={colors.barBlue} />
          </Pressable>
        )}
      </ScrollView>
      {active && (
        // Keyed by the tab, so each elevation / room gets its own inputs: without it React reused one set of inputs for every tab and a
        // box's local text (and any open damage form) carried over from the tab before ("repeats from Left").
        <View key={active.key} style={styles.instanceCard}>
          <FieldListRenderer
            fields={itemFields}
            // `__instanceKey` is synthetic -- not a real template field, never
            // written back by any renderer (nothing has that key) -- injected
            // purely so an itemField can `gate` on which fixed instance it's
            // currently being asked within (e.g. "Party wall abutting next
            // property?" only makes physical sense on a Left/Right elevation,
            // never Front/Rear: gate {fieldKey:"__instanceKey", equalsAny:["left","right"]}).
            scope={{ ...(record[active.key] ?? {}), __instanceKey: active.key }}
            onChange={(k, v) => onChange((latest) => withAnswer(asAnswerTree(latest), active.key, (cur) => withAnswer(asAnswerTree(cur), k, v)))}
            path={[...path, active.key]}
          />
        </View>
      )}
    </View>
  );
}

function isAnswered(v: AnswerValue): boolean {
  if (Array.isArray(v)) return v.length > 0;
  return v !== undefined && v !== '';
}

/** "average, poor" -> "Average or Poor" for the requireWhen inline warning. */
function humanizeList(values: string[]): string {
  const titled = values.map((v) => v.charAt(0).toUpperCase() + v.slice(1));
  if (titled.length <= 1) return titled[0] ?? '';
  return `${titled.slice(0, -1).join(', ')} or ${titled[titled.length - 1]}`;
}

/** What every recorded defect must have, in words ("a description and a photo"). */
const needsInEach = (each: string[]): string => {
  // Construction Stage also asks where each defect is, and keeps its description in "description": "its location, a description and a photo".
  const parts = [each.includes('location') && 'its location', (each.includes('notes') || each.includes('description')) && 'a description', each.includes('photos') && 'a photo'].filter(Boolean) as string[];
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? '');
};

/** Why a defect list still needs a defect. */
function requirementText(field: TemplateField): string {
  const when = field.repeat?.requireWhen;
  const each = field.repeat?.requiredInEach;
  // A list of its own question needs no reason; a condition's list keeps it (Dec 24 2026: a photo in each defect of these too).
  if (each && (!when || when.fieldKey === field.gate?.fieldKey)) return needsInEach(each) ? `Add at least one defect, with ${needsInEach(each)}.` : 'Add at least one defect.';
  return when ? `Add at least one defect — required because ${when.fieldKey} is ${humanizeList(when.equals)}.` : '';
}

/**
 * A Part's fields split into always-visible "lead" fields plus a tab strip,
 * one tab per category the inspector checked off in the selector
 * (chip-multiselect) field -- switching categories swaps which group's
 * fields render inline below the strip, no per-category modal round-trip
 * (was: tap a row, open a full-screen form, back out, tap the next row).
 * A tab turns red once the inspector has tried to leave the section and that
 * category still has something missing, as every other tab does.
 */
function CategoryNavForm({
  itemFields,
  selectorFieldKey,
  scope,
  onChange,
  path,
}: {
  itemFields: TemplateField[];
  selectorFieldKey: string;
  scope: AnswerTree;
  onChange: (key: string, value: AnswerChange) => void;
  path: string[];
}) {
  const leadFields = itemFields.filter((f) => !f.sectionLetter);
  const selectorField = itemFields.find((f) => f.key === selectorFieldKey);
  const groups = computeCategoryGroups(itemFields, selectorField);
  const selectedRaw = scope[selectorFieldKey];
  const selected = Array.isArray(selectedRaw) ? (selectedRaw as string[]) : [];
  const selectedGroups = groups.filter((g) => selected.includes(g.equalsValue));
  const [activeLetter, setActiveLetter] = useState<string | null>(null);
  const active = selectedGroups.find((g) => g.letter === activeLetter) ?? selectedGroups[0];
  const { has } = useMissing();
  useOpenForJump(path, (step) => {
    const g = selectedGroups.find((x) => x.fields.some((f) => f.key === step || defectKey(f.key) === step));
    if (g) setActiveLetter(g.letter);
  });

  return (
    <>
      <FieldListRenderer fields={leadFields} scope={scope} onChange={onChange} path={path} />
      {selectedGroups.length > 0 && (
        <View style={styles.categoryNavBlock}>
          <Text style={styles.groupLabel}>Fill in each selected item</Text>
          <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={styles.tabStrip}>
            {selectedGroups.map((g) => {
              const isActive = g.letter === active?.letter;
              const incomplete = g.fields.some((f) => hasBelow(has, path, f));
              return (
                <Pressable
                  key={g.letter}
                  onPress={() => setActiveLetter(g.letter)}
                  style={[styles.tab, isActive && styles.tabActive, incomplete && styles.tabIncomplete]}
                >
                  <Text
                    style={[
                      styles.tabText,
                      isActive && styles.tabTextActive,
                      incomplete && styles.tabTextIncomplete,
                    ]}
                  >
                    {g.label}
                  </Text>
                  <MissingMark show={incomplete} size={14} />
                </Pressable>
              );
            })}
          </ScrollView>
          {active && (
            <View style={styles.instanceCard}>
              <FieldListRenderer
                fields={active.fields}
                scope={scope}
                onChange={onChange}
                path={[...path, screenStep(active.letter)]}
              />
            </View>
          )}
        </View>
      )}
    </>
  );
}

/**
 * Fixed instances rendered as a numbered checklist with a progress header
 * rather than a tab strip -- what a long fixed set (Internal Areas' 11 room
 * types) needs, since 11 tabs in a horizontal scroller hides most of them and
 * gives no sense of how much is left. Each row opens its own full-screen form.
 * Opted into with `repeat.collapsible`.
 */
function FixedListRenderer({ field, value, onChange, path, missing }: FieldRendererProps) {
  const repeat = field.repeat ?? { presentation: 'fixed-tabs' as const };
  const itemFields = field.itemFields ?? [];
  const record = asAnswerTree(value) as unknown as Record<string, AnswerTree>;
  const { removePhotos } = useInspectionDraft();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const titleKey = repeat.titleFieldKey;
  const noun = repeat.itemNoun ?? 'item';
  const nounTitle = noun.charAt(0).toUpperCase() + noun.slice(1);

  /** The inspector's own name for an instance, when they've typed one. */
  // Added instances are derived from the answer tree, not local state, so they
  // survive leaving and re-entering the section the same way their answers do.
  const allInstances = instancesOf(field, value);
  const open = allInstances.find((i) => i.key === openKey);
  const { has } = useMissing();
  const anyMissing = has(path);
  useOpenForJump(path, setOpenKey, true);

  // Naming an instance isn't inspecting it -- a renamed but otherwise empty
  // room still reads as Pending.
  const isRecorded = (key: string) =>
    Object.entries(record[key] ?? {}).some(([k, v]) => k !== titleKey && isAnswered(v));
  const doneCount = allInstances.filter((i) => isRecorded(i.key)).length;
  const total = allInstances.length || 1;
  const pct = Math.round((doneCount / total) * 100);

  // A name box the inspector cleared stays empty while they are in the room, so they can type a new name; the standard name goes
  // back in only when they leave the room with the box still empty.
  function closeOpen() {
    const key = openKey;
    setOpenKey(null);
    if (!key || !titleKey) return;
    const label = instancesOf(field, value).find((i) => i.key === key)?.label;
    if (!label) return;
    onChange((latest) => {
      const inst = asAnswerTree(asAnswerTree(latest)[key]);
      const title = inst[titleKey];
      if (title === undefined || (typeof title === 'string' && title.trim())) return latest;
      return withAnswer(asAnswerTree(latest), key, (cur) => withAnswer(asAnswerTree(cur), titleKey, label));
    });
  }

  function addInstance() {
    const key = `extra_${Date.now()}`;
    onChange((latest) => ({ ...asAnswerTree(latest), [key]: {} }));
    setOpenKey(key);
  }

  function removeInstance(key: string) {
    onChange((latest) => {
      const next = { ...asAnswerTree(latest) };
      delete next[key];
      return next;
    });
    removePhotos(photoFilesIn(record[key])); // its photos go with it
    if (openKey === key) setOpenKey(null);
  }

  return (
    <View style={[styles.block, missing && styles.missingBlock]}>
      <View style={styles.progressCard}>
        <View style={styles.progressHeadRow}>
          <Text style={[styles.progressTitle, anyMissing && styles.missingText]}>{nounTitle} Progress</Text>
          <MissingMark show={anyMissing} />
          <Text style={styles.progressPct}>{pct}%</Text>
        </View>
        <ProgressBar progress={doneCount / total} />
        <Text style={styles.progressSub}>
          {doneCount} of {allInstances.length} {noun}
          {allInstances.length === 1 ? '' : 's'} recorded
        </Text>
      </View>

      {allInstances.map((inst, idx) => {
        const recorded = isRecorded(inst.key);
        const incomplete = has([...path, inst.key]);
        return (
          <Pressable key={inst.key} style={[styles.numberedRow, incomplete && styles.rowIncomplete]} onPress={() => setOpenKey(inst.key)}>
            <View style={[styles.numberBubble, recorded && styles.numberBubbleDone]}>
              <Text style={[styles.numberBubbleText, recorded && styles.numberBubbleTextDone]}>{idx + 1}</Text>
            </View>
            <Text style={[styles.numberedRowLabel, incomplete && styles.missingText]} numberOfLines={1}>
              {idx + 1}. {inst.label}
            </Text>
            <MissingMark show={incomplete} />
            <View style={[styles.statusPill, recorded && styles.statusPillDone, incomplete && styles.statusPillIncomplete]}>
              <Text style={[styles.statusPillText, recorded && styles.statusPillTextDone, incomplete && styles.missingText]}>
                {incomplete ? 'Incomplete' : recorded ? 'Recorded' : 'Pending'}
              </Text>
            </View>
            {inst.added && (
              <Pressable onPress={() => removeInstance(inst.key)} hitSlop={8}>
                <Ionicons name="trash-outline" size={16} color={colors.textMuted} />
              </Pressable>
            )}
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </Pressable>
        );
      })}

      {repeat.addable && (
        <Pressable onPress={addInstance} style={styles.addBtn}>
          <Ionicons name="add" size={14} color={colors.barBlue} />
          <Text style={styles.addBtnText}>{repeat.addButtonLabel ?? `Add ${nounTitle}`}</Text>
        </Pressable>
      )}

      <Modal visible={!!open} animationType="slide" onRequestClose={closeOpen}>
        <SafeAreaProvider><SafeAreaView style={styles.categoryModalRoot} edges={['top', 'bottom']}>
          <View style={styles.categoryModalHeader}>
            <Pressable onPress={closeOpen} hitSlop={8} style={styles.categoryModalBack}>
              <Ionicons name="chevron-back" size={20} color={colors.textPrimary} />
              <Text style={styles.categoryModalBackText}>Back</Text>
            </Pressable>
            <Text style={styles.categoryModalTitle} numberOfLines={1}>{open?.label}</Text>
            <View style={styles.categoryModalBack} />
          </View>
          <WindowScroll style={styles.categoryModalBody} contentContainerStyle={styles.categoryModalBodyContent}>
            {open && (
              <FieldListRenderer
                fields={itemFields}
                // The title field (roomName) shows the instance's standard
                // name by default rather than sitting empty -- inspectors
                // couldn't see what name they'd end up with. Display-only:
                // nothing is written to the answer tree unless they actually
                // edit it, so "blank = standard name" still holds if untouched.
                scope={
                  titleKey && (record[open.key] ?? {})[titleKey] === undefined
                    ? { ...(record[open.key] ?? {}), [titleKey]: open.label }
                    : record[open.key] ?? {}
                }
                // The standard name shown in the title box is saved with the room's first answer, so the office sees the same name the
                // inspector saw (a blank title used to reach the server, and a template marking it required held the section open).
                onChange={(k, v) =>
                  onChange((latest) =>
                    withAnswer(asAnswerTree(latest), open.key, (cur) => {
                      const inst = withAnswer(asAnswerTree(cur), k, v);
                      const title = titleKey ? inst[titleKey] : undefined;
                      // Only a name box never touched: one the inspector cleared stays empty until they leave the room (closeOpen).
                      if (titleKey && k !== titleKey && title === undefined) inst[titleKey] = open.label;
                      return inst;
                    }),
                  )
                }
                path={[...path, open.key]}
              />
            )}
          </WindowScroll>
          <View style={styles.categoryModalFooter}>
            <Button label="Back" variant="outline" leftIcon="chevron-back" fitContent onPress={closeOpen} />
            <Button
              label="Next"
              variant="primaryGradient"
              rightIcon="checkmark"
              style={styles.categoryModalFooterNext}
              onPress={closeOpen}
            />
          </View>
        </SafeAreaView></SafeAreaProvider>
      </Modal>
    </View>
  );
}

const asList = (v: AnswerValue): AnswerTree[] => (Array.isArray(v) ? (v as AnswerTree[]) : []);

/** Scrollable, freely addable list of instances (most sections) or a damage-list. State mostly lives in the answer tree; only which modal (if any) is open is local. */
function StripListRenderer({ field, value, onChange, path, scope, missing }: FieldRendererProps) {
  const itemFields = field.itemFields ?? [];
  const place = useAreaPlace();
  const list = asList(value);
  const requirementMet = isRepeatRequirementMet(field, value, scope);
  const requireWhen = field.repeat?.requireWhen;
  // "collapsible" means: don't render instances inline at all -- show a
  // tap-to-open list of just their titles, each opening its full form in a
  // full-screen window (mirrors CategoryNavForm's own drill-down one level
  // up, for repeating groups whose itemFields are long enough that having
  // every instance on-screen at once doesn't scale, e.g. a checklist-gated
  // Part).
  const openInModal = !!field.repeat?.collapsible;
  const categoryNav = field.repeat?.categoryNav;
  const { removePhotos } = useInspectionDraft();
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const { has } = useMissing();
  const names = instancesOf(field, value).map((i) => i.label);
  useOpenForJump(path, (step) => {
    if (openInModal) setOpenIdx(Number(step));
  }, true);

  function updateInstance(idx: number, k: string, v: AnswerChange) {
    onChange((latest) => {
      const next = [...asList(latest)];
      if (idx >= next.length) return latest; // it was removed in the meantime
      const inst = withAnswer(next[idx] ?? {}, k, v);
      // The default name shown in the title box ("Part A") is saved with the instance's first answer, as FixedListRenderer does.
      const titleKey = field.repeat?.titleFieldKey;
      // Only where that default is shown (the instance opens in its own window), so other lists keep their old blank-title behaviour.
      // Only a name box never touched: one the inspector cleared stays empty until they close the window (restoreTitle).
      if (openInModal && titleKey && k !== titleKey && field.type !== 'damage-list' && inst[titleKey] === undefined) inst[titleKey] = defaultInstanceLabel(field, idx);
      next[idx] = inst;
      return next;
    });
  }
  // As FixedListRenderer's closeOpen: a cleared name box gets the default name back when the window closes (closeOpenInstance), not while typing.
  function restoreTitle(idx: number | null) {
    const titleKey = field.repeat?.titleFieldKey;
    if (idx === null || !titleKey || field.type === 'damage-list') return;
    onChange((latest) => {
      const next = [...asList(latest)];
      const title = next[idx]?.[titleKey];
      if (!next[idx] || title === undefined || (typeof title === 'string' && title.trim())) return latest;
      next[idx] = withAnswer(next[idx] ?? {}, titleKey, defaultInstanceLabel(field, idx));
      return next;
    });
  }
  function addInstance() {
    // A new defect starts at the place the inspector is in; its Location can still be changed (areaPlace.tsx).
    const first = field.type === 'damage-list' ? firstLocation(itemFields, place) : undefined;
    onChange((latest) => [...asList(latest), first ?? {}]);
    if (openInModal) setOpenIdx(list.length);
  }
  function removeInstance(idx: number) {
    onChange((latest) => asList(latest).filter((_, i) => i !== idx));
    removePhotos(photoFilesIn(list[idx])); // its photos go with it
    if (openIdx === idx) setOpenIdx(null);
  }

  /**
   * Leaving the open defect / part. A new one that was never touched is simply dropped (it used to stay behind as an empty row), and
   * one with required answers still missing is not saved without asking: the inspector keeps editing, discards it, or keeps it as a draft.
   */
  function closeOpenInstance() {
    if (openIdx === null) return;
    const idx = openIdx;
    const inst = list[idx] ?? {};
    const titleKey = field.repeat?.titleFieldKey;
    if (Object.keys(inst).every((k) => k === titleKey)) {
      removeInstance(idx);
      return;
    }
    const mustFill = titleKey ? itemFields.filter((f) => f.key !== titleKey) : itemFields;
    if (!meetsAllRequiredFields(mustFill, inst)) {
      Alert.alert(
        'Not complete yet',
        'Some required answers are missing (for example the description or a photo). Keep editing, discard this one, or keep it as a draft and finish it later.',
        [
          { text: 'Keep Editing', style: 'cancel' },
          { text: 'Discard', style: 'destructive', onPress: () => removeInstance(idx) },
          { text: 'Keep as Draft', onPress: () => { setOpenIdx(null); restoreTitle(idx); } },
        ],
      );
      return;
    }
    setOpenIdx(null);
    restoreTitle(idx);
  }

  if (openInModal) {
    const openInst = openIdx !== null ? list[openIdx] : undefined;
    return (
      <View style={[styles.block, missing && styles.missingBlock]}>
        <GroupTitle label={field.label} missing={has(path)} />
        {!requirementMet && requireWhen && (
          <View style={styles.requireWarning}>
            <Ionicons name="alert-circle" size={16} color={colors.danger} />
            <Text style={styles.requireWarningText}>
              {requirementText(field)}
            </Text>
          </View>
        )}
        {list.map((_, idx) => (
          <Pressable key={idx} style={[styles.categoryRow, has([...path, String(idx)]) && styles.rowIncomplete]} onPress={() => setOpenIdx(idx)}>
            <View style={styles.instanceHeaderTitleRow}>
              <Ionicons name="document-text-outline" size={18} color={colors.barBlue} />
              <Text style={[styles.categoryRowLabel, has([...path, String(idx)]) && styles.missingText]}>{names[idx]}</Text>
              <MissingMark show={has([...path, String(idx)])} />
            </View>
            <View style={styles.categoryRowActions}>
              {(list.length > 1 || field.type === 'damage-list') && (
                <Pressable onPress={() => removeInstance(idx)} hitSlop={8}>
                  <Ionicons name="trash-outline" size={16} color={colors.textMuted} />
                </Pressable>
              )}
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </View>
          </Pressable>
        ))}
        {(field.repeat?.addable ?? true) && (
          <Pressable onPress={addInstance} style={styles.addBtn}>
            <Ionicons name="add" size={14} color={colors.barBlue} />
            <Text style={styles.addBtnText}>{field.repeat?.addButtonLabel ?? `Add ${field.label}`}</Text>
          </Pressable>
        )}
        <Modal visible={openIdx !== null} animationType="slide" onRequestClose={closeOpenInstance}>
          <SafeAreaProvider><SafeAreaView style={styles.categoryModalRoot} edges={['top', 'bottom']}>
            <View style={styles.categoryModalHeader}>
              <Pressable onPress={closeOpenInstance} hitSlop={8} style={styles.categoryModalBack}>
                <Ionicons name="chevron-back" size={20} color={colors.textPrimary} />
                <Text style={styles.categoryModalBackText}>Back</Text>
              </Pressable>
              <Text style={styles.categoryModalTitle} numberOfLines={1}>
                {openIdx !== null ? names[openIdx] : ''}
              </Text>
              <View style={styles.categoryModalBack} />
            </View>
            <WindowScroll style={styles.categoryModalBody} contentContainerStyle={styles.categoryModalBodyContent}>
              {openInst && openIdx !== null && (() => {
                // Display-only default so a new instance's name field isn't
                // just sitting blank -- nothing is written to the answer
                // tree unless the inspector actually edits it, so "blank =
                // standard name" still holds if untouched (same contract as
                // FixedListRenderer's own version of this below).
                const titleKey = field.repeat?.titleFieldKey;
                const prefilledScope = titleKey && openInst[titleKey] === undefined
                  ? { ...openInst, [titleKey]: defaultInstanceLabel(field, openIdx) }
                  : openInst;
                return categoryNav ? (
                  <CategoryNavForm
                    itemFields={itemFields}
                    selectorFieldKey={categoryNav.selectorFieldKey}
                    scope={prefilledScope}
                    onChange={(k, v) => updateInstance(openIdx, k, v)}
                    path={[...path, String(openIdx)]}
                  />
                ) : (
                  <FieldListRenderer
                    fields={itemFields}
                    scope={prefilledScope}
                    onChange={(k, v) => updateInstance(openIdx, k, v)}
                    path={[...path, String(openIdx)]}
                  />
                );
              })()}
            </WindowScroll>
            <View style={styles.categoryModalFooter}>
              <Button label="Back" variant="outline" leftIcon="chevron-back" fitContent onPress={closeOpenInstance} />
              <Button
                label="Next"
                variant="primaryGradient"
                rightIcon="checkmark"
                style={styles.categoryModalFooterNext}
                onPress={closeOpenInstance}
              />
            </View>
          </SafeAreaView></SafeAreaProvider>
        </Modal>
      </View>
    );
  }

  return (
    <View style={[styles.block, missing && styles.missingBlock]}>
      <GroupTitle label={field.label} missing={has(path)} />
      {!requirementMet && requireWhen && (
        <View style={styles.requireWarning}>
          <Ionicons name="alert-circle" size={16} color={colors.danger} />
          <Text style={styles.requireWarningText}>
            {requirementText(field)}
          </Text>
        </View>
      )}
      {list.map((instScope, idx) => (
        <View key={idx} style={styles.instanceCard}>
          <View style={styles.instanceHeader}>
            <View style={styles.instanceHeaderTitleRow}>
              <Text style={[styles.instanceTitle, has([...path, String(idx)]) && styles.missingText]}>{names[idx]}</Text>
              <MissingMark show={has([...path, String(idx)])} />
            </View>
            {(list.length > 1 || field.type === 'damage-list') && (
              <Pressable onPress={() => removeInstance(idx)} hitSlop={8}>
                <Ionicons name="trash-outline" size={16} color={colors.textMuted} />
              </Pressable>
            )}
          </View>
          <FieldListRenderer
            fields={itemFields}
            scope={instScope}
            onChange={(k, v) => updateInstance(idx, k, v)}
            path={[...path, String(idx)]}
          />
        </View>
      ))}
      {(field.repeat?.addable ?? true) && (
        <Pressable
          onPress={addInstance}
          style={[styles.addBtn, !requirementMet && requireWhen && styles.addBtnRequired]}
        >
          <Ionicons name="add" size={14} color={!requirementMet && requireWhen ? colors.danger : colors.barBlue} />
          <Text style={[styles.addBtnText, !requirementMet && requireWhen && styles.addBtnTextRequired]}>
            {field.repeat?.addButtonLabel ?? `Add ${field.label}`}</Text>
        </Pressable>
      )}
    </View>
  );
}

export const FIELD_RENDERERS: Record<TemplateFieldType, React.ComponentType<FieldRendererProps>> = {
  text: TextFieldRenderer,
  textarea: TextareaFieldRenderer,
  numeric: NumericFieldRenderer,
  date: DateFieldRenderer,
  yesno: YesNoFieldRenderer,
  'pill-select': PillSelectFieldRenderer,
  'select-tiles': SelectTilesFieldRenderer,
  'color-select': ColorSelectFieldRenderer,
  'chip-multiselect': ChipMultiSelectFieldRenderer,
  'tile-multiselect': TileMultiSelectFieldRenderer,
  photos: PhotosFieldRenderer,
  'repeating-group': RepeatingFieldRenderer,
  'damage-list': RepeatingFieldRenderer,
};

export * from './types';

const styles = StyleSheet.create({
  defectCard: {
    marginTop: -spacing.xs,
    marginBottom: spacing.md,
    marginLeft: spacing.sm,
    paddingLeft: spacing.md,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
  },
  defectHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginBottom: spacing.xs },
  defectTitle: { ...typography.bodySm, fontWeight: '800', color: colors.primary },
  block: { marginBottom: spacing.lg },
  // Applied on top of `block` (or similar) once `missing` is true -- a
  // required-but-unfilled repeating-group/damage-list container (e.g. an
  // addable list that needs at least one instance) gets the same red
  // outline treatment as any other missing field.
  missingBlock: {
    borderWidth: 1.5,
    borderColor: colors.danger,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  letterHeaderBand: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accentBlue,
    borderLeftWidth: 4,
    borderLeftColor: colors.barBlue,
    borderRadius: radius.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
    marginTop: spacing.md,
  },
  letterHeaderText: {
    ...typography.label,
    color: colors.barBlue,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  groupTitleRow: { flexDirection: 'row', alignItems: 'flex-start' },
  groupTitleText: { flexShrink: 1 },
  missingText: { color: colors.danger },
  rowIncomplete: { borderColor: colors.danger },
  statusPillIncomplete: { backgroundColor: colors.primaryTint },
  groupLabel: { ...typography.label, color: colors.textSecondary, marginBottom: spacing.sm },
  tabStrip: { marginBottom: spacing.md },
  tab: {
    flexDirection: 'row',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginRight: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabActive: { borderColor: colors.barBlue, backgroundColor: colors.accentBlue },
  tabText: { ...typography.bodySm, color: colors.textSecondary },
  tabTextActive: { color: colors.barBlue, fontWeight: '700' },
  // Stays visible even on the active tab, so switching to an incomplete
  // category doesn't make its incompleteness disappear.
  tabIncomplete: { borderColor: colors.danger },
  tabTextIncomplete: { color: colors.danger },
  instanceCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  instanceHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  instanceHeaderTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1 },
  instanceTitle: { ...typography.label, color: colors.textPrimary, fontWeight: '700' },
  checklistRow: { borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: spacing.md, marginBottom: spacing.md },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    alignSelf: 'flex-start',
  },
  addBtnText: { ...typography.bodySm, color: colors.barBlue, fontWeight: '600' },
  requireWarning: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radius.md,
    padding: spacing.sm,
    marginBottom: spacing.sm,
  },
  requireWarningText: { ...typography.caption, color: colors.danger, flex: 1, fontWeight: '600' },
  addBtnRequired: { borderColor: colors.danger },
  addBtnTextRequired: { color: colors.danger },
  categoryNavBlock: { marginTop: spacing.sm },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.background,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  categoryRowLabel: { ...typography.bodySm, color: colors.textPrimary, fontWeight: '600' },
  categoryRowActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  categoryModalRoot: { flex: 1, backgroundColor: colors.background },
  categoryModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  categoryModalBack: { flexDirection: 'row', alignItems: 'center', gap: 2, minWidth: 60 },
  categoryModalBackText: { ...typography.bodySm, color: colors.textPrimary },
  categoryModalTitle: { ...typography.label, color: colors.textPrimary, fontWeight: '700', flex: 1, textAlign: 'center' },
  categoryModalBody: { flex: 1 },
  categoryModalBodyContent: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  categoryModalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  categoryModalFooterNext: { flex: 1 },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  navRowIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.sm,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navRowEmoji: { fontSize: 18 },
  navRowText: { flex: 1, minWidth: 0 },
  navRowTitle: { ...typography.bodySm, color: colors.textPrimary, fontWeight: '700' },
  navRowHint: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  progressCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  progressHeadRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  progressTitle: { ...typography.label, color: colors.textSecondary, fontWeight: '600' },
  progressPct: { ...typography.label, color: colors.textPrimary, fontWeight: '700' },
  progressSub: { ...typography.caption, color: colors.textMuted },
  numberedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  numberBubble: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberBubbleDone: { backgroundColor: colors.accentBlue, borderColor: colors.barBlue },
  numberBubbleText: { ...typography.caption, color: colors.textSecondary, fontWeight: '700' },
  numberBubbleTextDone: { color: colors.barBlue },
  numberedRowLabel: { ...typography.bodySm, color: colors.textPrimary, fontWeight: '600', flex: 1, minWidth: 0 },
  statusPill: {
    paddingVertical: 3,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.background,
  },
  statusPillDone: { backgroundColor: colors.accentBlue },
  statusPillText: { ...typography.caption, color: colors.textMuted, fontWeight: '600' },
  statusPillTextDone: { color: colors.barBlue, fontWeight: '700' },
});
