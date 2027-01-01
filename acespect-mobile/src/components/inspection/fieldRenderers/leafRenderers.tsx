import React, { useState } from 'react';
import { Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppTextInput, DateField, SegmentedToggle } from '../../ui';
import { ChoiceTileGrid, ChoiceTileMultiGrid, TileOption } from '../ChoiceTile';
import { ChipMultiSelect, ColorSelect, FieldLabel, PillSelect, PlainTextInput } from '../fieldKit';
import { colors, radius, spacing } from '../../../theme';
import { usePhotoCapture } from '../../../hooks/usePhotoCapture';
import { PhotoAnnotator } from '../PhotoAnnotator';
import { ContinuousCamera } from '../ContinuousCamera';
import { InspectionPhotoPicker } from '../InspectionPhotoPicker';
import { useInspectionDraft } from '../../../context/InspectionDraftContext';
import { getPhotoNumber } from '../../../services/photoNumbers';
import { answerStepsOf } from '../../../utils/answerPath';
import type { AnswerValue, FieldRendererProps } from './types';
import { WriteWithAiButton } from '../aiComment/WriteWithAiButton';

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');
const asStringArray = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);

/** Every leaf renderer's outer wrapper -- adds the red outline when `missing` (a required, currently-unfilled field, once the inspector has tried to leave) is true. */
function blockStyle(missing?: boolean) {
  return [styles.block, missing && styles.missingBlock];
}

export function TextFieldRenderer({ field, value, onChange, missing }: FieldRendererProps) {
  const { prefix } = field;
  // A prefixed field (e.g. "VIC-" ahead of a job number) is never editable
  // itself -- it's rendered as static text outside the TextInput, which only
  // ever holds the suffix. `onChange` always writes prefix + suffix back, so
  // the stored value is permanently prefixed with no downstream change needed.
  const raw = asString(value);
  const suffix = prefix && raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  return (
    <View style={blockStyle(missing)}>
      <AppTextInput
        label={field.label}
        required={field.required}
        readOnly={field.readOnly}
        placeholder={field.placeholder}
        prefix={prefix}
        value={prefix ? suffix : raw}
        onChangeText={(text) => onChange(prefix ? `${prefix}${text}` : text)}
      />
    </View>
  );
}

export function DateFieldRenderer({ field, value, onChange, missing }: FieldRendererProps) {
  return (
    <View style={blockStyle(missing)}>
      <DateField
        label={field.label}
        required={field.required}
        readOnly={field.readOnly}
        placeholder={field.placeholder}
        value={asString(value)}
        onChange={onChange}
      />
    </View>
  );
}

export function NumericFieldRenderer({ field, value, onChange, missing }: FieldRendererProps) {
  return (
    <View style={blockStyle(missing)}>
      <AppTextInput
        label={field.unit ? `${field.label} (${field.unit})` : field.label}
        required={field.required}
        readOnly={field.readOnly}
        placeholder={field.placeholder}
        keyboardType="numeric"
        value={asString(value)}
        onChangeText={onChange}
      />
    </View>
  );
}

export function TextareaFieldRenderer({ field, value, onChange, missing }: FieldRendererProps) {
  const text = asString(value);
  return (
    <View style={blockStyle(missing)}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <PlainTextInput
        placeholder={field.placeholder}
        value={text}
        onChangeText={onChange}
        multiline
        maxLength={field.maxLength}
      />
      <WriteWithAiButton value={text} onAccept={(t) => onChange(field.maxLength ? t.slice(0, field.maxLength) : t)} fieldKey={field.key} fieldLabel={field.label ?? ''} />
    </View>
  );
}

export function YesNoFieldRenderer({ field, value, onChange, missing, locked, lockedReason }: FieldRendererProps) {
  const options = (field.options?.length ? field.options : [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]).map(
    (o) => ({ value: o.value, label: o.label }),
  );
  return (
    <View style={blockStyle(missing)}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <SegmentedToggle options={options} value={(value as string) ?? null} onChange={onChange} disabled={locked} />
      {locked && <Text style={styles.lockedNote}>Set to Yes because {lockedReason || 'the condition is Average or Poor'}.</Text>}
    </View>
  );
}

