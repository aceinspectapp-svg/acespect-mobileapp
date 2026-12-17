import React, { useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '../../theme';
import { mediaUri } from '../../config/api';
import { FieldListRenderer } from './fieldRenderers';
import type { AnswerChange, AnswerTree } from './fieldRenderers/types';
import type { RefField } from '../../previousStage/logic';
import type { PrevPhoto } from '../../previousStage/types';
import type { TemplateField } from '../../services/templateApi';
import { screenStep } from '../../utils/answerPath';

/**
 * The previous stage's items as the report prints them ("Items identified at previous inspection", the source line, the numbered
 * defects with their photos -- tap to enlarge -- and "Notes from previous inspection"), each followed by its questions ("Still there?"
 * and a note; or a client point's status), rendered by the phone's own field renderers so the notes have the mic and Write with AI.
 */
export function PreviousStageItems({ refFields, fields, scope, onChange, path, photosOf, updated }: {
  refFields: RefField[];
  fields: TemplateField[];
  scope: AnswerTree;
  onChange: (key: string, value: AnswerChange) => void;
  path: string[];
  photosOf: (itemId?: string) => PrevPhoto[];
  updated: boolean;
}) {
  const [viewer, setViewer] = useState<PrevPhoto | null>(null);
  const byKey = new Map(fields.map((f) => [f.key, f]));
  // Each reference (heading or item) with the questions that follow it, up to the next reference.
  const blocks: { ref: RefField; questions: TemplateField[] }[] = [];
  for (const f of refFields) {
    if (f.type === 'reference') blocks.push({ ref: f, questions: [] });
    else if (byKey.has(f.key)) blocks[blocks.length - 1]?.questions.push(byKey.get(f.key)!);
  }
  return (
    <View>
      {updated && (
        <View style={styles.updated}>
          <Text style={styles.updatedText}>Updated by the office</Text>
        </View>
      )}
      {blocks.map(({ ref, questions }) => {
        const r = ref.reference!;
        if (r.kind === 'heading') {
          return (
            <View key={ref.key} style={styles.headingWrap}>
              <Text style={styles.heading}>{r.text}</Text>
              {r.caption ? <Text style={styles.caption}>{r.caption}</Text> : null}
            </View>
          );
        }
        const photos = photosOf(r.itemId);
        return (
          <View key={ref.key} style={styles.item}>
            <View style={styles.itemRow}>
              <Text style={styles.marker}>{r.marker}</Text>
              <Text style={styles.itemText}>{r.text}</Text>
            </View>
            {r.caption ? <Text style={styles.prior}>{r.caption}</Text> : null}
            {photos.length > 0 && (
              <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={styles.photos}>
                {photos.map((p) => (
                  <Pressable key={p.id} onPress={() => setViewer(p)} accessibilityLabel="Enlarge photo">
                    <Image source={{ uri: mediaUri(p.url) }} style={styles.photo} />
                  </Pressable>
                ))}
              </ScrollView>
            )}
            <View style={styles.questions}>
              <FieldListRenderer fields={questions} scope={scope} onChange={onChange} path={[...path, screenStep(r.itemId ?? ref.key)]} />
            </View>
          </View>
        );
      })}
      <Modal visible={!!viewer} transparent animationType="fade" onRequestClose={() => setViewer(null)}>
        <Pressable style={styles.viewer} onPress={() => setViewer(null)} accessibilityLabel="Close photo">
          {viewer && <Image source={{ uri: mediaUri(viewer.url) }} style={styles.viewerImage} resizeMode="contain" />}
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  updated: { backgroundColor: '#fffbeb', borderColor: '#f59e0b', borderWidth: 1, borderRadius: radius.md, padding: spacing.sm, marginBottom: spacing.md },
  updatedText: { ...typography.bodySm, color: '#b45309', fontWeight: '700' },
  headingWrap: { marginTop: spacing.md, marginBottom: spacing.sm },
  heading: { ...typography.bodySm, fontWeight: '700', color: colors.textPrimary, backgroundColor: colors.surfaceAlt, paddingVertical: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: radius.sm },
  caption: { ...typography.caption, color: colors.textMuted, marginTop: spacing.xs },
  item: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md, marginBottom: spacing.md },
  itemRow: { flexDirection: 'row' },
  marker: { ...typography.bodySm, fontWeight: '700', color: colors.textPrimary, width: 26 },
  itemText: { ...typography.bodySm, color: colors.textPrimary, flex: 1 },
  prior: { ...typography.caption, color: '#7c3aed', marginTop: spacing.xs, marginLeft: 26 },
  photos: { marginTop: spacing.sm, marginLeft: 26 },
  photo: { width: 88, height: 66, borderRadius: radius.md, marginRight: spacing.sm, backgroundColor: colors.border },
  questions: { marginTop: spacing.sm },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.9)', alignItems: 'center', justifyContent: 'center' },
  viewerImage: { width: '100%', height: '80%' },
});
