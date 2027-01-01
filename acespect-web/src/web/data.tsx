import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, clearSession, getStoredUser, getToken, type AuthUser, type PhotoEditSpec, type PhotoPrintSize } from "./api";
import type { Inspection, SectionReviewStatus, User } from "./mockData";
import type { OfficeDetails, OfficeKind } from "./officeJobs";
import { postDilapApi } from "./postDilapApi";
import { preparingLine } from "./preparing";
import { composePhoneSections, saveComposedSections } from "./recomposeText";
import { isOffice } from "./roles";

interface AppData {
  currentUser: AuthUser | null;
  loading: boolean;
  inspections: Inspection[];
  /** Admins: the post-dilapidations not sent to an inspector yet, as lines of the Inspections list (preparing.ts). Empty for everyone else. */
  preparing: Inspection[];
  reloadPreparing: () => Promise<void>;
  users: User[];
  getInspectionById: (id: string) => Inspection | undefined;
  /** Fetches the complete inspection (answers, photos, damages) when only its light list row is held. Safe to call repeatedly. */
  loadInspectionDetail: (id: string) => Promise<void>;
  /** Ids whose full inspection could not be fetched (not found / not allowed), so a page can stop waiting. */
  detailFailed: ReadonlySet<string>;
  getInspectionsByInspector: (inspectorId: string) => Inspection[];
  getUser: (id: string) => User | undefined;
  /** Admin-only: edit another user's profile (name/phone/region/license). Refreshes `users` on success. */
  /** Fetch the user list again (after Admin -> Users changes someone). */
  reloadUsers: () => Promise<void>;
  patchUser: (
    id: string,
    patch: { name?: string; phone?: string | null; region?: string | null; licenseNumber?: string | null },
  ) => Promise<void>;
  /** Admin-only: permanently delete an inspector or reviewer account. Removes them from `users` on success. */
  removeUser: (id: string) => Promise<void>;
  login: (email: string, password: string) => Promise<AuthUser>;
  /** Finish a sign-in that needed a second step (MFA, invitation, single sign-on) and load the data. */
  completeSignIn: (user: AuthUser) => Promise<void>;
  logout: () => void;
  refresh: () => Promise<void>;
  patchSection: (
    inspectionId: string,
    sectionId: string,
    patch: {
      reviewStatus?: SectionReviewStatus;
      reviewComment?: string;
      reportText?: string;
      fields?: Record<string, unknown>;
      excludedPhotoUrls?: string[];
      photos?: string[];
      photoMeta?: Record<string, { size: PhotoPrintSize }>;
      textEdits?: import("./textEdits").TextEdits;
      replaceDamagePhotos?: boolean;
      answers?: Record<string, unknown>;
      damages?: { type: string; location: string; direction: string; widthMm: number; lengthMm: number; notes: string; photos?: string[] }[];
    },
  ) => Promise<void>;
  /** The review portal's photo tools: each changes the server's copy of the section, then reloads the inspection. `edit` / `revert` return the photo's new link. */
  editSectionPhoto: (inspectionId: string, sectionId: string, url: string, edit: PhotoEditSpec) => Promise<string>;
  revertSectionPhoto: (inspectionId: string, sectionId: string, url: string) => Promise<string>;
  replaceSectionPhoto: (inspectionId: string, sectionId: string, url: string, withUrl: string) => Promise<string>;
  /** Deletes photos from the whole inspection, and puts deleted ones back (deletedPhotos.ts); `inspection` is as it is after that. */
  deletePhotos: (inspectionId: string, urls: string[], reason?: string) => Promise<Awaited<ReturnType<typeof api.deletePhotos>>>;
  restorePhotos: (inspectionId: string, ids: string[]) => Promise<Awaited<ReturnType<typeof api.restorePhotos>> & { inspection: Inspection }>;
  /** Same idea as patchSection, one level down -- a damage record's own photo-exclusion list. */
  patchDamage: (
    inspectionId: string,
    damageId: string,
    patch: { excludedPhotoUrls?: string[]; photos?: string[] },
  ) => Promise<void>;
  patchInspection: (id: string, patch: { status?: Inspection["status"]; notes?: string }) => Promise<void>;
  /** One of the report's headings for this inspection (item 13): `text` null = back to the template's. */
  setSectionHeading: (inspectionId: string, slot: string, template: string, text: string | null) => Promise<void>;
  /** Fetches one inspection again (in full) without changing it -- after an action that changed it on the server. */
  reloadInspection: (id: string) => Promise<unknown>;
  /** Inspector's own draft save -- replaces the section set. Refreshes the inspection on success. */
  saveInspectionDraft: (id: string, patch: Parameters<typeof api.updateInspectionDraft>[1]) => Promise<void>;
  /** Sends a draft for review -- one-way. Refreshes the inspection on success. */
  finalizeInspection: (id: string) => Promise<void>;
  /** Inspector starts a brand-new draft from the web. Refreshes `inspections` and returns the new id. */
  createInspection: (input: Parameters<typeof api.createInspection>[0]) => Promise<string>;
  /** Admins, "New inspection" (officeJobs.ts): make one and send it to its inspector, change it, cancel it. The list follows. */
  createOfficeJob: (input: OfficeKind & OfficeDetails) => Promise<Inspection>;
  changeOfficeJob: (...args: Parameters<typeof api.changeOfficeJob>) => ReturnType<typeof api.changeOfficeJob>;
  cancelOfficeJob: (id: string) => Promise<void>;
}

