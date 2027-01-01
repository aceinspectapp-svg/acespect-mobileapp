import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, Image, Modal, PanResponder, Pressable, StyleSheet, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '../../theme';
import { distanceOf, doubleTapZoom, midpointOf, NOT_ZOOMED, panZoom, pinchZoom, swipeOf, type Point, type Zoom } from '../../utils/zoomGesture';

/** One photo as the viewer shows it. */
export interface ViewerPhoto {
  uri: string;
  /** Its section, e.g. "Roof". */
  section: string;
  /** What it is, where that matters more than "Photo": "Before", "After". */
  name?: string;
  /** Its photo number on this phone, when it has one. */
  number?: number;
  /** Not uploaded yet: still only on this phone. */
  unsent: boolean;
  /** Its file is no longer on this phone. */
  missing: boolean;
}

interface Props {
  photos: ViewerPhoto[];
  /** The photo shown; null closes the viewer. */
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** Delete this photo (already confirmed by the inspector). Without it the photos can only be looked at. */
  onDelete?: (uri: string) => void;
}

const DOUBLE_TAP_MS = 280;

/**
 * Full screen, one photo at a time: swipe left or right for the next or previous photo, pinch (or double-tap) to zoom, drag a zoomed photo
 * around. Delete asks first. Works offline: the photos are files on this phone.
 */
