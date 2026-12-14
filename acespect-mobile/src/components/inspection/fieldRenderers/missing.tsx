import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, ScrollViewProps, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../../theme';
import { answerStepsOf } from '../../../utils/answerPath';
import type { MissingAnswer } from '../../../utils/missingAnswers';

/**
 * Shows what a section still needs (utils/missingAnswers) on every level of the form, and takes the inspector to it. The screen wraps its
 * form in `MissingContext.Provider`; every tab, row and group then asks `useMissing` about its own path.
 */
interface MissingState {
  /** Empty until the inspector has tried to leave: a fresh section should not look full of errors. */
  missing: MissingAnswer[];
  /** Where an alert is taking the inspector right now. */
  target: string[] | null;
  arrived: () => void;
}
export const MissingContext = createContext<MissingState>({ missing: [], target: null, arrived: () => undefined });

type ViewRef = React.ComponentRef<typeof View>;

/** Scrolls the list around a question so that the question is at the top. `inWindow`: that list is in a window over the screen. */
interface ScrollHere {
  scrollTo: (view: ViewRef | null) => void;
  inWindow: boolean;
}
export const ScrollHereContext = createContext<ScrollHere>({ scrollTo: () => undefined, inWindow: false });

const MARGIN = 24;
/** Long enough for a window to finish sliding in. */
const WINDOW_MS = 450;

const startsWith = (steps: string[], start: string[]) => start.length <= steps.length && start.every((s, i) => s === steps[i]);
/** A field's path without the section and the steps that are only on screen: its place in the section's answers. */
const stepsOf = (path: string[]) => answerStepsOf(path).slice(1);

/** For the screen: the context value, and `jumpTo`, which opens the tabs / windows down to an answer and scrolls to it. */
export function useMissingAnswers(all: MissingAnswer[]) {
  const [shown, setShown] = useState(false);
  const [target, setTarget] = useState<string[] | null>(null);
  const arrived = useCallback(() => setTarget(null), []);
  // Never left set: a tab opened later must not jump on its own.
  useEffect(() => {
    if (!target) return undefined;
    const t = setTimeout(arrived, 4 * WINDOW_MS);
    return () => clearTimeout(t);
  }, [target, arrived]);
  const value = useMemo<MissingState>(() => ({ missing: shown ? all : [], target, arrived }), [all, shown, target, arrived]);
  return {
    value,
    show: useCallback(() => setShown(true), []),
    jumpTo: useCallback((m: MissingAnswer | undefined) => setTarget(m ? [...m.steps] : null), []),
  };
}

/** `has(path)`: something at or below this path is missing. `is(path)`: this very question is. */
export function useMissing() {
  const { missing } = useContext(MissingContext);
  return {
    has: (path: string[]) => {
      const start = stepsOf(path);
      return missing.some((m) => startsWith(m.steps, start) || m.also.some((a) => startsWith(a, start)));
    },
    is: (path: string[]) => {
      const here = stepsOf(path);
      return missing.some((m) => [m.steps, ...m.also].some((s) => s.length === here.length && startsWith(s, here)));
    },
  };
}

/** For anything that shows one tab / room / item at a time: `open` is called with the step to open when an alert is going below `path`. `window`: it opens one. */
export function useOpenForJump(path: string[], open: (step: string) => void, window = false) {
  const { target } = useContext(MissingContext);
  const { inWindow } = useContext(ScrollHereContext);
  const go = useRef(open);
  go.current = open;
  const start = stepsOf(path);
  const step = target && target.length > start.length && startsWith(target, start) ? target[start.length] : undefined;
  useEffect(() => {
    if (step === undefined) return undefined;
    // iOS does not open a window over one that is still sliding in.
    const t = setTimeout(() => go.current(step), window && inWindow ? WINDOW_MS : 0);
    return () => clearTimeout(t);
  }, [target, step, window, inWindow]);
}

/** Sits just above a question and scrolls to it when an alert is going there. Takes no space. */
export function QuestionAnchor({ path }: { path: string[] }) {
  const { target, arrived } = useContext(MissingContext);
  const { scrollTo } = useContext(ScrollHereContext);
  const ref = useRef<ViewRef>(null);
  const here = stepsOf(path);
  const mine = !!target && target.length === here.length && startsWith(target, here);
  useEffect(() => {
    if (!mine) return undefined;
    // Once as soon as it is drawn, and again when a window has finished opening or the tab above has changed height.
    const first = setTimeout(() => scrollTo(ref.current), 60);
    const second = setTimeout(() => {
      scrollTo(ref.current);
      arrived();
    }, WINDOW_MS);
    return () => {
      clearTimeout(first);
      clearTimeout(second);
    };
  }, [mine, target, scrollTo, arrived]);
  return <View ref={ref} collapsable={false} />;
}

/** Makes a ScrollView one that questions can scroll. Put `content` on a View around everything in it. */
export function useScrollHere(scroll: React.RefObject<{ scrollTo: (to: { y: number; animated: boolean }) => void } | null>, inWindow = false) {
  const content = useRef<ViewRef>(null);
  const value = useMemo<ScrollHere>(
    () => ({
      inWindow,
      scrollTo: (view) => {
        if (!view || !content.current) return;
        view.measureLayout(content.current, (_x, y) => scroll.current?.scrollTo({ y: Math.max(0, y - MARGIN), animated: true }), () => undefined);
      },
    }),
    [scroll, inWindow],
  );
  return { content, value };
}

/** The scrolling form inside a room / part / group window. */
export function WindowScroll({ children, ...props }: ScrollViewProps) {
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const { content, value } = useScrollHere(scroll, true);
  return (
    <ScrollHereContext.Provider value={value}>
      <ScrollView keyboardShouldPersistTaps="handled" ref={scroll} {...props}>
        <View ref={content} collapsable={false}>{children}</View>
      </ScrollView>
    </ScrollHereContext.Provider>
  );
}

/** The red mark on a tab, row or title with something missing in it. */
export function MissingMark({ show, size = 16 }: { show: boolean; size?: number }) {
  if (!show) return null;
  return <Ionicons name="alert-circle" size={size} color={colors.danger} style={styles.mark} accessibilityLabel="Answers missing here" />;
}

const styles = StyleSheet.create({ mark: { marginHorizontal: 2 } });
