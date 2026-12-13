import React, { useRef, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Network from 'expo-network';
import { colors, radius, spacing, typography } from '../../../theme';
import { Button, ProgressBar } from '../../ui';
import { assembleComment, buildMessages, parseSlots, wordCount, MAX_WORDS } from '../../../services/aiComment/commentBuilder';
import {
  aiCommentAvailable,
  downloadModel,
  downloadedFraction,
  hasRoomForModel,
  isModelDownloaded,
  MODEL,
  runCommentModel,
} from '../../../services/aiComment/localModel';
import { useCommentContext } from './AiScope';

type Step =
  | { kind: 'closed' }
  | { kind: 'askDownload'; onWifi: boolean; done: number }
  | { kind: 'downloading'; progress: number }
  | { kind: 'writing' }
  | { kind: 'result'; text: string; warnings: string[] }
  | { kind: 'error'; message: string };

const GB = (MODEL.bytes / 1024 ** 3).toFixed(1);

/**
 * "Write with AI" under a comment / notes field: turns the dictated note into one report sentence. Nothing changes in
 * the field until the inspector reads the sentence (and edits it if needed) and taps "Use this".
 */
export function WriteWithAiButton({
  value,
  onAccept,
  fieldKey,
  fieldLabel,
}: {
  value: string;
  onAccept: (text: string) => void;
  fieldKey: string;
  fieldLabel: string;
}) {
  const [step, setStep] = useState<Step>({ kind: 'closed' });
  const abortRef = useRef<AbortController | null>(null);
  const contextFor = useCommentContext(fieldKey, fieldLabel);
  if (!aiCommentAvailable) return null;

  const write = async () => {
    setStep({ kind: 'writing' });
    try {
      const ctx = contextFor(value);
      const raw = await runCommentModel(buildMessages(ctx));
      const { comment, warnings } = assembleComment(parseSlots(raw), ctx);
      setStep({ kind: 'result', text: comment, warnings });
    } catch (e) {
      setStep({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  const start = async () => {
    if (!value.trim()) {
      Alert.alert('Write with AI', 'Dictate or type the note first, then tap Write with AI.');
      return;
    }
    if (isModelDownloaded()) return write();
    let onWifi = false;
    try {
      onWifi = (await Network.getNetworkStateAsync()).type === Network.NetworkStateType.WIFI;
    } catch {
      // unknown -- warn as if on mobile data
    }
    setStep({ kind: 'askDownload', onWifi, done: downloadedFraction() });
  };

  const download = async () => {
    if (!hasRoomForModel()) {
      setStep({ kind: 'error', message: `Not enough free space. The AI model needs about ${GB} GB.` });
      return;
    }
    const abort = new AbortController();
    abortRef.current = abort;
    setStep({ kind: 'downloading', progress: downloadedFraction() });
    try {
      await downloadModel((progress) => setStep({ kind: 'downloading', progress }), abort.signal);
      abortRef.current = null;
      await write();
    } catch (e) {
      abortRef.current = null;
      if (abort.signal.aborted) setStep({ kind: 'closed' });
      else setStep({ kind: 'error', message: `Could not download the AI model: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  const close = () => {
    abortRef.current?.abort();
    setStep({ kind: 'closed' });
  };

  return (
    <>
      <Pressable onPress={start} hitSlop={6} style={styles.trigger} accessibilityRole="button" accessibilityLabel="Write with AI">
        <Ionicons name="sparkles-outline" size={14} color={colors.barBlue} />
        <Text style={styles.triggerText}>Write with AI</Text>
      </Pressable>

      <Modal visible={step.kind !== 'closed'} animationType="slide" transparent onRequestClose={close}>
        <View style={styles.backdrop}>
          <SafeAreaView edges={['bottom']} style={styles.sheet}>
            <View style={styles.header}>
              <Ionicons name="sparkles" size={18} color={colors.barBlue} />
              <Text style={styles.title}>Write with AI</Text>
              <Pressable onPress={close} hitSlop={10} accessibilityLabel="Close">
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </Pressable>
            </View>

            {step.kind === 'askDownload' && (
              <View style={styles.body}>
                <Text style={styles.text}>
                  Write with AI runs on this phone, so it works without signal. It needs a one-off download of the AI model
                  ({GB} GB).
                </Text>
                {!step.onWifi && (
                  <Text style={[styles.text, styles.warn]}>You don't seem to be on Wi-Fi. This will use {GB} GB of mobile data.</Text>
                )}
                {step.done > 0 && (
                  <Text style={styles.text}>{Math.round(step.done * 100)}% is already downloaded — it carries on from there.</Text>
                )}
                <Button label={step.done > 0 ? 'Continue download' : `Download (${GB} GB)`} onPress={download} />
                <Button label="Not now" variant="outline" onPress={close} />
              </View>
            )}

            {step.kind === 'downloading' && (
              <View style={styles.body}>
                <Text style={styles.text}>Downloading the AI model… {Math.round(step.progress * 100)}%</Text>
                <ProgressBar progress={step.progress} />
                <Text style={styles.muted}>Keep the app open. If the connection drops it retries by itself, and if you close it, it carries on next time.</Text>
                <Button label="Cancel" variant="outline" onPress={close} />
              </View>
            )}

            {step.kind === 'writing' && (
              <View style={styles.body}>
                <Text style={styles.text}>Writing the comment… this can take up to half a minute.</Text>
                <ProgressBar progress={0.5} />
              </View>
            )}

            {step.kind === 'result' && (
              <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
                <Text style={styles.label}>Your note</Text>
                <Text style={styles.original}>{value}</Text>
                <Text style={styles.label}>
                  Suggested comment ({wordCount(step.text)}/{MAX_WORDS} words) — edit it if needed
                </Text>
                <TextInput
                  style={styles.input}
                  multiline
                  value={step.text}
                  onChangeText={(text) => setStep({ ...step, text })}
                />
                {step.warnings.length > 0 && (
                  <View style={styles.warnBox}>
                    {step.warnings.map((w) => (
                      <Text key={w} style={styles.warnText}>
                        • {w}
                      </Text>
                    ))}
                  </View>
                )}
                <Button
                  label="Use this"
                  onPress={() => {
                    onAccept(step.text.trim());
                    setStep({ kind: 'closed' });
                  }}
                />
                <Button label="Try again" variant="outline" onPress={write} />
                <Button label="Keep my note" variant="outline" onPress={close} />
              </ScrollView>
            )}

            {step.kind === 'error' && (
              <View style={styles.body}>
                <Text style={[styles.text, styles.warn]}>{step.message}</Text>
                <Button label="Close" variant="outline" onPress={close} />
              </View>
            )}
          </SafeAreaView>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    gap: 4,
    marginTop: spacing.xs,
    paddingVertical: 4,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.barBlue,
    backgroundColor: colors.accentBlue,
  },
  triggerText: { ...typography.caption, color: colors.barBlue, fontWeight: '700' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    maxHeight: '85%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: { ...typography.sectionTitle, flex: 1, color: colors.textPrimary },
  body: { padding: spacing.md, gap: spacing.md },
  text: { ...typography.body, color: colors.textPrimary },
  muted: { ...typography.bodySm, color: colors.textMuted },
  warn: { color: colors.danger },
  label: { ...typography.label, color: colors.textSecondary },
  original: { ...typography.bodySm, color: colors.textSecondary, fontStyle: 'italic' },
  input: {
    minHeight: 140,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceAlt,
    padding: spacing.md,
    textAlignVertical: 'top',
    ...typography.bodySm,
    color: colors.textPrimary,
  },
  warnBox: { padding: spacing.sm, borderRadius: radius.sm, backgroundColor: colors.infoBg, borderWidth: 1, borderColor: colors.infoBorder, gap: 4 },
  warnText: { ...typography.bodySm, color: colors.infoFg },
});
