import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import * as Crypto from 'expo-crypto';
import type { ActiveTemplate } from '../services/templateApi';
import type { AnswerTree } from '../components/inspection/fieldRenderers/types';
import type { DraftSnapshot } from '../services/offlineStorage';
import { processServerDiscards, queueServerDiscard, loadDraft, removeDraft, saveDraft, setActiveDraftId, startedOnPhone } from '../services/drafts';
import { attachDraft, forgetDraft, initLiveSync, liveSyncIdle, resetLiveSync, scheduleSectionSync, sendNow } from '../services/liveSync';
import { initSubmitAfterSync } from '../services/submitAfterSync';
import { attachOpenInspection, initInspectionExit, noteSwitchingTo } from '../services/inspectionExit';
import { buildPayloadFromSnapshot } from '../services/draftPayload';
import { photoFilesIn } from '../utils/answerPath';
import { withoutPhotoFiles } from '../utils/galleryPhotos';
import { getCurrentUserId, subscribeCurrentUser } from '../services/owner';
import { forgetRemovedPhoto, noteSectionAnswers, resetPhotoBackup, uploadedUrl } from '../services/syncManager';
import { recordEvent } from '../services/auditEvents';
import { heldCopy, knownSaveNumber, releaseHeld } from '../services/serverCopy';
import { recoverInterruptedCapture } from '../services/recoverCapture';
import { forgetPhotoNumber, resetPhotoNumbers, restorePhotoNumbers, snapshotPhotoNumbers, transferPhotoNumber } from '../services/photoNumbers';

/**
 * In-memory draft of the inspection being filled. Each section screen writes its
 * data via `setSection`; the shared photo-capture hook feeds `addPhoto` (keyed
 * by sectionKey). `ReportSummaryScreen` reads it all at submit time and POSTs the
 * structured inspection. (Online submit — not offline-first yet.)
 */
export interface DraftDamage {
  type: string;
  location?: string;
  direction?: string;
  widthMm?: number;
  lengthMm?: number;
  notes?: string;
  photos?: string[]; // local file:// URIs until uploaded
}

export interface DraftSection {
  key: string;
  name: string;
  icon?: string;
  order: number;
  status?: 'complete' | 'partial' | 'pending';
  reportText?: string;
  fields?: Record<string, unknown>;
  /** Raw un-flattened answers, sent so the section can be reopened for editing. */
  answers?: Record<string, unknown>;
  photos?: string[]; // local file:// URIs until uploaded
  damages?: DraftDamage[];
}

export interface DraftTop {
  inspectionType: string;
  propertyType: string;
  /** Raw lowercase ids (e.g. "dilapidation", "residential_house") — used to
   *  address templates; distinct from the human-readable labels above, which
   *  the submit payload uses. Set once, early, by whichever screen first has
   *  the wizard's InspectionDraftSelection (today: Job Information). */
  inspectionTypeId?: string;
  propertyTypeId?: string;
  /** Construction Stage inspections: the chosen stage's id (e.g. "pre_pour") and its display name. */
  stageId?: string;
  stage?: string;
  /** This draft's own id, generated the moment it starts (well before
   *  submit) — used as the Egnyte inspection folder for every photo
   *  uploaded along the way, and sent as `id` at submit time so the created
   *  row's id matches the folder those photos already live under. A
   *  Post-Dilapidation job picked up via `assignmentId` uses that instead
   *  (see `folderId` below) since its row already exists. */
  draftId: string;
  jobNo?: string;
  address?: string;
  suburb?: string;
  client?: string;
  date?: string;
  notes?: string;
  overallProgress?: number;
  /**
   * The server links of photos the inspector deleted after they were uploaded (#113's delete): sent with every section save and the
   * submit, so the server deletes them too (backend web/deletedPhotos.service.ts) -- out of the report, the downloads and the counts. A photo not
   * uploaded yet is only forgotten on the phone.
   */
  deletedPhotos?: string[];
  /**
   * Post-Dilapidation job, picked up from the inspector's assigned list --
   * `assignmentId` is the placeholder Inspection admin created (submit fills
   * it in rather than creating a new one); `baselineInspectionId` is the
   * earlier inspection being compared against, which is what tells every
   * section screen to render the comparison UI and fetch the baseline's own
   * data for reference. Unset for a normal, non-comparison inspection.
   */
  assignmentId?: string;
  baselineInspectionId?: string;
  /** Post-dilapidation job made from an original report (services/postDilap.ts): the hub lists the original's sections instead of the form. */
  baselineReportId?: string;
  /** Made by the office ("New inspection" on the website) and started here: discarding it removes only this phone's copy. */
  fromOffice?: boolean;
  /**
   * Set when this draft is an inspection the reviewer sent back to be corrected (opened from "Returned to you"): why, and which sections
   * the reviewer marked for revision. Shown on the sections screen. The server ignores it in the submit payload.
   */
  returned?: { reason: string; returnedAt: string; returnedBy: string | null; revisions: { key: string; name: string; comment: string }[] };
  /** The inspector this draft belongs to (services/owner.ts): only they see it, open it or send it. The server refuses a save from anyone else. */
  ownerId?: string;
}

