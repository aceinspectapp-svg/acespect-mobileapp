import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, type AppStateStatus } from 'react-native';
import { recordEvent } from './auditEvents';
import { unsentOf, type UnsentCount } from './submitAfterSync';

/**
 * Where the inspector leaves an inspection.
 *
 * While an inspection is open, the phone keeps its current position (the section, and the tab inside it, e.g. Elevations → Rear) on the
 * phone with a "session open" flag, saved at every screen change. When the inspector leaves the inspection the audit event
 * `inspection.exit` is recorded through the phone's saved audit queue (services/auditEvents.ts: kept on the phone and sent when there is a
 * connection), and the flag is cleared. How they left:
 *
 *   back                 back (or the Home button) out of the inspection, to the start screens
 *   home_or_other_app    the app was in the background for more than 2 minutes (Home, another app; a locked screen looks the same today)
 *   camera               the camera or the gallery was opened and the inspector did not come back within 2 minutes (`via` says which)
 *   screen_locked        the screen was locked (only when the phone can tell: see noteScreenLocked)
 *   switched_inspection  another inspection was opened
 *   logout               signed out
 *   submit               Submit pressed (sent, or kept on the phone to send)
 *
 * Leaving the app for less than 2 minutes (a photo from the gallery, a quick look at a message) is not an exit: nothing is recorded.
 * Because a phone may stop the app while it is in the background, the time away is judged when the app comes back, or at the next start.
 *
 * A session still open at the next start, with the app in front when it stopped, means the app crashed or was forced closed:
 * `inspection.exit_unexpected` is recorded with the last saved position and when it was saved.
 *
 * Only keys, section and tab names, counts and times are recorded: no answers, names, addresses or notes.
 *
 * Same file in acespect-mobile and acespect-ios.
 */

const KEY = 'offline:inspectionsession:v1';
export const AWAY_GRACE_MS = 2 * 60_000;

export type ExitHow = 'back' | 'home_or_other_app' | 'camera' | 'screen_locked' | 'switched_inspection' | 'logout' | 'submit';
type Away = 'app' | 'camera' | 'gallery' | 'screen_locked';

export interface OpenInspection {
  draftId: string;
  /** The server row (an assigned job's own id, else the draft's). */
  inspectionId: string;
  jobNo?: string;
}

export interface Position {
  sectionKey?: string;
  sectionName?: string;
  /** The screen or the tab inside the section ("Rear", "Report summary"). */
  screen?: string;
}

interface Session extends OpenInspection, Position {
  open: true;
  /** When this stay in the inspection began. */
  enteredAt: string;
  /** When the position was last saved. */
  at: string;
  /** In the background since, and through what. */
  away?: { since: string; via: Away };
}

/** Start screens: reaching one of these from an inspection is leaving it (back). */
const OUTSIDE = new Set([
  'SelectPurpose', 'SelectInspectionType', 'Settings', 'TemplateUpdates', 'AssignedJobs', 'ReturnedInspections',
  'Login', 'SignUp', 'AcceptInvitation', 'ForgotPassword',
]);
/** Screens of an inspection that are not a section. */
const SCREENS: Record<string, string> = { InspectionSections: 'Sections', ReportSummary: 'Report summary', AddCustomSection: 'Add section' };

let now = (): number => Date.now();
/** For the tests: the phone's clock. */
export function setClockForTests(f: () => number): void {
  now = f;
}
const iso = (t = now()) => new Date(t).toISOString();

let session: Session | null = null;
let loaded: Promise<void> | null = null;
let openInspection: (() => OpenInspection | null) | null = null;
let picker: 'camera' | 'gallery' | null = null;
let lockedHint = false;
/** The tab last chosen inside a section (a section's tabs say so before the section screen itself does). */
let tabOf: { sectionKey: string; screen?: string } | null = null;

function load(): Promise<void> {
  if (!loaded) {
    loaded = AsyncStorage.getItem(KEY)
      .then((raw) => {
        const saved = raw ? (JSON.parse(raw) as Session) : null;
        if (!session && saved?.open) session = saved;
      })
      .catch(() => undefined);
  }
  return loaded;
}