const Ctx = createContext<AppData | null>(null);

/** Newest first, the order the server lists them in. */
const byDateDesc = (a: Inspection, b: Inspection) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1);

/** Every this-often the whole light list is fetched again (not only what changed), so nothing can stay out of step for long. */
const FULL_RELOAD_MS = 10 * 60_000;

export function useAppData(): AppData {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAppData must be used within AppDataProvider");
  return ctx;
}

/**
 * The inspection a page needs in full. The list holds light rows (no answers or photos); this asks for the real thing the first time one is
 * opened. `inspection` is undefined while that is on its way (`loadingDetail`), so a page can show "Loading" instead of an empty form.
 */
export function useInspectionDetail(id: string | undefined): { inspection: Inspection | undefined; loadingDetail: boolean } {
  const { getInspectionById, loadInspectionDetail, detailFailed } = useAppData();
  const found = id ? getInspectionById(id) : undefined;
  const needs = !!id && !!found && found.detail === false && !detailFailed.has(id);
  useEffect(() => {
    if (id && needs) void loadInspectionDetail(id);
  }, [id, needs, loadInspectionDetail]);
  return { inspection: found && found.detail === false ? undefined : found, loadingDetail: needs };
}

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(getStoredUser());
  const [inspections, setInspections] = useState<Inspection[]>([]);
  const [preparing, setPreparing] = useState<Inspection[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [detailFailed, setDetailFailed] = useState<ReadonlySet<string>>(new Set());
  // What the server said the time was at the last successful list, and when the whole list was last fetched.
  const lastSync = useRef<string | null>(null);
  const lastFull = useRef(0);
  const inspectionsRef = useRef<Inspection[]>([]);
  inspectionsRef.current = inspections;
  const listRun = useRef<Promise<void> | null>(null);
  const detailRuns = useRef(new Map<string, Promise<void>>());
  // When each inspection's full detail was last fetched: its photo links are signed and expire, so old ones are fetched again (see below).
  const detailAt = useRef(new Map<string, number>());

  /**
   * The inspection list used to be one download of every inspection with every answer and photo link (90 MB at 1,500 inspections), repeated
   * every time the tab regained focus. Now: the light list, a page at a time, the first time; afterwards only what changed since.
   * Whatever is already shown stays if a request fails.
   */
  const loadInspections = useCallback(async (forceFull: boolean) => {
    const full = forceFull || !lastSync.current || Date.now() - lastFull.current > FULL_RELOAD_MS;
    const since = full ? undefined : new Date(Date.parse(lastSync.current!) - 5000).toISOString();
    const rows: Inspection[] = [];
    let cursor: string | undefined;
    let serverTime: string | undefined;
    for (let page = 0; page < 200; page++) {
      const r = await api.getInspectionsSummary({ since, cursor });
      rows.push(...r.inspections);
      serverTime = r.serverTime;
      cursor = r.nextCursor;
      if (!cursor) break;
    }
    // Rows we already hold in full are kept while they are unchanged; a changed one is fetched again below.
    const held = new Map(inspectionsRef.current.map((i) => [i.id, i]));
    const refetch: string[] = [];
    const merged = rows.map((row) => {
      const have = held.get(row.id);
      if (have && have.detail !== false) {
        if (have.updatedAt && have.updatedAt === row.updatedAt) return have;
        if (row.detail === false) refetch.push(row.id);
        else return row; // an older server sent it in full already
        return have;
      }
      return row;
    });
    setInspections((prev) => {
      if (full) return merged.sort(byDateDesc);
      const byId = new Map(prev.map((i) => [i.id, i]));
      for (const m of merged) byId.set(m.id, m);
      return [...byId.values()].sort(byDateDesc);
    });
    if (serverTime) {
      lastSync.current = serverTime;
      if (full) lastFull.current = Date.now();
    } else {
      lastSync.current = null; // an older server: no delta support, so always take the whole list
    }
    await Promise.all(
      refetch.map((id) =>
        api
          .getInspection(id)
          .then((fresh) => {
            detailAt.current.set(id, Date.now());
            setInspections((prev) => prev.map((i) => (i.id === id ? fresh : i)));
          })
          .catch(() => undefined),
      ),
    );
  }, []);

  const loadData = useCallback(async (forceFull = false) => {
    // A load that fails (the server refusing with 429 or 401, a restart, a network blip) must leave what is already on screen alone:
    // this runs every time the tab regains focus, and replacing the lists with empty ones made the whole app go blank
    // ("Inspection not found") until the next successful load. The only failure that really means "empty" is a 403 on the users list
    // (inspectors may not list users).
    // Two overlapping triggers (focus and visibility change fire together) share one run.
    if (!listRun.current) {
      listRun.current = loadInspections(forceFull)
        .catch(() => undefined)
        .finally(() => { listRun.current = null; });
    }
    const [, us] = await Promise.all([
      listRun.current,
      api.getUsers().catch((e: { status?: number }): User[] | null => (e?.status === 403 ? [] : null)),
    ]);
    if (us) setUsers(us);
  }, [loadInspections]);

  /** What is being prepared: the office only (nobody else is asked for it, or told of it). What is shown stays if the request fails. */
  const loadPreparing = useCallback(async (role: string | undefined) => {
    if (!isOffice(role)) return setPreparing((shown) => (shown.length ? [] : shown));
    await postDilapApi.preparing().then((rows) => setPreparing(rows.map(preparingLine)), () => undefined);
  }, []);
  const role = currentUser?.role;
  const reloadPreparing = useCallback(() => loadPreparing(role), [loadPreparing, role]);
  // While a prior report is being read, look again every few seconds: its line then says that it waits to be checked.
  const reading = preparing.some((p) => p.preparing === "processing");
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") void reloadPreparing(); }, 4000);
    return () => clearInterval(t);
  }, [reading, reloadPreparing]);

  // On mount: if a token exists, validate it and load data.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!getToken()) {
        setLoading(false);
        return;
      }
      try {
        const u = await api.me();
        if (cancelled) return;
        setCurrentUser(u);
        await Promise.all([loadData(true), loadPreparing(u.role)]);
      } catch {
        clearSession();
        setCurrentUser(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadData, loadPreparing]);

  // Inspections are submitted from the mobile app, so a tab left open on the
  // web dashboard never sees new/updated rows until something refetches. Do
  // that when the tab regains focus (e.g. switching back from checking a
  // phone) rather than requiring a manual page reload.
  useEffect(() => {
    if (!currentUser) return;
    const onFocus = () => {
      if (document.visibilityState !== "visible") return;
      void loadData();
      void loadPreparing(currentUser.role);
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [currentUser, loadData, loadPreparing]);

  const login = useCallback(
    async (email: string, password: string) => {
      const u = await api.login(email, password);
      setCurrentUser(u);
      setLoading(true);
      await Promise.all([loadData(true), loadPreparing(u.role)]);
      setLoading(false);
      return u;
    },
    [loadData, loadPreparing],
  );

  const completeSignIn = useCallback(
    async (u: AuthUser) => {
      setCurrentUser(u);
      setLoading(true);
      await Promise.all([loadData(true), loadPreparing(u.role)]);
      setLoading(false);
    },
    [loadData, loadPreparing],
  );

  const logout = useCallback(() => {
    clearSession();
    setCurrentUser(null);
    setInspections([]);
    setPreparing([]);
    setUsers([]);
    lastSync.current = null;
    lastFull.current = 0;
    setDetailFailed(new Set());
  }, []);

  const refresh = useCallback(async () => {
    await Promise.all([loadData(true), reloadPreparing()]);
  }, [loadData, reloadPreparing]);

  /** One inspection in full. A section that came from the phone with its raw "Question?: answer" wording is composed into sentences (and saved). */
  const fetchInspectionDetail = useCallback(async (id: string): Promise<Inspection> => {
    const fresh = await api.getInspection(id);
    detailAt.current.set(id, Date.now());
    const { inspection, changed } = await composePhoneSections(fresh);
    if (changed.length) void saveComposedSections(fresh, changed);
    return inspection;
  }, []);

  const loadInspectionDetail = useCallback(async (id: string) => {
    const running = detailRuns.current.get(id);
    if (running) return running;
    const run = fetchInspectionDetail(id)
      .then((fresh) => {
        setInspections((prev) => (prev.some((i) => i.id === id) ? prev.map((i) => (i.id === id ? fresh : i)) : [fresh, ...prev]));
      })
      .catch(() => {
        setDetailFailed((prev) => new Set(prev).add(id));
      })
      .finally(() => { detailRuns.current.delete(id); });
    detailRuns.current.set(id, run);
    return run;
  }, [fetchInspectionDetail]);

  const replaceInspection = useCallback(async (id: string): Promise<Inspection> => {
    const fresh = await fetchInspectionDetail(id);
    setInspections((prev) => prev.map((i) => (i.id === id ? fresh : i)));
    return fresh;
  }, [fetchInspectionDetail]);

  // Photo links in an inspection are signed and last about 15 minutes. An inspection that has been open longer than 10 is fetched again when
  // the tab regains focus, and when a photo fails to load (its link has lapsed), so the photos come back instead of staying broken.
  useEffect(() => {
    if (!currentUser) return;
    let last = 0;
    const refreshStale = () => {
      if (Date.now() - last < 15_000) return;
      last = Date.now();
      const now = Date.now();
      const stale = inspectionsRef.current.filter((i) => i.detail !== false && now - (detailAt.current.get(i.id) ?? 0) > 10 * 60_000);
      for (const i of stale) void replaceInspection(i.id).catch(() => undefined);
    };
    const onPhotoError = (e: Event) => {
      if (e.target instanceof HTMLImageElement && e.target.src.includes("/api/v1/media/")) refreshStale();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshStale();
    };
    window.addEventListener("error", onPhotoError, true);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("error", onPhotoError, true);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [currentUser, replaceInspection]);

  const patchSection = useCallback<AppData["patchSection"]>(
    async (inspectionId, sectionId, patch) => {
      await api.updateSection(sectionId, patch);
      await replaceInspection(inspectionId);
    },
    [replaceInspection],
  );

  const setSectionHeading = useCallback<AppData["setSectionHeading"]>(
    async (inspectionId, slot, template, text) => {
      await api.setSectionHeading(inspectionId, { slot, template, text });
      await replaceInspection(inspectionId);
    },
    [replaceInspection],
  );

  const editSectionPhoto = useCallback<AppData["editSectionPhoto"]>(
    async (inspectionId, sectionId, url, edit) => {
      const { url: next } = await api.editSectionPhoto(sectionId, { url, edit });
      await replaceInspection(inspectionId);
      return next;
    },
    [replaceInspection],
  );
  const revertSectionPhoto = useCallback<AppData["revertSectionPhoto"]>(
    async (inspectionId, sectionId, url) => {
      const { url: next } = await api.revertSectionPhoto(sectionId, url);
      await replaceInspection(inspectionId);
      return next;
    },
    [replaceInspection],
  );
  const replaceSectionPhoto = useCallback<AppData["replaceSectionPhoto"]>(
    async (inspectionId, sectionId, url, withUrl) => {
      const { url: next } = await api.replaceSectionPhoto(sectionId, url, withUrl);
      await replaceInspection(inspectionId);
      return next;
    },
    [replaceInspection],
  );
  const deletePhotos = useCallback<AppData["deletePhotos"]>(
    async (inspectionId, urls, reason) => {
      const done = await api.deletePhotos(inspectionId, urls, reason);
      await replaceInspection(inspectionId);
      return done;
    },
    [replaceInspection],
  );
  const restorePhotos = useCallback<AppData["restorePhotos"]>(
    async (inspectionId, ids) => {
      const done = await api.restorePhotos(inspectionId, ids);
      return { ...done, inspection: await replaceInspection(inspectionId) };
    },
    [replaceInspection],
  );


  const patchDamage = useCallback<AppData["patchDamage"]>(
    async (inspectionId, damageId, patch) => {
      await api.updateDamage(damageId, patch);
      await replaceInspection(inspectionId);
    },
    [replaceInspection],
  );

  const patchInspection = useCallback<AppData["patchInspection"]>(
    async (id, patch) => {
      await api.updateInspection(id, patch);
      await replaceInspection(id);
    },
    [replaceInspection],
  );

  const saveInspectionDraft = useCallback<AppData["saveInspectionDraft"]>(
    async (id, patch) => {
      await api.updateInspectionDraft(id, patch);
      await replaceInspection(id);
    },
    [replaceInspection],
  );

  const finalizeInspection = useCallback<AppData["finalizeInspection"]>(
    async (id) => {
      await api.finalizeInspection(id);
      await replaceInspection(id);
    },
    [replaceInspection],
  );

  const reloadUsers = useCallback<AppData["reloadUsers"]>(async () => {
    setUsers(await api.getUsers());
  }, []);

  const patchUser = useCallback<AppData["patchUser"]>(async (id, patch) => {
    const updated = await api.updateUser(id, patch);
    setUsers((prev) => prev.map((u) => (u.id === id ? updated : u)));
  }, []);

  const removeUser = useCallback<AppData["removeUser"]>(async (id) => {
    await api.deleteUser(id);
    setUsers((prev) => prev.filter((u) => u.id !== id));
  }, []);

  const createInspection = useCallback<AppData["createInspection"]>(
    async (input) => {
      const { inspectionId } = await api.createInspection(input);
      // Brand new, so `replaceInspection`'s map-in-place wouldn't add it --
      // refetch the whole list instead.
      await loadData();
      return inspectionId;
    },
    [loadData],
  );

  /** An inspection as the server just answered with it: put into the list, or in place of the one it was. */
  const putInspection = useCallback((fresh: Inspection): Inspection => {
    detailAt.current.set(fresh.id, Date.now());
    setInspections((prev) => [...prev.filter((i) => i.id !== fresh.id), fresh].sort(byDateDesc));
    return fresh;
  }, []);
  const createOfficeJob = useCallback<AppData["createOfficeJob"]>(async (input) => putInspection(await api.createOfficeJob(input)), [putInspection]);
  const changeOfficeJob = useCallback<AppData["changeOfficeJob"]>(async (id, input) => {
    const changed = await api.changeOfficeJob(id, input);
    return { ...changed, inspection: putInspection(changed.inspection) };
  }, [putInspection]);
  const cancelOfficeJob = useCallback<AppData["cancelOfficeJob"]>(async (id) => {
    await api.cancelOfficeJob(id);
    setInspections((prev) => prev.filter((i) => i.id !== id));
  }, []);

  const value: AppData = {
    currentUser,
    loading,
    inspections,
    preparing,
    reloadPreparing,
    users,
    getInspectionById: (id) => inspections.find((i) => i.id === id),
    loadInspectionDetail,
    detailFailed,
    // Their own, and the ones passed to them with "Send to…" (inspectorId stays the inspector who did it).
    getInspectionsByInspector: (inspectorId) => inspections.filter((i) => i.inspectorId === inspectorId || i.withInspectorId === inspectorId),
    getUser: (id) => users.find((u) => u.id === id),
    patchUser,
    removeUser,
    reloadUsers,
    login,
    completeSignIn,
    logout,
    refresh,
    patchSection,
    editSectionPhoto,
    revertSectionPhoto,
    replaceSectionPhoto,
    deletePhotos,
    restorePhotos,
    patchDamage,
    patchInspection,
    setSectionHeading,
    reloadInspection: replaceInspection,
    createInspection,
    createOfficeJob,
    changeOfficeJob,
    cancelOfficeJob,
    saveInspectionDraft,
    finalizeInspection,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