export interface SubmitPayload extends DraftTop {
  /** The backend's Inspection.id to create (or reuse) this row under — set
   *  at submit time from `getFolderId()`, matching the Egnyte folder every
   *  photo was already uploaded into along the way. */
  id?: string;
  sections: DraftSection[];
  /** The number each photo file was given when it was taken (see services/photoNumbers.ts): it becomes the photo's name in Egnyte. */
  photoNumbers?: Record<string, number>;
  /** What this phone believes it is sending (sections other than Job Information, distinct uploaded photos). The server answers with what it
   *  stored; the inspection is only treated as safely sent when both agree. */
  expected?: { sections: number; photos: number };
  /** Asks the server to refuse the submission, naming them, if it does not hold every photo the inspection points at. */
  verifyPhotos?: boolean;
}

interface DraftValue {
  setTop: (patch: Partial<DraftTop>) => void;
  getTop: () => DraftTop;
  setSection: (section: DraftSection) => void;
  /** Read back a section's persisted status/data (e.g. for the hub's completion ticks) -- keyed the same as `setSection`. */
  getSection: (key: string) => DraftSection | undefined;
  /** Every section saved so far, fixed template sections and inspector-added custom ones alike. */
  getAllSections: () => DraftSection[];
  /** Register a captured photo under its sectionKey (e.g. "driveway:1", "overview"). */
  addPhoto: (sectionKey: string, uri: string) => void;
  /**
   * Photos the inspector removed (alone, or with the defect / room they were in): taken off the draft's photo list and its saved sections,
   * so they are not uploaded, and their files deleted from the phone. The caller has already taken them out of the answers. Their numbers
   * are not used again.
   */
  removePhotos: (uris: string[]) => void;
  /**
   * The Photos screen's delete (screens/inspection/PhotoGalleryScreen.tsx): these photos are taken out of every answer that holds them,
   * then removed as `removePhotos` does: one already uploaded is deleted on the server too (item 11, DraftTop.deletedPhotos).
   */
  deletePhotos: (uris: string[]) => void;
  /**
   * Every photo file of the open inspection on this phone, by top-level section key: the photos in each section's answers first (in the
   * order the inspector sees them), then any other the draft holds for that section (its photo list, defects, the photo registry).
   */
  getPhotosBySection: () => { key: string; uris: string[] }[];
  /** A photo's file was replaced (marked up): the new file takes the old one's place and number everywhere, and the old file is deleted. */
  replacePhoto: (oldUri: string, newUri: string) => void;
  /**
   * Start a new inspection. The one open now is kept, as it is, in the list of unfinished inspections (services/drafts.ts) -- never
   * thrown away -- and can be resumed later.
   */
  startNew: () => void;
  /** The open inspection was submitted (sent, or saved to upload later): take it off the unfinished list and start afresh. */
  finishCurrent: () => void;
  /** Saves the open inspection as it is and closes it (it stays on the list): before a newer copy of it is downloaded (Continue). */
  closeCurrent: () => Promise<void>;
  /**
   * Throw away one unfinished inspection (the open one or any other on the list): its answers, and the photo files no other inspection
   * uses. One started on this phone also has its server copy removed (once the background backup has stopped; later if offline).
   */
  discard: (draftId: string) => Promise<void>;
  /** Saves the open inspection now, so the list of unfinished inspections shows its latest changes. */
  flush: () => Promise<void>;
  /** All local photo URIs across sections + damages + the registry (to upload). */
  collectPhotoUris: () => string[];
  /** Same set as `collectPhotoUris`, each tagged with its top-level section key — for uploading into that section's own Egnyte folder. */
  collectPhotoUrisBySection: () => { sectionKey: string; uri: string }[];
  /** The id every photo for this draft is (or should be) uploaded under in Egnyte — the assigned job's existing row id if picked up from the assigned list, else this draft's own generated id. */
  getFolderId: () => string;
  /** Build the submit payload, mapping each local photo URI via `resolve`. */
  buildPayload: (resolve: (uri: string) => string) => SubmitPayload;
  /**
   * The admin-published template a section screen fetched at the start of
   * this draft, pinned for the session. Screens must reuse whatever's here
   * rather than refetching, so an inspection already in progress keeps
   * rendering the version it started with even if admin publishes a newer
   * one mid-session.
   */
  getActiveTemplate: (sectionKey: string) => ActiveTemplate | undefined;
  setActiveTemplate: (sectionKey: string, template: ActiveTemplate) => void;
  /**
   * A section screen's raw, in-progress answer tree -- distinct from
   * `setSection`'s flattened `fields` (which collapses repeating-group
   * instances down to a joined labels string for the report/submit payload
   * and can't be read back into an editable form). Persisted here so
   * navigating away (e.g. back to the hub) and returning to the same
   * section restores exactly what was filled in, not a blank form.
   */
  getAnswers: (sectionKey: string) => AnswerTree | undefined;
  setAnswers: (sectionKey: string, answers: AnswerTree) => void;
  /**
   * Post-Dilapidation baseline sections (previous inspection's data, read-only
   * reference), fetched once per draft and cached here the same way a
   * section's active template is -- every section screen looks up its own
   * key from this one shared list rather than each re-fetching the whole
   * baseline. `null` until the first fetch completes.
   */
  getBaselineSections: () => BaselineSectionRef[] | null;
  setBaselineSections: (sections: BaselineSectionRef[]) => void;
  /** Open an unfinished inspection (see services/drafts.ts): the one open now is saved first, exactly as it is, and stays on the list. */
  hydrateFromSnapshot: (snapshot: DraftSnapshot) => void;
}

