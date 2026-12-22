import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView } from 'expo-camera';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing } from '../../theme';
import { notePickerClosed, notePickerOpen } from '../../services/inspectionExit';

/**
 * The in-app camera (Dec 2026, inspector request): it stays open, with no OK / Cancel after each shot, so the inspector takes every photo
 * of a question in one go. Each shot is handed to `onShot` as soon as it is taken (filed with the inspection, so the photo backup starts
 * sending it), in the order taken, while the camera is already ready for the next one. Marking up happens later: tap the photo in the form.
 */
export function ContinuousCamera({
  visible,
  title,
  onShot,
  onClose,
}: {
  visible: boolean;
  /** The question the photos are for, shown at the top. */
  title: string;
  /** Files one shot (a temporary file) with the inspection; resolves with the saved photo's file, or null when it could not be saved. */
  onShot: (tempUri: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const camera = useRef<CameraView>(null);
  // Leaving the app from the camera is judged as "from the camera" (services/inspectionExit.ts).
  useEffect(() => {
    if (!visible) return undefined;
    notePickerOpen('camera');
    return () => notePickerClosed();
  }, [visible]);
  const [ready, setReady] = useState(false);
  const [shooting, setShooting] = useState(false);
  const [pending, setPending] = useState(0);
  const [taken, setTaken] = useState<string[]>([]);
  const [flash, setFlash] = useState(false);
  // Shots are saved one after another, so they are numbered in the order taken even when the next is taken before the last is saved.
  const queue = useRef<Promise<void>>(Promise.resolve());

  async function shoot() {
    if (!camera.current || !ready || shooting) return;
    setShooting(true);
    try {
      const pic = await camera.current.takePictureAsync({ quality: 0.8, exif: true, shutterSound: true });
      if (!pic?.uri) return;
      setFlash(true);
      setTimeout(() => setFlash(false), 120);
      setPending((n) => n + 1);
      queue.current = queue.current.then(async () => {
        try {
          const saved = await onShot(pic.uri);
          if (saved) setTaken((t) => [...t, saved]);
        } finally {
          setPending((n) => n - 1);
        }
      });
    } catch (err) {
      console.warn('[ContinuousCamera] the photo was not taken', err);
      Alert.alert('Camera problem', 'That photo was not taken. Please try again.');
    } finally {
      setShooting(false);
    }
  }

  // Closing waits for the shots still being saved, so none is lost (it takes a moment at most).
  async function close() {
    await queue.current;
    setTaken([]);
    setReady(false);
    onClose();
  }

  const last = taken[taken.length - 1];
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View style={styles.root}>
        {visible && (
          <CameraView
            ref={camera}
            style={StyleSheet.absoluteFill}
            facing="back"
            animateShutter={false}
            onCameraReady={() => setReady(true)}
            onMountError={(e) => {
              console.warn('[ContinuousCamera] the camera did not start', e?.message);
              Alert.alert('Camera problem', 'The camera could not be started. Please close it and try again.');
            }}
          />
        )}
        {flash && <View style={[StyleSheet.absoluteFill, styles.flash]} pointerEvents="none" />}
        <SafeAreaView style={styles.overlay} edges={['top', 'bottom']} pointerEvents="box-none">
          <View style={styles.top}>
            <Text style={styles.title} numberOfLines={1}>{title}</Text>
            <Text style={styles.count}>{taken.length + pending === 1 ? '1 photo' : `${taken.length + pending} photos`}</Text>
          </View>
          <View style={styles.bottom}>
            <View style={styles.side}>
              {last ? <Image source={{ uri: last }} style={styles.thumb} /> : <View style={[styles.thumb, styles.thumbEmpty]} />}
              {pending > 0 && <ActivityIndicator style={styles.saving} color={colors.white} />}
            </View>
            <Pressable
              onPress={shoot}
              disabled={!ready || shooting}
              style={({ pressed }) => [styles.shutter, (pressed || shooting) && styles.shutterPressed, !ready && styles.shutterOff]}
              accessibilityRole="button"
              accessibilityLabel="Take photo"
            >
              <View style={styles.shutterInner} />
            </Pressable>
            <View style={styles.side}>
              <Pressable onPress={close} style={styles.done} accessibilityRole="button" accessibilityLabel="Done">
                {pending > 0 ? <ActivityIndicator color={colors.white} /> : <Ionicons name="checkmark" size={20} color={colors.white} />}
                <Text style={styles.doneText}>Done</Text>
              </Pressable>
            </View>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  flash: { backgroundColor: '#fff', opacity: 0.6 },
  overlay: { flex: 1, justifyContent: 'space-between' },
  top: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm, backgroundColor: 'rgba(0,0,0,0.45)' },
  title: { color: colors.white, fontSize: 15, fontWeight: '600' },
  count: { color: 'rgba(255,255,255,0.8)', fontSize: 13, marginTop: 2 },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xl, paddingVertical: spacing.lg, backgroundColor: 'rgba(0,0,0,0.45)' },
  side: { width: 76, alignItems: 'center', justifyContent: 'center' },
  thumb: { width: 56, height: 56, borderRadius: 8, borderWidth: 2, borderColor: colors.white },
  thumbEmpty: { backgroundColor: 'rgba(255,255,255,0.12)' },
  saving: { position: 'absolute' },
  shutter: { width: 78, height: 78, borderRadius: 39, borderWidth: 5, borderColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 60, height: 60, borderRadius: 30, backgroundColor: colors.white },
  shutterPressed: { opacity: 0.6 },
  shutterOff: { opacity: 0.35 },
  done: { alignItems: 'center', justifyContent: 'center', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.18)' },
  doneText: { color: colors.white, fontSize: 13, fontWeight: '600', marginTop: 2 },
});