let writing: Promise<void> = Promise.resolve();
function persist(): Promise<void> {
  const copy = session ? JSON.stringify(session) : null;
  writing = writing.then(() => (copy ? AsyncStorage.setItem(KEY, copy) : AsyncStorage.removeItem(KEY))).catch(() => undefined);
  return writing;
}

// Changes take turns, so an exit and the screen change that caused it are recorded in order.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(f: () => Promise<T>): Promise<T> {
  const next = chain.then(f, f);
  chain = next.catch(() => undefined);
  return next;
}

/** The open inspection, as the draft provider sees it (InspectionDraftContext). */
export function attachOpenInspection(get: (() => OpenInspection | null) | null): void {
  openInspection = get;
}

const minutesBetween = (from: string, to: number) => Math.max(0, Math.round(((to - Date.parse(from)) / 60_000) * 10) / 10);
const where = (s: Position) => [s.sectionName, s.screen].filter(Boolean).join(' – ') || 'the inspection';

async function unsent(draftId: string): Promise<UnsentCount> {
  return unsentOf(draftId).catch(() => ({ sections: 0, photos: 0 }));
}

/** Records how the session ended and clears it. `endedAt`: when they left (the moment the app went to the background, if it did). */
async function close(s: Session, how: ExitHow, extra: Record<string, unknown> = {}, endedAt = now()): Promise<void> {
  if (session === s) {
    session = null;
    await persist();
  }
  const left = await unsent(s.draftId);
  recordEvent('inspection.exit', {
    inspectionId: s.inspectionId,
    jobNo: s.jobNo,
    message: `Left at ${where(s)} (${how})`,
    metadata: {
      sectionKey: s.sectionKey, sectionName: s.sectionName, screen: s.screen, how,
      unsentSections: left.sections, unsentPhotos: left.photos, minutesInInspection: minutesBetween(s.enteredAt, endedAt), ...extra,
    },
  });
}

/** Saves where the inspector is now in the open inspection (and opens a session if none is open). */
export function notePosition(pos: Position): Promise<void> {
  return serial(async () => {
    await load();
    const info = openInspection?.();
    if (!info?.draftId) return;
    if (session && session.draftId !== info.draftId) await close(session, 'switched_inspection');
    const t = iso();
    const screen = pos.screen ?? (pos.sectionKey && tabOf?.sectionKey === pos.sectionKey ? tabOf.screen : undefined);
    session = { ...(session ?? { open: true as const, enteredAt: t }), ...info, sectionKey: pos.sectionKey, sectionName: pos.sectionName, screen, at: t };
    await persist();
  });
}

/** The tab inside a section changed (Elevations → Rear). */
export function noteSubScreen(sectionKey: string, screen: string | undefined): Promise<void> {
  return serial(async () => {
    tabOf = { sectionKey, screen };
    await load();
    if (!session || session.sectionKey !== sectionKey) return;
    session = { ...session, screen, at: iso() };
    await persist();
  });
}

export type NavState = { index?: number; routes: { name: string; state?: NavState }[] } | undefined;
/** The screen in front, however deep the navigators are nested (RootNavigator's state). */
export function focusedRoute(state: NavState): string | undefined {
  const route = state?.routes[state.index ?? state.routes.length - 1];
  return route?.state ? focusedRoute(route.state) ?? route.name : route?.name;
}

/** The focused screen changed (RootNavigator): a start screen means the inspection was left; an inspection screen is saved. */
export function noteRoute(name: string | undefined): Promise<void> {
  if (!name) return Promise.resolve();
  if (OUTSIDE.has(name) || name.startsWith('Qc')) return recordExit('back');
  if (SCREENS[name]) return notePosition({ screen: SCREENS[name] });
  return Promise.resolve();
}

/** Leaves the open inspection now, the way given. Nothing happens when no inspection is open. */
export function recordExit(how: ExitHow): Promise<void> {
  return serial(async () => {
    await load();
    if (session) await close(session, how);
  });
}