/** Local mirror of services/inspectionApi.ts's BaselineSection -- kept separate to avoid a circular import (that module imports SubmitPayload from this file). */
export interface BaselineSectionRef {
  key: string;
  name: string;
  reportText: string;
  fields: Record<string, unknown>;
  photos: string[];
}

const Ctx = createContext<DraftValue | null>(null);

/** An empty draft, belonging to whoever is signed in. */
function newTop(): DraftTop {
  const ownerId = getCurrentUserId();
  return { inspectionType: 'Dilapidation', propertyType: 'Residential House', draftId: Crypto.randomUUID(), ...(ownerId ? { ownerId } : {}) };
}

export function useInspectionDraft(): DraftValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useInspectionDraft must be used within InspectionDraftProvider');
  return ctx;
}

export function InspectionDraftProvider({ children }: { children: React.ReactNode }) {
  const topRef = useRef<DraftTop>(newTop());
  const sectionsRef = useRef<Record<string, DraftSection>>({});
  const photosRef = useRef<Record<string, string[]>>({});
  const templatesRef = useRef<Record<string, ActiveTemplate>>({});
  const baselineSectionsRef = useRef<BaselineSectionRef[] | null>(null);
  const answersRef = useRef<Record<string, AnswerTree>>({});

  // Debounced auto-save: every mutation schedules a snapshot write a moment
  // later (coalescing rapid-fire changes, e.g. typing) rather than hitting
  // AsyncStorage on every keystroke. This is what makes a force-quit or
  // crash mid-inspection resumable instead of losing everything, since the
  // rest of this draft otherwise lives only in these refs.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapshotNow = useCallback((): DraftSnapshot => ({
    top: topRef.current,
    sections: sectionsRef.current,
    photos: photosRef.current,
    answers: answersRef.current,
    templates: templatesRef.current,
    ...snapshotPhotoNumbers(),
  }), []);
  // Saves the open draft now (not waiting for the debounce). The snapshot is taken at once, so switching to another draft straight after
  // still saves this one exactly as it was; the writes themselves are queued in order (services/drafts.ts).
  const persistNow = useCallback((): Promise<void> => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const snapshot = snapshotNow();
    return saveDraft(snapshot).catch(() => undefined);
  }, [snapshotNow]);
  const schedulePersist = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void persistNow(), 800);
  }, [persistNow]);

  // Timers stop while the app is in the background, and the system may close it there: save what is still waiting before that happens.
  // The sections still waiting for the server are sent at once too (services/liveSync.ts): text first, so it is quick.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'background') return;
      if (saveTimer.current) void persistNow();
      sendNow();
    });
    return () => sub.remove();
  }, [persistNow]);

  // Photos start going to the server as soon as they are in the form (services/syncManager.ts, "Photo backup"): shortly after the answers stop
  // changing, tell the backup which photos this section now holds.
  const backupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backupKeys = useRef(new Set<string>());
  const scanForBackup = useCallback((keys?: string[]) => {
    const job = answersRef.current['job-info']?.jobNumber;
    const jobNo = typeof job === 'string' && job.trim() ? job.trim() : undefined;
    for (const key of keys ?? Object.keys(answersRef.current)) noteSectionAnswers(key, answersRef.current[key], topRef.current.draftId, jobNo);
  }, []);

  const setTop = useCallback((patch: Partial<DraftTop>) => {
    topRef.current = { ...topRef.current, ...patch };
    schedulePersist();
  }, [schedulePersist]);

  const getTop = useCallback(() => topRef.current, []);

  const setSection = useCallback((section: DraftSection) => {
    sectionsRef.current = { ...sectionsRef.current, [section.key]: section };
    schedulePersist();
    scheduleSectionSync(section.key); // the server keeps a copy while the inspector works (services/liveSync.ts)
  }, [schedulePersist]);

  const getSection = useCallback((key: string) => sectionsRef.current[key], []);

  const getAllSections = useCallback(() => Object.values(sectionsRef.current), []);

  const addPhoto = useCallback((sectionKey: string, uri: string) => {
    const cur = photosRef.current[sectionKey] ?? [];
    photosRef.current = { ...photosRef.current, [sectionKey]: [...cur, uri] };
    schedulePersist();
  }, [schedulePersist]);

  // Swaps photo files for another (or for nothing) in the photo list and the saved sections, then drops the old files -- once the draft
  // without them is saved, so a draft on the phone never points at a file that is gone.
  const swapPhotos = useCallback((swaps: Map<string, string | null>) => {
    const swap = (uris: string[]) => uris.flatMap((u) => (swaps.has(u) ? swaps.get(u) ?? [] : u));
    photosRef.current = Object.fromEntries(Object.entries(photosRef.current).map(([k, uris]) => [k, swap(uris)]));
    sectionsRef.current = Object.fromEntries(
      Object.entries(sectionsRef.current).map(([k, s]) => [
        k,
        { ...s, ...(s.photos ? { photos: swap(s.photos) } : {}), ...(s.damages ? { damages: s.damages.map((d) => (d.photos ? { ...d, photos: swap(d.photos) } : d)) } : {}) },
      ]),
    );
    for (const uri of swaps.keys()) forgetPhotoNumber(uri);
    void persistNow().then(() => {
      for (const uri of swaps.keys()) void forgetRemovedPhoto(uri);
    });
  }, [persistNow]);

  const removePhotos = useCallback((uris: string[]) => {
    if (uris.length === 0) return;
    // Already uploaded: the server is told with the next save (DraftTop.deletedPhotos). Recorded before the swap, which saves the draft.
    const uploaded = uris.map((u) => uploadedUrl(u)).filter((u): u is string => !!u);
    if (uploaded.length) topRef.current = { ...topRef.current, deletedPhotos: [...new Set([...(topRef.current.deletedPhotos ?? []), ...uploaded])] };
    swapPhotos(new Map(uris.map((u) => [u, null])));
    recordEvent('photo.removed', { inspectionId: topRef.current.assignmentId ?? topRef.current.draftId, message: `${uris.length} photo(s) removed from the inspection`, metadata: { count: uris.length } });
  }, [swapPhotos]);

  const replacePhoto = useCallback((oldUri: string, newUri: string) => {
    transferPhotoNumber(oldUri, newUri);
    swapPhotos(new Map([[oldUri, newUri]]));
  }, [swapPhotos]);

  // An empty draft in memory, and nothing of the last one left in the per-inspection state (photo numbers, background backup, photo backup).
  const fresh = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (backupTimer.current) clearTimeout(backupTimer.current);
    backupKeys.current.clear();
    topRef.current = newTop();
    sectionsRef.current = {};
    photosRef.current = {};
    templatesRef.current = {};
    answersRef.current = {};
    baselineSectionsRef.current = null;
    resetPhotoNumbers();
    resetLiveSync();
    resetPhotoBackup();
  }, []);

  const startNew = useCallback(() => {
    void persistNow(); // kept on the list (an untouched draft is not saved)
    void noteSwitchingTo(''); // the inspection open now is left (services/inspectionExit.ts)
    fresh();
    void setActiveDraftId(null);
  }, [persistNow, fresh]);

  const closeCurrent = useCallback(async () => {
    await persistNow();
    fresh();
    await setActiveDraftId(null);
  }, [persistNow, fresh]);

  const finishCurrent = useCallback(() => {
    const id = topRef.current.draftId;
    fresh();
    forgetDraft(id); // the submission sends the whole inspection: its sections need not be sent one by one any more
    // Its photo files stay: the submission (or its place in the upload queue) still needs them, and removes them once they are sent.
    void removeDraft(id, { deletePhotos: false }).catch(() => undefined);
  }, [fresh]);

  const discard = useCallback(async (draftId: string) => {
    const open = topRef.current.draftId === draftId;
    const inMemory = open ? snapshotNow() : null;
    if (open) fresh();
    const snapshot = (await loadDraft(draftId)) ?? inMemory;
    // Nothing more may reach the server for it before the server is asked to remove it.
    forgetDraft(draftId);
    await liveSyncIdle();
    await removeDraft(draftId, { deletePhotos: true });
    recordEvent('draft.discarded', { inspectionId: draftId, message: 'Unfinished inspection discarded on the phone' });
    // An older copy than the server's (carried on on another device) is removed from this phone only: the newer work stays on the server.
    const held = await heldCopy(draftId);
    await releaseHeld(draftId);
    if (startedOnPhone(snapshot) && !held) {
      // Says which copy is discarded: the server keeps a newer one saved on another device since.
      await queueServerDiscard(draftId, snapshot?.top.ownerId, await knownSaveNumber(draftId));
      void processServerDiscards();
    }
  }, [snapshotNow, fresh]);

  const hydrateFromSnapshot = useCallback((snapshot: DraftSnapshot) => {
    // Already open: the copy in memory is the newest (the saved one can be a moment behind), so carry on with it.
    if (topRef.current.draftId === snapshot.top.draftId) {
      void persistNow();
      return;
    }
    // The draft open now is saved as it is first (it stays on the list), and nothing of it carries over to the one being opened.
    void noteSwitchingTo(snapshot.top.draftId);
    void persistNow();
    fresh();
    // One downloaded onto the phone (returned to the inspector, an assigned job) is not tagged yet: it is the signed-in inspector's.
    topRef.current = snapshot.top.ownerId || !getCurrentUserId() ? snapshot.top : { ...snapshot.top, ownerId: getCurrentUserId()! };
    sectionsRef.current = snapshot.sections;
    photosRef.current = snapshot.photos;
    answersRef.current = snapshot.answers;
    templatesRef.current = snapshot.templates;
    restorePhotoNumbers(snapshot.photoNumbers, snapshot.photoSeq);
    void setActiveDraftId(snapshot.top.draftId);
    setTimeout(() => scanForBackup(), 0); // a resumed draft carries on sending the photos that were still waiting
    recordEvent('draft.resumed', { inspectionId: snapshot.top.draftId, message: 'Unfinished inspection reopened on the phone' });
  }, [scanForBackup, persistNow, fresh]);

  // A photo taken while Android had closed the app (services/pendingCapture.ts): once, at the start, put it in the question it was for.
  useEffect(() => {
    void recoverInterruptedCapture({
      openDraft: (id) => (topRef.current.draftId === id ? snapshotNow() : null),
      putBack: (snapshot) => {
        photosRef.current = snapshot.photos;
        answersRef.current = snapshot.answers;
        restorePhotoNumbers(snapshot.photoNumbers, snapshot.photoSeq);
        return persistNow();
      },
    }).then((found) => {
      if (found) Alert.alert('Photo recovered', found);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getActiveTemplate = useCallback(
    (sectionKey: string) => templatesRef.current[sectionKey],
    [],
  );

  const setActiveTemplate = useCallback((sectionKey: string, template: ActiveTemplate) => {
    templatesRef.current = { ...templatesRef.current, [sectionKey]: template };
    schedulePersist();
  }, [schedulePersist]);

  const getBaselineSections = useCallback(() => baselineSectionsRef.current, []);
  const setBaselineSections = useCallback((sections: BaselineSectionRef[]) => {
    baselineSectionsRef.current = sections;
  }, []);

  const getAnswers = useCallback(
    (sectionKey: string) => answersRef.current[sectionKey],
    [],
  );

  const setAnswers = useCallback((sectionKey: string, answers: AnswerTree) => {
    answersRef.current = { ...answersRef.current, [sectionKey]: answers };
    schedulePersist();
    backupKeys.current.add(sectionKey);
    if (backupTimer.current) clearTimeout(backupTimer.current);
    backupTimer.current = setTimeout(() => {
      const keys = [...backupKeys.current];
      backupKeys.current.clear();
      // The job number may have just been entered: look at every section again then, so photos waiting on it start.
      scanForBackup(keys.includes('job-info') ? undefined : keys);
    }, 1200);
  }, [schedulePersist, scanForBackup]);

  const getPhotosBySection = useCallback((): { key: string; uris: string[] }[] => {
    const out = new Map<string, string[]>();
    const add = (key: string, uri: string) => {
      if (!uri.startsWith('file:')) return;
      const top = key.split(':')[0] ?? key;
      const list = out.get(top) ?? [];
      if (!list.includes(uri)) list.push(uri);
      out.set(top, list);
    };
    for (const [key, tree] of Object.entries(answersRef.current)) photoFilesIn(tree).forEach((u) => add(key, u));
    Object.entries(photosRef.current).forEach(([key, arr]) => arr.forEach((u) => add(key, u)));
    Object.values(sectionsRef.current).forEach((s) => {
      (s.photos ?? []).forEach((u) => add(s.key, u));
      (s.damages ?? []).forEach((d) => (d.photos ?? []).forEach((u) => add(s.key, u)));
    });
    return [...out].map(([key, uris]) => ({ key, uris }));
  }, []);

  const deletePhotos = useCallback((uris: string[]) => {
    if (uris.length === 0) return;
    const gone = new Set(uris);
    const changed = new Set<string>();
    for (const [key, tree] of Object.entries(answersRef.current)) {
      const next = withoutPhotoFiles(tree, gone);
      if (next !== tree) { setAnswers(key, next); changed.add(key); }
    }
    for (const [key, s] of Object.entries(sectionsRef.current)) {
      if ([...(s.photos ?? []), ...(s.damages ?? []).flatMap((d) => d.photos ?? [])].some((u) => gone.has(u))) changed.add(key);
    }
    const uploaded = uris.some((u) => !!uploadedUrl(u));
    removePhotos(uris);
    // Deleted here, outside any section, so no section save follows by itself: the sections that held it are sent again now, with the
    // deleted photos' server links (item 11: the office copy is deleted too). Offline, they wait like any other save.
    const saved = [...changed].filter((k) => sectionsRef.current[k]);
    const first = Object.keys(sectionsRef.current)[0];
    for (const key of saved.length ? saved : uploaded && first ? [first] : []) scheduleSectionSync(key);
  }, [setAnswers, removePhotos]);

  const collectPhotoUris = useCallback((): string[] => {
    const uris = new Set<string>();
    Object.values(photosRef.current).forEach((arr) => arr.forEach((u) => uris.add(u)));
    Object.values(sectionsRef.current).forEach((s) => {
      (s.photos ?? []).forEach((u) => uris.add(u));
      (s.damages ?? []).forEach((d) => (d.photos ?? []).forEach((u) => uris.add(u)));
    });
    return [...uris].filter((u) => u.startsWith('file:'));
  }, []);

  const collectPhotoUrisBySection = useCallback((): { sectionKey: string; uri: string }[] => {
    const seen = new Set<string>();
    const out: { sectionKey: string; uri: string }[] = [];
    const add = (sectionKey: string, uri: string) => {
      if (!uri.startsWith('file:') || seen.has(uri)) return;
      seen.add(uri);
      // photosRef is keyed by the field's full nesting path (e.g.
      // "driveway:0:photos" for a damage-list instance's photos) — the
      // Egnyte folder groups by the top-level section only.
      out.push({ sectionKey: sectionKey.split(':')[0] ?? sectionKey, uri });
    };
    Object.entries(photosRef.current).forEach(([key, arr]) => arr.forEach((u) => add(key, u)));
    Object.values(sectionsRef.current).forEach((s) => {
      (s.photos ?? []).forEach((u) => add(s.key, u));
      (s.damages ?? []).forEach((d) => (d.photos ?? []).forEach((u) => add(s.key, u)));
    });
    return out;
  }, []);

  const getFolderId = useCallback((): string => topRef.current.assignmentId ?? topRef.current.draftId, []);

  const buildPayload = useCallback(
    (resolve: (uri: string) => string): SubmitPayload => buildPayloadFromSnapshot(snapshotNow(), resolve),
    [snapshotNow],
  );

  // Force re-render is unnecessary — writers use refs, the reader (submit) pulls
  // current values on demand. Keep a stable value object.
  const value = useMemo<DraftValue>(
    () => ({
      setTop,
      getTop,
      setSection,
      getSection,
      getAllSections,
      addPhoto,
      removePhotos,
      deletePhotos,
      getPhotosBySection,
      replacePhoto,
      startNew,
      finishCurrent,
      closeCurrent,
      discard,
      flush: persistNow,
      collectPhotoUris,
      collectPhotoUrisBySection,
      getFolderId,
      buildPayload,
      getActiveTemplate,
      setActiveTemplate,
      getAnswers,
      setAnswers,
      getBaselineSections,
      setBaselineSections,
      hydrateFromSnapshot,
    }),
    [
      setTop,
      getTop,
      setSection,
      getSection,
      getAllSections,
      addPhoto,
      removePhotos,
      deletePhotos,
      getPhotosBySection,
      replacePhoto,
      startNew,
      finishCurrent,
      closeCurrent,
      discard,
      persistNow,
      collectPhotoUris,
      collectPhotoUrisBySection,
      getFolderId,
      buildPayload,
      getActiveTemplate,
      setActiveTemplate,
      getAnswers,
      setAnswers,
      getBaselineSections,
      setBaselineSections,
      hydrateFromSnapshot,
    ],
  );

  // The background saver (services/liveSync.ts) reads the draft through these.
  useEffect(() => {
    attachDraft({ snapshot: snapshotNow });
    initLiveSync();
    initSubmitAfterSync(); // submits kept on the phone until everything was on the server carry on (services/submitAfterSync.ts)
    // Where the inspector leaves an inspection (services/inspectionExit.ts) reads the open one through this.
    attachOpenInspection(() => {
      const top = topRef.current;
      const job = answersRef.current['job-info'] as Record<string, unknown> | undefined;
      return top.draftId ? { draftId: top.draftId, inspectionId: top.assignmentId ?? top.draftId, jobNo: typeof job?.jobNumber === 'string' && job.jobNumber ? job.jobNumber : undefined } : null;
    });
    void initInspectionExit();
    return () => attachDraft(null);
  }, [snapshotNow]);

  // Another inspector signs in (or the one signed in signs out): the open inspection is saved as it is, stays on the phone under its own
  // inspector, and the form starts empty. A draft not yet tagged belongs to the inspector who was signed in while it was filled.
  const userRef = useRef<string | null>(getCurrentUserId());
  useEffect(() => subscribeCurrentUser((next) => {
    const prev = userRef.current;
    userRef.current = next;
    if (!topRef.current.ownerId && (prev ?? next)) topRef.current = { ...topRef.current, ownerId: (prev ?? next)! };
    if (topRef.current.ownerId === next) return;
    void persistNow();
    fresh();
    void setActiveDraftId(null);
  }), [persistNow, fresh]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
