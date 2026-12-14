import React, { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { EmojiGlyph } from '../EmojiGlyph';
import { colors, radius, spacing, typography } from '../../../theme';
import { Button, ProgressBar } from '../../ui';
import type { TemplateField, TemplateFieldType, TemplateLayout } from '../../../services/templateApi';
import { AnswerChange, AnswerTree, AnswerValue, FieldRendererProps, applyChange, isGateSatisfied, isNothingValid, isRepeatRequirementMet, withoutHiddenAnswers } from './types';
import { useInspectionDraft } from '../../../context/InspectionDraftContext';
import { photoFilesIn, screenStep } from '../../../utils/answerPath';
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
  showMissing,
}: {
  fields: TemplateField[];
  scope: AnswerTree;
  onChange: (key: string, value: AnswerChange) => void;
  path: string[];
  showMissing?: boolean;
}) {
  // Hidden questions' saved answers set aside, so a chain of gates hides all the way down (see withoutHiddenAnswers).
  const shown = withoutHiddenAnswers(fields, scope);
  const visible = [...fields].filter((f) => isGateSatisfied(f, shown)).sort((a, b) => a.order - b.order);
  // A section-letter band only earns its place when it's actually dividing
  // this list into more than one named group -- a template where every
  // field shares the same letter (e.g. Job Information's whole form under
  // "A") would otherwise show a single, meaningless "SECTION A" banner.
  const distinctLetters = new Set(visible.map((f) => f.sectionLetter).filter(Boolean));
  const lettersAreMeaningful = distinctLetters.size > 1;
  let lastLetter: string | undefined;

  return (
    <>
      {visible.map((field) => {
        const Renderer = FIELD_RENDERERS[field.type];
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
              </View>
            )}
            <Renderer
              field={withGroupRequirement(field, visible, shown)}
              value={scope[field.key]}
              onChange={(v) => onChange(field.key, v)}
              path={[...path, field.key]}
              scope={shown}
              missing={!!showMissing && isFieldMissing(field, visible, shown)}
              showMissing={showMissing}
            />
            {isDefectOpen(field, scope) && (
              <View style={styles.defectCard}>
                <View style={styles.defectHeader}>
                  <Ionicons name="warning" size={16} color={colors.primary} />
                  <Text style={styles.defectTitle}>Defect details</Text>
                </View>
                <FieldListRenderer
                  fields={DEFECT_DETAIL_FIELDS}
                  scope={defectScope(field, scope)}
                  onChange={(k, v) => onChange(defectKey(field.key), (latest) => withAnswer(asAnswerTree(latest), k, v))}
                  path={[...path, defectKey(field.key)]}
                  showMissing={showMissing}
                />
              </View>
            )}
          </React.Fragment>
        );
      })}
    </>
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

/**
 * Whether `field` is a currently-unmet required field within `siblings` (the
 * full sibling list at this level, needed to resolve either/or
 * `requiredGroup`s the same way `meetsAllRequiredFields` does) against
 * `scope`. A gated-off field is never "missing" -- it isn't asking anything
 * right now.
 */