export function PillSelectFieldRenderer({ field, value, onChange, missing }: FieldRendererProps) {
  return (
    <View style={blockStyle(missing)}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <PillSelect options={field.options ?? []} value={asString(value)} onChange={onChange} allowOther={field.allowOther} ai={otherAi(field)} />
    </View>
  );
}

export function SelectTilesFieldRenderer({ field, value, onChange, missing }: FieldRendererProps) {
  const options: TileOption[] = (field.options ?? []).map((o) => ({
    value: o.value,
    label: o.label,
    icon: (o.icon ?? 'help-circle-outline') as TileOption['icon'],
  }));
  return (
    <View style={blockStyle(missing)}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <ChoiceTileGrid options={options} value={(value as string) ?? null} onChange={onChange} columns={3} />
    </View>
  );
}

export function ColorSelectFieldRenderer({ field, value, onChange, missing }: FieldRendererProps) {
  return (
    <View style={blockStyle(missing)}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <ColorSelect options={field.options ?? []} value={asString(value)} onChange={onChange} />
    </View>
  );
}

/**
 * Shared multi-select toggle semantics for chip- and tile-multiselect: an
 * `exclusive` option (e.g. "No chimney present" sitting alongside a list of
 * actual defects) can't logically coexist with any other selection --
 * selecting it clears every other pick, and picking anything else drops
 * whichever exclusive option was selected. The `__other__:<text>` entry
 * carries the gated "Other, specify" companion field's value alongside the
 * plain `other` selection itself.
 */
/** What "Write with AI" under a question's own "Other — please specify" box is writing about. */
const otherAi = (field: FieldRendererProps['field']) => ({ fieldKey: field.key, fieldLabel: `${field.label} — Other, please specify` });

function useMultiSelectToggle(field: FieldRendererProps['field'], value: AnswerValue, onChange: (v: AnswerValue) => void) {
  const selected = asStringArray(value);
  const otherKey = '__other__';
  const otherValue = typeof selected.find((s) => s.startsWith(`${otherKey}:`)) === 'string'
    ? (selected.find((s) => s.startsWith(`${otherKey}:`)) as string).slice(otherKey.length + 1)
    : '';
  const baseSelected = selected.filter((s) => s !== 'other' && !s.startsWith(`${otherKey}:`)).concat(
    selected.includes('other') ? ['other'] : [],
  );

  const isExclusive = (v: string) => !!field.options?.find((o) => o.value === v)?.exclusive;

  function toggle(v: string) {
    const has = baseSelected.includes(v);
    let next: string[];
    if (has) {
      next = baseSelected.filter((s) => s !== v);
    } else if (isExclusive(v)) {
      next = [v];
    } else {
      next = [...baseSelected.filter((s) => !isExclusive(s)), v];
    }
    onChange(next.filter((s) => s !== 'other').concat(next.includes('other') ? ['other'] : []).concat(
      next.includes('other') && otherValue ? [`${otherKey}:${otherValue}`] : [],
    ));
  }

  function setOther(text: string) {
    const next = baseSelected.filter((s) => !s.startsWith(`${otherKey}:`));
    onChange([...next, ...(text ? [`${otherKey}:${text}`] : [])]);
  }

  return { baseSelected, otherValue, toggle, setOther };
}

export function ChipMultiSelectFieldRenderer({ field, value, onChange, missing }: FieldRendererProps) {
  const { baseSelected, otherValue, toggle, setOther } = useMultiSelectToggle(field, value, onChange);

  return (
    <View style={blockStyle(missing)}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <ChipMultiSelect
        options={(field.options ?? []).map((o) => ({ ...o, icon: o.icon as keyof typeof Ionicons.glyphMap | undefined }))}
        selected={baseSelected}
        onToggle={toggle}
        allowOther={field.allowOther}
        otherValue={otherValue}
        onOtherChange={setOther}
        ai={otherAi(field)}
      />
    </View>
  );
}