export function PhotoViewer({ photos, index, onIndex, onClose, onDelete }: Props) {
  const { width, height } = useWindowDimensions();
  const size = useMemo(() => ({ width, height: height * 0.75 }), [width, height]);
  const photo = index === null ? undefined : photos[index];

  // The zoom as last set, and the Animated values the photo is drawn with (set straight from the gestures, no re-render per move).
  const zoom = useRef<Zoom>(NOT_ZOOMED);
  const scale = useRef(new Animated.Value(1)).current;
  const tx = useRef(new Animated.Value(0)).current;
  const ty = useRef(new Animated.Value(0)).current;
  const [zoomed, setZoomed] = useState(false);
  const show = (z: Zoom) => {
    zoom.current = z;
    scale.setValue(z.scale);
    tx.setValue(z.x);
    ty.setValue(z.y);
    setZoomed(z.scale > 1.01);
  };
  // A new photo starts as a whole photo.
  useEffect(() => { show(NOT_ZOOMED); }, [photo?.uri]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (step: -1 | 1) => {
    if (index === null) return;
    const next = index + step;
    if (next >= 0 && next < photos.length) onIndex(next);
  };

  // Touch state for one gesture: where it started, and the zoom then.
  const gesture = useRef<{ start: Zoom; pinch?: { distance: number; mid: Point }; lastTap: number; moved: boolean }>({ start: NOT_ZOOMED, lastTap: 0, moved: false });
  const pointsOf = (e: GestureResponderEvent): Point[] =>
    (e.nativeEvent.touches ?? []).map((t) => ({ x: t.pageX - size.width / 2, y: t.pageY - height / 2 }));
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          const pts = pointsOf(e);
          const pinch = pts.length >= 2 ? { distance: distanceOf(pts[0]!, pts[1]!), mid: midpointOf(pts[0]!, pts[1]!) } : undefined;
          gesture.current = { ...gesture.current, start: zoom.current, pinch, moved: false };
        },
        onPanResponderMove: (e, g) => {
          const pts = pointsOf(e);
          if (Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4 || pts.length > 1) gesture.current.moved = true;
          if (pts.length >= 2) {
            const [a, b] = pts as [Point, Point];
            if (!gesture.current.pinch) gesture.current.pinch = { distance: distanceOf(a, b), mid: midpointOf(a, b) };
            const p = gesture.current.pinch;
            show(pinchZoom(gesture.current.start, p.distance, distanceOf(a, b), p.mid, midpointOf(a, b), size));
          } else if (gesture.current.pinch) {
            // One finger lifted mid-pinch: carry on from here.
            gesture.current = { ...gesture.current, start: zoom.current, pinch: undefined };
          } else if (zoom.current.scale > 1.01 || gesture.current.start.scale > 1.01) {
            show(panZoom(gesture.current.start, g.dx, g.dy, size));
          } else {
            tx.setValue(g.dx); // follow the finger, then swipe or spring back
          }
        },
        onPanResponderRelease: (e, g) => {
          const g0 = gesture.current;
          if (!g0.moved) {
            const now = Date.now();
            if (now - g0.lastTap < DOUBLE_TAP_MS) {
              const at = { x: (e.nativeEvent.pageX ?? size.width / 2) - size.width / 2, y: (e.nativeEvent.pageY ?? height / 2) - height / 2 };
              show(doubleTapZoom(zoom.current, at, size));
              gesture.current.lastTap = 0;
            } else gesture.current.lastTap = now;
            return;
          }
          if (!g0.pinch && g0.start.scale <= 1.01 && zoom.current.scale <= 1.01) {
            const step = swipeOf(g.dx, g.dy, g.vx);
            tx.setValue(0);
            if (step) go(step);
          }
        },
        onPanResponderTerminate: () => { if (zoom.current.scale <= 1.01) tx.setValue(0); },
      }),
    // The handlers read the latest photo list and index through these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [size, height, index, photos.length],
  );

  function confirmDelete() {
    if (!photo) return;
    const name = photo.number === undefined ? 'this photo' : `photo ${photo.number}`;
    Alert.alert(
      `Delete ${name}?`,
      photo.unsent
        ? 'It is taken out of this inspection and deleted from this phone. It was never sent, so it is gone for good.'
        : 'It is taken out of this inspection and deleted from this phone. The office copy is deleted too: it is left out of the report and the photo downloads (an admin can restore it).',
      [
        { text: 'Keep', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => onDelete?.(photo.uri) },
      ],
    );
  }

  if (index === null || !photo) return null;
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <View style={styles.root} testID="photo-viewer">
        <SafeAreaView edges={['top']} style={styles.top}>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close photo" style={styles.iconBtn}>
            <Ionicons name="close" size={26} color={colors.white} />
          </Pressable>
          <View style={styles.titleBox}>
            <Text style={styles.title} numberOfLines={1}>
              {[photo.name, photo.number === undefined ? !photo.name && 'Photo' : `Photo ${photo.number}`, photo.section].filter(Boolean).join(' · ')}
            </Text>
            <Text style={styles.subtitle}>
              {index + 1} of {photos.length}
              {photo.unsent ? ' · Not sent yet' : ''}
            </Text>
          </View>
          {onDelete ? (
            <Pressable onPress={confirmDelete} hitSlop={10} accessibilityRole="button" accessibilityLabel="Delete photo" style={styles.iconBtn}>
              <Ionicons name="trash-outline" size={24} color={colors.white} />
            </Pressable>
          ) : (
            <View style={styles.noIcon} />
          )}
        </SafeAreaView>

        <View style={styles.stage} {...responder.panHandlers}>
          {photo.missing ? (
            <Text style={styles.missing}>This photo&apos;s file is no longer on this phone.</Text>
          ) : (
            <Animated.View style={{ width: size.width, height: size.height, transform: [{ translateX: tx }, { translateY: ty }, { scale }] }}>
              <Image source={{ uri: photo.uri }} style={styles.image} resizeMode="contain" accessibilityLabel={`Photo ${photo.number ?? ''} full screen`.trim()} />
            </Animated.View>
          )}
        </View>

        <SafeAreaView edges={['bottom']} style={styles.bottom}>
          <Pressable onPress={() => go(-1)} disabled={index === 0} accessibilityRole="button" accessibilityLabel="Previous photo" style={[styles.navBtn, index === 0 && styles.disabled]}>
            <Ionicons name="chevron-back" size={26} color={colors.white} />
          </Pressable>
          <Text style={styles.hint}>{zoomed ? 'Double-tap to see the whole photo' : 'Swipe for the next photo · pinch to zoom'}</Text>
          <Pressable onPress={() => go(1)} disabled={index === photos.length - 1} accessibilityRole="button" accessibilityLabel="Next photo" style={[styles.navBtn, index === photos.length - 1 && styles.disabled]}>
            <Ionicons name="chevron-forward" size={26} color={colors.white} />
          </Pressable>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 2 },
  titleBox: { flex: 1, alignItems: 'center' },
  title: { color: colors.white, fontSize: 16, fontWeight: '700' },
  subtitle: { color: '#cbd5e1', fontSize: 12, marginTop: 2 },
  iconBtn: { padding: spacing.sm, borderRadius: radius.pill },
  noIcon: { width: 26 + spacing.sm * 2 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  missing: { color: colors.white, fontSize: 15, padding: spacing.xl, textAlign: 'center' },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.sm, paddingTop: spacing.sm, backgroundColor: 'rgba(0,0,0,0.6)' },
  navBtn: { padding: spacing.md },
  disabled: { opacity: 0.3 },
  hint: { color: '#cbd5e1', fontSize: 12, flex: 1, textAlign: 'center' },
});