/** Another inspection is about to be opened in its place. */
export function noteSwitchingTo(draftId: string): Promise<void> {
  return serial(async () => {
    await load();
    if (session && session.draftId !== draftId) await close(session, 'switched_inspection');
  });
}

/** The camera or the gallery is open (leaving the app for it is not an exit unless the inspector stays away). */
export function notePickerOpen(kind: 'camera' | 'gallery'): void {
  picker = kind;
}
export function notePickerClosed(): void {
  picker = null;
}

/** The phone said the screen was locked: the next time in the background counts as a lock. (No module reports it yet.) */
export function noteScreenLocked(): void {
  lockedHint = true;
  if (session?.away) {
    session = { ...session, away: { ...session.away, via: 'screen_locked' } };
    void persist();
  }
}

const howOf = (via: Away): { how: ExitHow; extra: Record<string, unknown> } =>
  via === 'camera' || via === 'gallery' ? { how: 'camera', extra: { via } } : via === 'screen_locked' ? { how: 'screen_locked', extra: {} } : { how: 'home_or_other_app', extra: {} };

function onAppState(next: AppStateStatus): void {
  void serial(async () => {
    await load();
    if (!session) return;
    if (next === 'background') {
      if (session.away) return;
      session = { ...session, away: { since: iso(), via: lockedHint ? 'screen_locked' : picker ?? 'app' } };
      lockedHint = false;
      await persist();
    } else if (next === 'active' && session.away) {
      const { since, via } = session.away;
      const awayMs = now() - Date.parse(since);
      if (awayMs <= AWAY_GRACE_MS) {
        session = { ...session, away: undefined };
        await persist();
        return;
      }
      // Away for longer: that was an exit. They are back on the same screen, so a new stay begins there.
      const { how, extra } = howOf(via);
      const before = session;
      await close(before, how, { ...extra, awayMinutes: minutesBetween(since, now()) }, Date.parse(since));
      const t = iso();
      session = { open: true, draftId: before.draftId, inspectionId: before.inspectionId, jobNo: before.jobNo, sectionKey: before.sectionKey, sectionName: before.sectionName, screen: before.screen, enteredAt: t, at: t };
      await persist();
    }
  });
}

let started = false;
/**
 * Call once at start. A session left open by the last run: closed by the app crashing or being forced closed (it was in front), or by the
 * phone stopping the app after the inspector left it (it was in the background).
 */
export function initInspectionExit(): Promise<void> {
  if (started) return Promise.resolve();
  started = true;
  AppState.addEventListener('change', onAppState);
  return serial(async () => {
    await load();
    const s = session;
    if (!s) return;
    if (s.away) {
      const awayMs = now() - Date.parse(s.away.since);
      if (awayMs <= AWAY_GRACE_MS) {
        // Stopped while the camera or gallery was open and opened again at once (Android does this): the inspector is coming back.
        session = { ...s, away: undefined };
        await persist();
        return;
      }
      const { how, extra } = howOf(s.away.via);
      await close(s, how, { ...extra, awayMinutes: minutesBetween(s.away.since, now()), appStoppedWhileAway: true }, Date.parse(s.away.since));
      return;
    }
    session = null;
    await persist();
    const left = await unsent(s.draftId);
    recordEvent('inspection.exit_unexpected', {
      inspectionId: s.inspectionId,
      jobNo: s.jobNo,
      severity: 'warning',
      message: `App closed unexpectedly at ${where(s)}`,
      metadata: {
        sectionKey: s.sectionKey, sectionName: s.sectionName, screen: s.screen, lastSeenAt: s.at,
        unsentSections: left.sections, unsentPhotos: left.photos, minutesInInspection: minutesBetween(s.enteredAt, Date.parse(s.at)),
      },
    });
  });
}

/** For the tests: what is saved on the phone now. */
export async function currentSessionForTests(): Promise<Session | null> {
  await chain;
  await load();
  return session;
}