function isFieldMissing(field: TemplateField, siblings: TemplateField[], scope: AnswerTree): boolean {
  if (!field.required || isNothingValid(field)) return false;
  if (!isGateSatisfied(field, scope)) return false;
  if (field.requiredGroup) {
    const group = siblings.filter((f) => f.requiredGroup === field.requiredGroup);
    return !group.some((f) => isAnswered(scope[f.key]));
  }
  return !isAnswered(scope[field.key]);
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
  showMissing,
}: {
  fields: TemplateField[];
  layout: TemplateLayout;
  scope: AnswerTree;
  onChange: (key: string, value: AnswerChange) => void;
  path: string[];
  showMissing?: boolean;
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

  return (
    <>
      {order.map((letter) => {
        const groupFields = byLetter.get(letter)!;
        const filled = groupFields.some((f) => isAnswered(scope[f.key]));
        const meta = chrome.get(letter);
        return (
          <Pressable key={letter} style={styles.navRow} onPress={() => setOpenLetter(letter)}>
            <View style={styles.navRowIcon}>
              <EmojiGlyph text={meta?.icon ?? '📋'} size={20} color={colors.textSecondary} style={styles.navRowEmoji} />
            </View>
            <View style={styles.navRowText}>
              <Text style={styles.navRowTitle}>{letter}</Text>
              {!!meta?.hint && <Text style={styles.navRowHint} numberOfLines={1}>{meta.hint}</Text>}
            </View>
            <Ionicons
              name={filled ? 'checkmark-circle' : 'ellipse-outline'}
              size={18}
              color={filled ? colors.barBlue : colors.textMuted}
            />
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
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.categoryModalBody} contentContainerStyle={styles.categoryModalBodyContent}>
            {openFields && (
              <FieldListRenderer
                fields={openFields.map((f) => ({ ...f, sectionLetter: undefined }))}
                scope={scope}
                onChange={onChange}
                path={[...path, screenStep(openLetter ?? '')]}
                showMissing={showMissing}
              />
            )}
          </ScrollView>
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

/** Fixed rows, each an implicit yes/no + conditional note (e.g. NotesPostProject's movement checklist). No hooks needed. */
function ChecklistRenderer({ field, value, onChange, path, showMissing, missing }: FieldRendererProps) {
  const itemFields = field.itemFields ?? [];
  const record = asAnswerTree(value) as unknown as Record<string, AnswerTree>;
  return (
    <View style={[styles.block, missing && styles.missingBlock]}>
      <Text style={styles.groupLabel}>{field.label}</Text>
      {(field.repeat?.fixedInstances ?? []).map((inst) => {
        const instScope = record[inst.key] ?? {};
        return (
          <View key={inst.key} style={styles.checklistRow}>
            <FieldListRenderer
              fields={itemFields.map((f) => (f.key === 'value' ? { ...f, label: inst.label } : f))}
              scope={instScope}
              onChange={(k, v) => onChange((latest) => withAnswer(asAnswerTree(latest), inst.key, (cur) => withAnswer(asAnswerTree(cur), k, v)))}
              path={[...path, inst.key]}
              showMissing={showMissing}
            />
          </View>
        );
      })}
    </View>
  );
}

/** Fixed named tabs (Elevations' 4 sides, RoofChimneys' 2) or a fixed set with addable extra instances (InternalAreas' room types). */
function FixedTabsRenderer({ field, value, onChange, path, showMissing, missing }: FieldRendererProps) {
  const repeat = field.repeat ?? { presentation: 'fixed-tabs' as const };
  const itemFields = field.itemFields ?? [];
  const record = asAnswerTree(value) as unknown as Record<string, AnswerTree>;
  const fixedInstances = repeat.fixedInstances ?? [];
  // Derived from the answer tree rather than local state, so added instances
  // survive leaving and re-entering the section along with their answers.
  const fixedKeys = new Set(fixedInstances.map((f) => f.key));
  const base = fixedInstances[0]?.label ?? field.label;
  const extraInstances = Object.keys(record)
    .filter((k) => !fixedKeys.has(k))
    .map((key, i) => ({ key, label: `${base} ${fixedInstances.length + i + 1}` }));
  const allInstances = [...fixedInstances, ...extraInstances];
  const [activeKey, setActiveKey] = useState<string>(allInstances[0]?.key ?? '');
  const active = allInstances.find((i) => i.key === activeKey) ?? allInstances[0];

  function addInstance() {
    const key = `extra_${Date.now()}`;
    onChange((latest) => ({ ...asAnswerTree(latest), [key]: {} }));
    setActiveKey(key);
  }

  return (
    <View style={[styles.block, missing && styles.missingBlock]}>
      <Text style={styles.groupLabel}>{field.label}</Text>
      <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={styles.tabStrip}>
        {allInstances.map((inst) => {
          const isActive = inst.key === active?.key;
          return (
            <Pressable
              key={inst.key}
              onPress={() => setActiveKey(inst.key)}
              style={[styles.tab, isActive && styles.tabActive]}
            >
              <Text style={[styles.tabText, isActive && styles.tabTextActive]}>{inst.label}</Text>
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
            showMissing={showMissing}
          />
        </View>
      )}
    </View>
  );
}

interface CategoryGroup {
  letter: string;
  label: string;
  equalsValue: string;
  fields: TemplateField[];
}

/** Buckets itemFields by `sectionLetter` (in first-seen order) and resolves each group's checklist option value from whichever of its fields gates directly on the selector. */
function computeCategoryGroups(itemFields: TemplateField[], selectorField: TemplateField | undefined): CategoryGroup[] {
  if (!selectorField) return [];
  const order: string[] = [];
  const byLetter = new Map<string, TemplateField[]>();
  for (const f of itemFields) {
    if (!f.sectionLetter) continue;
    if (!byLetter.has(f.sectionLetter)) {
      byLetter.set(f.sectionLetter, []);
      order.push(f.sectionLetter);
    }
    byLetter.get(f.sectionLetter)!.push(f);
  }
  return order.map((letter) => {
    const fields = byLetter.get(letter)!;
    const equalsValue = fields.find((f) => f.gate?.fieldKey === selectorField.key)?.gate?.equals ?? '';
    const label = selectorField.options?.find((o) => o.value === equalsValue)?.label ?? letter;
    return { letter, label, equalsValue, fields };
  });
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

/**
 * A Part's fields split into always-visible "lead" fields plus a tab strip,
 * one tab per category the inspector checked off in the selector
 * (chip-multiselect) field -- switching categories swaps which group's
 * fields render inline below the strip, no per-category modal round-trip
 * (was: tap a row, open a full-screen form, back out, tap the next row).
 * A tab's label turns red once the inspector has tried to leave the section
 * (`showMissing`) and that category still has an unanswered required field --
 * same "missing" signal every other field in the app already uses, just
 * surfaced on the tab itself so an incomplete category is visible without
 * having to open it first.
 */
function CategoryNavForm({
  itemFields,
  selectorFieldKey,
  scope,
  onChange,
  path,
  showMissing,
}: {
  itemFields: TemplateField[];
  selectorFieldKey: string;
  scope: AnswerTree;
  onChange: (key: string, value: AnswerChange) => void;
  path: string[];
  showMissing?: boolean;
}) {
  const leadFields = itemFields.filter((f) => !f.sectionLetter);
  const selectorField = itemFields.find((f) => f.key === selectorFieldKey);
  const groups = computeCategoryGroups(itemFields, selectorField);
  const selectedRaw = scope[selectorFieldKey];
  const selected = Array.isArray(selectedRaw) ? (selectedRaw as string[]) : [];
  const selectedGroups = groups.filter((g) => selected.includes(g.equalsValue));
  const [activeLetter, setActiveLetter] = useState<string | null>(null);
  const active = selectedGroups.find((g) => g.letter === activeLetter) ?? selectedGroups[0];

  return (
    <>
      <FieldListRenderer fields={leadFields} scope={scope} onChange={onChange} path={path} showMissing={showMissing} />
      {selectedGroups.length > 0 && (
        <View style={styles.categoryNavBlock}>
          <Text style={styles.groupLabel}>Fill in each selected item</Text>
          <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={styles.tabStrip}>
            {selectedGroups.map((g) => {
              const isActive = g.letter === active?.letter;
              const incomplete = !!showMissing && g.fields.some((f) => isFieldMissing(f, g.fields, scope));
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
                showMissing={showMissing}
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
function FixedListRenderer({ field, value, onChange, path, showMissing, missing }: FieldRendererProps) {
  const repeat = field.repeat ?? { presentation: 'fixed-tabs' as const };
  const itemFields = field.itemFields ?? [];
  const record = asAnswerTree(value) as unknown as Record<string, AnswerTree>;
  const fixedInstances = repeat.fixedInstances ?? [];
  const { removePhotos } = useInspectionDraft();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const titleKey = repeat.titleFieldKey;
  const noun = repeat.itemNoun ?? 'item';
  const nounTitle = noun.charAt(0).toUpperCase() + noun.slice(1);

  /** The inspector's own name for an instance, when they've typed one. */
  const customName = (key: string): string | undefined => {
    const v = titleKey ? (record[key] ?? {})[titleKey] : undefined;
    return typeof v === 'string' && v.trim() ? v.trim() : undefined;
  };

  // Added instances are derived from the answer tree, not local state, so they
  // survive leaving and re-entering the section the same way their answers do.
  const fixedKeys = new Set(fixedInstances.map((f) => f.key));
  const extraInstances = Object.keys(record)
    .filter((k) => !fixedKeys.has(k))
    .map((key, i) => ({ key, label: `${nounTitle} ${fixedInstances.length + i + 1}` }));

  const allInstances = [...fixedInstances, ...extraInstances].map((inst) => ({
    ...inst,
    label: customName(inst.key) ?? inst.label,
  }));
  const open = allInstances.find((i) => i.key === openKey);

  // Naming an instance isn't inspecting it -- a renamed but otherwise empty
  // room still reads as Pending.
  const isRecorded = (key: string) =>
    Object.entries(record[key] ?? {}).some(([k, v]) => k !== titleKey && isAnswered(v));
  const doneCount = allInstances.filter((i) => isRecorded(i.key)).length;
  const total = allInstances.length || 1;
  const pct = Math.round((doneCount / total) * 100);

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
          <Text style={styles.progressTitle}>{nounTitle} Progress</Text>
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
        return (
          <Pressable key={inst.key} style={styles.numberedRow} onPress={() => setOpenKey(inst.key)}>
            <View style={[styles.numberBubble, recorded && styles.numberBubbleDone]}>
              <Text style={[styles.numberBubbleText, recorded && styles.numberBubbleTextDone]}>{idx + 1}</Text>
            </View>
            <Text style={styles.numberedRowLabel} numberOfLines={1}>
              {idx + 1}. {inst.label}
            </Text>
            <View style={[styles.statusPill, recorded && styles.statusPillDone]}>
              <Text style={[styles.statusPillText, recorded && styles.statusPillTextDone]}>
                {recorded ? 'Recorded' : 'Pending'}
              </Text>
            </View>
            {!fixedKeys.has(inst.key) && (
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

      <Modal visible={!!open} animationType="slide" onRequestClose={() => setOpenKey(null)}>
        <SafeAreaProvider><SafeAreaView style={styles.categoryModalRoot} edges={['top', 'bottom']}>
          <View style={styles.categoryModalHeader}>
            <Pressable onPress={() => setOpenKey(null)} hitSlop={8} style={styles.categoryModalBack}>
              <Ionicons name="chevron-back" size={20} color={colors.textPrimary} />
              <Text style={styles.categoryModalBackText}>Back</Text>
            </Pressable>
            <Text style={styles.categoryModalTitle} numberOfLines={1}>{open?.label}</Text>
            <View style={styles.categoryModalBack} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.categoryModalBody} contentContainerStyle={styles.categoryModalBodyContent}>
            {open && (
              <FieldListRenderer
                fields={itemFields}
                // The title field (roomName) shows the instance's standard
                // name by default rather than sitting empty -- inspectors
                // couldn't see what name they'd end up with. Display-only:
                // nothing is written to the answer tree unless they actually
                // edit it, so "blank = standard name" still holds if untouched.
                scope={
                  titleKey && !customName(open.key)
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
                      if (titleKey && k !== titleKey && !(typeof title === 'string' && title.trim())) inst[titleKey] = open.label;
                      return inst;
                    }),
                  )
                }
                path={[...path, open.key]}
                showMissing={showMissing}
              />
            )}
          </ScrollView>
          <View style={styles.categoryModalFooter}>
            <Button label="Back" variant="outline" leftIcon="chevron-back" fitContent onPress={() => setOpenKey(null)} />
            <Button
              label="Next"
              variant="primaryGradient"
              rightIcon="checkmark"
              style={styles.categoryModalFooterNext}
              onPress={() => setOpenKey(null)}
            />
          </View>
        </SafeAreaView></SafeAreaProvider>
      </Modal>
    </View>
  );
}

const asList = (v: AnswerValue): AnswerTree[] => (Array.isArray(v) ? (v as AnswerTree[]) : []);

/** Scrollable, freely addable list of instances (most sections) or a damage-list. State mostly lives in the answer tree; only which modal (if any) is open is local. */
function StripListRenderer({ field, value, onChange, path, scope, showMissing, missing }: FieldRendererProps) {
  const itemFields = field.itemFields ?? [];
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

  // "Part A", "Part B", ... when this group has a titleFieldKey -- the noun
  // comes from repeat.itemNoun when a template sets it, else the addButtonLabel
  // minus its "Add " prefix (e.g. "Add Part" -> "Part"), which every template
  // using titleFieldKey here already has to set anyway. Mirrors FixedListRenderer's
  // own default-name pattern (see its customName()) for the fixed-instance case;
  // this is StripListRenderer's equivalent for a freely addable list.
  function defaultInstanceLabel(idx: number): string {
    const noun = field.repeat?.itemNoun ?? field.repeat?.addButtonLabel?.replace(/^Add\s+/i, '') ?? field.label;
    return `${noun} ${String.fromCharCode(65 + idx)}`;
  }

  function titleFor(instScope: AnswerTree, idx: number): string {
    const titleKey = field.repeat?.titleFieldKey;
    const customTitle = titleKey ? (instScope[titleKey] as string | undefined) : undefined;
    if (customTitle?.trim()) return customTitle;
    if (field.type === 'damage-list') return `Item ${idx + 1}`;
    return titleKey ? defaultInstanceLabel(idx) : `${field.label} ${idx + 1}`;
  }

  function updateInstance(idx: number, k: string, v: AnswerChange) {
    onChange((latest) => {
      const next = [...asList(latest)];
      if (idx >= next.length) return latest; // it was removed in the meantime
      const inst = withAnswer(next[idx] ?? {}, k, v);
      // The default name shown in the title box ("Part A") is saved with the instance's first answer, as FixedListRenderer does.
      const titleKey = field.repeat?.titleFieldKey;
      // Only where that default is shown (the instance opens in its own window), so other lists keep their old blank-title behaviour.
      if (openInModal && titleKey && k !== titleKey && field.type !== 'damage-list' && !(inst[titleKey] as string | undefined)?.trim()) inst[titleKey] = defaultInstanceLabel(idx);
      next[idx] = inst;
      return next;
    });
  }
  function addInstance() {
    onChange((latest) => [...asList(latest), {}]);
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
          { text: 'Keep as Draft', onPress: () => setOpenIdx(null) },
        ],
      );
      return;
    }
    setOpenIdx(null);
  }

  if (openInModal) {
    const openInst = openIdx !== null ? list[openIdx] : undefined;
    return (
      <View style={[styles.block, missing && styles.missingBlock]}>
        <Text style={styles.groupLabel}>{field.label}</Text>
        {!requirementMet && requireWhen && (
          <View style={styles.requireWarning}>
            <Ionicons name="alert-circle" size={16} color={colors.danger} />
            <Text style={styles.requireWarningText}>
              Add at least one defect — required because {requireWhen.fieldKey} is {humanizeList(requireWhen.equals)}.
            </Text>
          </View>
        )}
        {list.map((instScope, idx) => (
          <Pressable key={idx} style={styles.categoryRow} onPress={() => setOpenIdx(idx)}>
            <View style={styles.instanceHeaderTitleRow}>
              <Ionicons name="document-text-outline" size={18} color={colors.barBlue} />
              <Text style={styles.categoryRowLabel}>{titleFor(instScope, idx)}</Text>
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
                {openIdx !== null ? titleFor(list[openIdx] ?? {}, openIdx) : ''}
              </Text>
              <View style={styles.categoryModalBack} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" style={styles.categoryModalBody} contentContainerStyle={styles.categoryModalBodyContent}>
              {openInst && openIdx !== null && (() => {
                // Display-only default so a new instance's name field isn't
                // just sitting blank -- nothing is written to the answer
                // tree unless the inspector actually edits it, so "blank =
                // standard name" still holds if untouched (same contract as
                // FixedListRenderer's own version of this below).
                const titleKey = field.repeat?.titleFieldKey;
                const prefilledScope = titleKey && !(openInst[titleKey] as string | undefined)?.trim()
                  ? { ...openInst, [titleKey]: defaultInstanceLabel(openIdx) }
                  : openInst;
                return categoryNav ? (
                  <CategoryNavForm
                    itemFields={itemFields}
                    selectorFieldKey={categoryNav.selectorFieldKey}
                    scope={prefilledScope}
                    onChange={(k, v) => updateInstance(openIdx, k, v)}
                    path={[...path, String(openIdx)]}
                    showMissing={showMissing}
                  />
                ) : (
                  <FieldListRenderer
                    fields={itemFields}
                    scope={prefilledScope}
                    onChange={(k, v) => updateInstance(openIdx, k, v)}
                    path={[...path, String(openIdx)]}
                    showMissing={showMissing}
                  />
                );
              })()}
            </ScrollView>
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
      <Text style={styles.groupLabel}>{field.label}</Text>
      {!requirementMet && requireWhen && (
        <View style={styles.requireWarning}>
          <Ionicons name="alert-circle" size={16} color={colors.danger} />
          <Text style={styles.requireWarningText}>
            Add at least one defect — required because {requireWhen.fieldKey} is {humanizeList(requireWhen.equals)}.
          </Text>
        </View>
      )}
      {list.map((instScope, idx) => (
        <View key={idx} style={styles.instanceCard}>
          <View style={styles.instanceHeader}>
            <Text style={styles.instanceTitle}>{titleFor(instScope, idx)}</Text>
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
            showMissing={showMissing}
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
  groupLabel: { ...typography.label, color: colors.textSecondary, marginBottom: spacing.sm },
  tabStrip: { marginBottom: spacing.md },
  tab: {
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