/** Same tile-card look as the old single-select weather tiles, but more than one can be active at once. */
export function TileMultiSelectFieldRenderer({ field, value, onChange, missing }: FieldRendererProps) {
  const { baseSelected, otherValue, toggle, setOther } = useMultiSelectToggle(field, value, onChange);
  const options: TileOption[] = (field.options ?? []).map((o) => ({
    value: o.value,
    label: o.label,
    icon: (o.icon ?? 'help-circle-outline') as TileOption['icon'],
  }));

  return (
    <View style={blockStyle(missing)}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <ChoiceTileMultiGrid options={options} selected={baseSelected} onToggle={toggle} columns={3} />
      {field.allowOther && baseSelected.includes('other') && (
        <PlainTextInput
          placeholder="Please specify"
          value={otherValue}
          onChangeText={setOther}
          style={{ marginTop: spacing.sm }}
        />
      )}
      {field.allowOther && baseSelected.includes('other') && <WriteWithAiButton value={otherValue} onAccept={setOther} fieldKey={field.key} fieldLabel={otherAi(field).fieldLabel} />}
    </View>
  );
}

/**
 * Captured URIs live in the answer tree itself (not local component state),
 * so `flattenSectionToDraft` can read them back and attribute them
 * correctly -- to the containing damage record's `photos`, or the section's
 * overall `photos`, exactly as the old hand-written screens did.
 */
/** `onOpen`: shows a photo full screen. A tap on the photo then does that, and its "Edit" mark opens the editor. */
export function PhotosFieldRenderer({ field, value, onChange, path, missing, onOpen }: FieldRendererProps & { onOpen?: (uri: string) => void }) {
  const [busy, setBusy] = useState(false);
  const { pickFromLibrary, addFiles, askCamera } = usePhotoCapture();
  const { removePhotos, replacePhoto } = useInspectionDraft();
  const [cameraOpen, setCameraOpen] = useState(false);
  const [reuseOpen, setReuseOpen] = useState(false);
  const uris = asStringArray(value);
  const steps = answerStepsOf(path);
  const sectionKey = steps.join(':');
  // The photo currently open in the annotator, if any -- null closes it.
  const [annotating, setAnnotating] = useState<string | null>(null);

  // Photos are added to the answers as they are when the photo arrives, not as they were when the camera was opened: `uris` is that old
  // copy, and writing it back undid whatever had been filled in (or photographed) in the meantime.
  async function add(get: typeof pickFromLibrary): Promise<string[]> {
    if (busy) return [];
    setBusy(true);
    try {
      const shots = await get({ sectionKey, steps, sortOrder: uris.length, caption: field.label });
      const added = (shots ?? []).map((s) => s.uri);
      if (added.length) onChange((latest) => [...asStringArray(latest), ...added]);
      return added;
    } finally {
      setBusy(false);
    }
  }

  // Dec 2026: the in-app camera stays open (no OK / Cancel after each shot): each photo goes straight into the form as it is taken, so the
  // photo backup starts sending it. The editor never opens by itself; the inspector taps "Edit" on the photo when it needs marking up.
  async function onTakePhoto() {
    if (busy || !(await askCamera())) return;
    setCameraOpen(true);
  }

  // Shots arrive one at a time, in order: each is numbered after the photos already in the question.
  async function onShot(tempUri: string): Promise<string | null> {
    const [photo] = await addFiles([tempUri], 'camera', { sectionKey, steps, sortOrder: asStringArray(value).length, caption: field.label });
    if (!photo) return null;
    onChange((latest) => [...asStringArray(latest), photo.uri]);
    return photo.uri;
  }

  // Photos already taken elsewhere in this inspection, filed here as copies of their own (own number; removing one leaves the other).
  async function onReuse(picked: string[]) {
    setReuseOpen(false);
    if (!picked.length) return;
    setBusy(true);
    try {
      const photos = await addFiles(picked, 'inspection', { sectionKey, steps, sortOrder: uris.length, caption: field.label });
      if (photos.length) onChange((latest) => [...asStringArray(latest), ...photos.map((p) => p.uri)]);
    } finally {
      setBusy(false);
    }
  }

  // A library pick can return several photos at once -- auto-opening the
  // annotator for every one of them would be more annoying than helpful, so
  // this path stays tap-to-annotate from the grid, same as any other photo.
  async function onPickFromLibrary() {
    await add(pickFromLibrary);
  }

  // Saving replaces the tapped photo in place with the flattened, marked-up
  // version -- same position in the array, so it stays wherever it already
  // was relative to the others. It keeps the photo's number.
  function onAnnotated(newUri: string) {
    const oldUri = annotating;
    setAnnotating(null);
    if (!oldUri) return;
    onChange((latest) => asStringArray(latest).map((u) => (u === oldUri ? newUri : u)));
    replacePhoto(oldUri, newUri);
  }

  function onRemove(uri: string) {
    const n = getPhotoNumber(uri);
    Alert.alert(n === undefined ? 'Remove this photo?' : `Remove photo ${n}?`, 'It will be taken out of this inspection and deleted from the app. This cannot be undone.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          onChange((latest) => asStringArray(latest).filter((u) => u !== uri));
          removePhotos([uri]);
        },
      },
    ]);
  }

  return (
    <View style={blockStyle(missing)}>
      <FieldLabel required={field.required}>{field.label}</FieldLabel>
      <View style={styles.photoGrid}>
        {uris.map((uri) => (
          <View key={uri}>
            <Pressable onPress={() => (onOpen ?? setAnnotating)(uri)} accessibilityLabel={onOpen ? 'Open photo' : 'Edit photo'}>
              <Image source={{ uri }} style={styles.photoThumb} />
              {!onOpen && (
                <View style={styles.photoThumbBadge}>
                  <Ionicons name="create-outline" size={11} color={colors.white} />
                  <Text style={styles.photoThumbBadgeText}>Edit</Text>
                </View>
              )}
              {getPhotoNumber(uri) !== undefined && (
                <View style={{ position: 'absolute', left: 4, bottom: 4, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1 }}>
                  <Text style={{ color: '#fff', fontSize: 10, fontWeight: '700' }}>{getPhotoNumber(uri)}</Text>
                </View>
              )}
            </Pressable>
            {onOpen && (
              <Pressable style={styles.photoThumbBadge} onPress={() => setAnnotating(uri)} accessibilityLabel="Edit photo" accessibilityRole="button" hitSlop={6}>
                <Ionicons name="create-outline" size={11} color={colors.white} />
                <Text style={styles.photoThumbBadgeText}>Edit</Text>
              </Pressable>
            )}
            <Pressable style={styles.photoRemove} onPress={() => onRemove(uri)} hitSlop={6} accessibilityRole="button" accessibilityLabel="Remove photo">
              <Ionicons name="close" size={14} color={colors.white} />
            </Pressable>
          </View>
        ))}
        <Pressable style={styles.photoAddBtn} onPress={onTakePhoto} disabled={busy}>
          <Ionicons name="camera" size={18} color={colors.barBlue} />
        </Pressable>
        <Pressable style={styles.photoAddBtn} onPress={onPickFromLibrary} disabled={busy}>
          <Ionicons name="images" size={18} color={colors.barBlue} />
        </Pressable>
        <Pressable style={styles.photoAddBtn} onPress={() => setReuseOpen(true)} disabled={busy} accessibilityRole="button" accessibilityLabel="Photos from this inspection">
          <Ionicons name="albums-outline" size={18} color={colors.barBlue} />
        </Pressable>
      </View>
      <ContinuousCamera visible={cameraOpen} title={field.label} onShot={onShot} onClose={() => setCameraOpen(false)} />
      <InspectionPhotoPicker visible={reuseOpen} exclude={uris} onPick={onReuse} onClose={() => setReuseOpen(false)} />
      <PhotoAnnotator
        visible={annotating !== null}
        uri={annotating}
        onCancel={() => setAnnotating(null)}
        onSave={onAnnotated}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  lockedNote: { marginTop: spacing.xs, fontSize: 12, color: colors.textSecondary },
  block: { marginBottom: spacing.lg },
  // See `blockStyle()` above.
  missingBlock: {
    borderWidth: 1.5,
    borderColor: colors.danger,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  photoThumb: { width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.surfaceAlt },
  photoThumbBadge: {
    position: 'absolute',
    right: 2,
    top: 2,
    flexDirection: 'row',
    gap: 2,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoThumbBadgeText: { color: colors.white, fontSize: 10, fontWeight: '700' },
  photoRemove: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoAddBtn: {
    width: 64,
    height: 64,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
