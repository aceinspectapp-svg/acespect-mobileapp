import type {
  Inspection,
  Role,
  User,
  InspectionStatus,
  SectionReviewStatus,
  Template,
  TemplateField,
  TemplateSummaryRow,
} from "./mockData";
import type {
  QcClientRow, QcConfigBundle, QcDefect, QcDefectDetail, QcLotRow, QcMasterContractorRow, QcPerson, QcPersonRow,
  QcProjectRow, QcSiteRow, QcTeamMember, QcTradeCategory, QcTradeCompanyRow, FieldData,
} from "./qcTypes";
import type { QcSpecPayload } from "./qcSpec";
import type { OfficeDetails, OfficeKind } from "./officeJobs";
import { homeOf } from "./roles";

/** How a photo prints: the standard grid, or alone on its own row at the page's width. */
export type PhotoPrintSize = "standard" | "large";
/** What the review portal did to a photo: rotated by `rotate` degrees, then cropped to `crop` (fractions of the rotated photo). */
export interface PhotoEditSpec {
  rotate: 0 | 90 | 180 | 270;
  crop?: { x: number; y: number; w: number; h: number };
}
export interface PhotoOptimizeResult {
  checked: number;
  optimized: number;
  alreadyFine: number;
  failed: number;
  bytesBefore: number;
  bytesAfter: number;
  lockedSections: string[];
}
export interface PhotoInfo {
  editedFromId: string | null;
  /** A signed link to the original photo, when this one is an edited copy. */
  originalUrl?: string | null;
  edit: PhotoEditSpec | null;
  addedByReviewer: boolean;
  /** True when a reviewer swapped this photo in for another one ("Revert" puts the old one back). */
  replaced?: boolean;
}

export interface AssignmentOverview {
  reviewers: { id: string; name: string; assigned: number; open: number }[];
  unassigned: number;
  requests: { id: string; inspectionId: string; jobNo: string; address: string; fromReviewerId: string; toReviewerId: string; createdAt: string }[];
}

/** An invitation or reset link from Admin -> Users. `url` is present only when email could not carry it (the admin passes it on). */
export interface UserLink { email: string; mail: string; expiresAt?: string; url?: string }

export const API_BASE =
  (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:4000/api/v1";

/**
 * Resolve a stored photo value against the CURRENT backend host, not
 * whichever one was live when it was uploaded. New uploads store a relative
 * `/api/v1/media/:id` path; older ones may still have an absolute URL baked
 * in from a since-restarted Cloudflare tunnel, which would otherwise 404
 * forever. Either way, take everything from `/api/v1/media/` onward and
 * re-attach it to today's API_BASE origin.
 */
export function resolveMediaUrl(value: string): string {
  const marker = "/api/v1/media/";
  const idx = value.indexOf(marker);
  if (idx === -1) return value;
  const origin = API_BASE.replace(/\/api\/v1\/?$/, "");
  return origin + value.slice(idx);
}

const TOKEN_KEY = "acespect_token";
const USER_KEY = "acespect_user";

export interface QcMembership {
  clientId: string;
  clientName: string;
  role: string;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  /** Roles this person holds in QC clients (empty for the Super Admin and plain Houspect inspectors). */
  memberships?: QcMembership[];
}

const CLIENT_KEY = "acespect_client";
/** The client a multi-client person is working in; sent as X-Client-Id on every request. */
export function getActiveClientId(): string | null {
  try { return localStorage.getItem(CLIENT_KEY); } catch { return null; }
}
export function setActiveClientId(id: string | null) {
  try { if (id) localStorage.setItem(CLIENT_KEY, id); else localStorage.removeItem(CLIENT_KEY); } catch { /* storage unavailable */ }
}

/** Where a signed-in person lands: the QC portal for anyone with a QC role, the admin area for the Super Admin. */
export function homeFor(user: AuthUser): string {
  if (user.role === "admin") return "/admin/dashboard";
  if (user.memberships && user.memberships.length > 0) return "/qc";
  return homeOf(user.role);
}

export function getToken(): string | null {
  return typeof localStorage === "undefined" ? null : localStorage.getItem(TOKEN_KEY);
}
export function getStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}
export function setSession(token: string, user: AuthUser) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}
export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  setActiveClientId(null);
}
export function setRefreshToken(t: string | null) {
  try { if (t) localStorage.setItem("acespect_refresh", t); else localStorage.removeItem("acespect_refresh"); } catch { /* storage unavailable */ }
}

export function mapRole(r: string): Role {
  const x = (r || "").toLowerCase().replace("_", "-");
  return x === "admin" || x === "reviewer" || x === "client-services" ? x : "inspector";
}

export interface ApiError extends Error {
  status?: number;
  /** Stable machine code from the server (e.g. CATEGORY_MISMATCH). */
  code?: string;
  /** Field-level validation messages, keyed by spec field key. */
  details?: Record<string, any>;
}

/** Leave the signed-in area for the sign-in page, with the reason it shows (or, with `redirect: false`, only forget the login). */
function endSession(reason: string, redirect = true): void {
  clearSession();
  setRefreshToken(null);
  if (redirect && typeof window !== "undefined" && window.location.pathname !== "/") window.location.assign("/?reason=" + reason);
}

/**
 * How renewing the login went: "renewed" (a new login is stored, or another tab already stored one), "signed-out" (the server refused the
 * renewal, or there is nothing to renew with: the person has to sign in again) or "unavailable" (the server could not be reached or was
 * busy: try again shortly).
 */
export type RenewOutcome = "renewed" | "signed-out" | "unavailable";

let refreshing: Promise<RenewOutcome> | null = null;
/** Whether a page that asked not to be taken to the sign-in page (the report tab) is the one renewing. */
let renewQuietly = false;
/**
 * Swap the refresh token for a new pair once; every request that hit an expired token waits for the same attempt.
 *
 * A refresh token works once, and every open tab shares one stored copy, so tabs take turns (a browser lock): the one that gets its turn
 * first renews, and the others -- seeing that the stored login is no longer the expired one they used -- simply carry on with it instead of
 * presenting a token that has just been swapped. If the server says the refresh token is no good (a renewal that can never work), the
 * person is signed out to the sign-in page with a message; otherwise the page would stay up with every request failing. A temporary
 * failure (too many requests, a restart) leaves the session alone so the next request can try again.
 */
export function renewSession(usedToken?: string | null, opts: { redirect?: boolean } = {}): Promise<RenewOutcome> {
  if (opts.redirect === false) renewQuietly = true;
  refreshing ??= (async () => {
    const renew = async (): Promise<RenewOutcome> => {
      const current = getToken();
      if (usedToken && current && current !== usedToken) return "renewed"; // another tab already renewed
      const rt = (() => { try { return localStorage.getItem("acespect_refresh"); } catch { return null; } })();
      if (!rt) return "signed-out";
      try {
        const res = await fetch(`${API_BASE}/auth/refresh`, { method: "POST", headers: { "Content-Type": "application/json", "X-App-Client": "web" }, body: JSON.stringify({ refreshToken: rt }) });
        if (res.status === 401 || res.status === 403) {
          const code = (await res.json().catch(() => null))?.error?.code as string | undefined;
          endSession(code === "SESSION_IDLE" ? "SESSION_IDLE" : "SESSION_REVOKED", !renewQuietly);
          return "signed-out";
        }
        if (!res.ok) return "unavailable";
        const r = (await res.json()) as AuthResponse;
        const u = getStoredUser();
        if (u) setSession(r.accessToken, u);
        else localStorage.setItem(TOKEN_KEY, r.accessToken);
        setRefreshToken(r.refreshToken ?? null);
        return "renewed";
      } catch {
        return "unavailable"; // no answer (offline, or the server's front end gave up while it was busy)
      }
    };
    try {
      const locks = typeof navigator !== "undefined" ? (navigator as { locks?: { request: <T>(name: string, cb: () => Promise<T>) => Promise<T> } }).locks : undefined;
      return locks ? await locks.request("acespect-refresh", renew) : await renew();
    } finally {
      setTimeout(() => { refreshing = null; renewQuietly = false; }, 0);
    }
  })();
  return refreshing;
}
async function refreshSession(usedToken?: string | null): Promise<boolean> {
  return (await renewSession(usedToken)) === "renewed";
}

/** Milliseconds until a login (access token) expires, from its own expiry time; 0 when it has expired or cannot be read. */
export function tokenExpiresInMs(token: string | null, now = Date.now()): number {
  if (!token) return 0;
  try {
    const part = token.split(".")[1] ?? "";
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=")));
    return typeof json.exp === "number" ? Math.max(0, json.exp * 1000 - now) : 0;
  } catch {
    return 0;
  }
}

/**
 * Makes sure the stored login is good for at least `minValidMs` more, renewing it first when it is not (or always, with `force`). For a page
 * that waits a long time between requests -- the report tab polls a background job for minutes, past the login's 15 minutes -- so a request
 * never goes out with a login that is about to expire. `redirect: false` keeps the page where it is when the person has to sign in again
 * (it then says so itself).
 */
export async function ensureSession(opts: { minValidMs?: number; force?: boolean; redirect?: boolean } = {}): Promise<"ok" | "signed-out" | "unavailable"> {
  const token = getToken();
  if (!opts.force && token && tokenExpiresInMs(token) > (opts.minValidMs ?? 60_000)) return "ok";
  const outcome = await renewSession(token, { redirect: opts.redirect });
  return outcome === "renewed" ? "ok" : outcome;
}

/** fetch for a signed-in call: if the login has expired it is renewed and the call repeated once. Every call that carries the login should use this. */
export async function fetchWithRefresh(url: string, init: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (res.status !== 401) return res;
  const body = await res.clone().json().catch(() => null);
  const code = body?.error?.code as string | undefined;
  if (code === "SESSION_IDLE" || code === "SESSION_REVOKED" || code === "ACCOUNT_INACTIVE") {
    clearSession();
    if (typeof window !== "undefined" && window.location.pathname !== "/") window.location.assign("/?reason=" + code);
    return res;
  }
  const used = (init.headers as Record<string, string> | undefined)?.Authorization?.replace(/^Bearer\s+/i, "") ?? null;
  if (code !== "TOKEN_EXPIRED" || !(await refreshSession(used))) return res;
  const headers = { ...(init.headers as Record<string, string>), Authorization: `Bearer ${getToken()}` };
  return fetch(url, { ...init, headers });
}

export async function req<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = getToken();
  const client = getActiveClientId();
  // A short "too many requests" (HTTP 429) is waited out and retried (twice at most) instead of failing the action: the server says how long
  // to wait. Longer waits, and sign-in attempts, are reported to the person instead.
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetchWithRefresh(`${API_BASE}${path}`, {
      ...opts,
      headers: {
        "Content-Type": "application/json",
        "X-App-Client": "web",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(client ? { "X-Client-Id": client } : {}),
        ...(opts.headers ?? {}),
      },
    });
    const waitSeconds = Number(res.headers.get("Retry-After"));
    if (res.status === 429 && attempt < 2 && waitSeconds > 0 && waitSeconds <= 20 && !path.startsWith("/auth/login")) {
      await new Promise((r) => setTimeout(r, waitSeconds * 1000));
      continue;
    }
    break;
  }
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    let code: string | undefined;
    let details: Record<string, string[]> | undefined;
    try {
      const body = await res.json();
      message = body?.error?.message ?? message;
      code = body?.error?.code;
      details = body?.error?.details;
    } catch {
      /* non-JSON */
    }
    const err: ApiError = new Error(message);
    err.status = res.status;
    err.code = code;
    err.details = details;
    throw err;
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/** A job of the office as the server takes it: nothing chosen is null, not blank. */
export const officeJobBody = (job: OfficeKind & OfficeDetails) => ({ ...job, stageId: job.stageId || null, date: job.date || null });

/** Multipart variant of req(): the browser sets the boundary, so no Content-Type header. */
export async function reqForm<T>(path: string, form: FormData, method = "POST"): Promise<T> {
  const token = getToken();
  const client = getActiveClientId();
  const res = await fetchWithRefresh(`${API_BASE}${path}`, {
    method,
    body: form,
    headers: { "X-App-Client": "web", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(client ? { "X-Client-Id": client } : {}) },
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    let code: string | undefined;
    let details: Record<string, string[]> | undefined;
    try {
      const body = await res.json();
      message = body?.error?.message ?? message;
      code = body?.error?.code;
      details = body?.error?.details;
    } catch {
      /* non-JSON */
    }
    const err: ApiError = new Error(message);
    err.status = res.status;
    err.code = code;
    err.details = details;
    throw err;
  }
  return res.json() as Promise<T>;
}

/** Build the multipart body the QC action/comment endpoints take: JSON in `payload`, photos as repeated `photos` parts. */
export function qcForm(payload: Record<string, unknown>, files: File[] = []): FormData {
  const form = new FormData();
  form.append("payload", JSON.stringify(payload));
  for (const f of files) form.append("photos", f);
  return form;
}

interface AuthResponse {
  accessToken: string;
  refreshToken?: string;
  user: { id: string; email: string; name: string | null; role: string };
}
export type LoginOutcome =
  | { kind: "ok"; user: AuthUser }
  | { kind: "mfa"; mfaToken: string }
  | { kind: "enroll"; mfaToken: string };

/** Store a successful sign-in, or report which second step the server wants. Memberships decide where the person lands. */
async function finishLogin(r: unknown): Promise<LoginOutcome> {
  const x = r as Partial<AuthResponse> & { mfaRequired?: boolean; mfaEnrollRequired?: boolean; mfaToken?: string };
  if (x.mfaRequired && x.mfaToken) return { kind: "mfa", mfaToken: x.mfaToken };
  if (x.mfaEnrollRequired && x.mfaToken) return { kind: "enroll", mfaToken: x.mfaToken };
  const user: AuthUser = { id: x.user!.id, email: x.user!.email, name: x.user!.name, role: mapRole(x.user!.role) };
  setSession(x.accessToken!, user);
  setRefreshToken(x.refreshToken ?? null);
  const full = await api.me().catch(() => user);
  setSession(x.accessToken!, full);
  return { kind: "ok", user: full };
}


export const api = {
  /** First step of sign-in: either signed in, or a second step (MFA code / MFA enrolment) is needed. */
  async loginStep(email: string, password: string): Promise<LoginOutcome> {
    const r = await req<AuthResponse | { mfaRequired: true; mfaToken: string } | { mfaEnrollRequired: true; mfaToken: string }>(
      "/auth/login",
      { method: "POST", body: JSON.stringify({ email, password }) },
    );
    return finishLogin(r);
  },

  async login(email: string, password: string): Promise<AuthUser> {
    const o = await api.loginStep(email, password);
    if (o.kind !== "ok") throw new Error("This account needs a second sign-in step; use the sign-in page.");
    return o.user;
  },

  auth: {
    verifyMfa: (mfaToken: string, code: string) =>
      req<AuthResponse>("/auth/mfa/verify", { method: "POST", body: JSON.stringify({ mfaToken, code }) }).then(finishLogin),
    startEnrol: (mfaToken: string) =>
      req<{ secret: string; otpauthUri: string }>("/auth/mfa/enroll/start", { method: "POST", body: JSON.stringify({ mfaToken }) }),
    completeEnrol: (mfaToken: string, code: string) =>
      req<AuthResponse & { backupCodes: string[] }>("/auth/mfa/enroll/complete", { method: "POST", body: JSON.stringify({ mfaToken, code }) }).then(async (r) => ({
        outcome: await finishLogin(r), backupCodes: r.backupCodes,
      })),
    sso: (provider: "google" | "microsoft", idToken: string) =>
      req<AuthResponse>(`/auth/sso/${provider}`, { method: "POST", body: JSON.stringify({ idToken }) }).then(finishLogin),
    ssoConfig: () => req<{ microsoft: boolean }>("/auth/sso/config"),
    invitation: (token: string) =>
      req<{ email: string; name: string | null; termsVersion: string; privacyVersion: string }>(`/auth/invitations/${token}`),
    accept: (token: string, password: string, acceptTerms: boolean) =>
      req<AuthResponse | { mfaEnrollRequired: true; mfaToken: string } | { mfaRequired: true; mfaToken: string }>(`/auth/invitations/${token}/accept`, { method: "POST", body: JSON.stringify({ password, acceptTerms }) }).then(finishLogin),
    forgot: (email: string) => req<{ success: boolean }>("/auth/password/forgot", { method: "POST", body: JSON.stringify({ email }) }),
    reset: (token: string, password: string) => req<{ success: boolean }>("/auth/password/reset", { method: "POST", body: JSON.stringify({ token, password }) }),
    changePassword: (currentPassword: string, newPassword: string) =>
      req<{ success: boolean }>("/auth/password/change", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) }),
    setupMfa: () => req<{ secret: string; otpauthUri: string }>("/auth/mfa/setup", { method: "POST" }),
    confirmMfa: (code: string) => req<{ backupCodes: string[] }>("/auth/mfa/confirm", { method: "POST", body: JSON.stringify({ code }) }),
    disableMfa: (password: string) => req<{ success: boolean }>("/auth/mfa/disable", { method: "POST", body: JSON.stringify({ password }) }),
  },

  async me(): Promise<AuthUser> {
    const r = await req<{ user: { id: string; email: string; name: string | null; role: string; mfaEnabled?: boolean }; memberships?: Array<{ clientId: string; clientName: string; role: string }> }>("/auth/me");
    return {
      id: r.user.id, email: r.user.email, name: r.user.name, role: mapRole(r.user.role),
      memberships: (r.memberships ?? []).map((m) => ({ clientId: m.clientId, clientName: m.clientName, role: m.role })),
    };
  },
  mfaEnabled: () => req<{ user: { mfaEnabled?: boolean } }>("/auth/me").then((d) => !!d.user.mfaEnabled),

  getInspections: () => req<{ inspections: Inspection[] }>("/web/inspections").then((d) => d.inspections),
  /** The light list, a page at a time (no answers / photos / damages), or only what changed after `since`. Older servers answer with the full list and no serverTime. */
  getInspectionsSummary: (opts: { since?: string; cursor?: string; limit?: number } = {}) => {
    const q = new URLSearchParams({ view: "summary", limit: String(opts.limit ?? 500) });
    if (opts.since) q.set("since", opts.since);
    if (opts.cursor) q.set("cursor", opts.cursor);
    return req<{ inspections: Inspection[]; nextCursor?: string; serverTime?: string }>(`/web/inspections?${q.toString()}`);
  },
  getInspection: (id: string) => req<{ inspection: Inspection }>(`/web/inspections/${id}`).then((d) => d.inspection),
  getUsers: () => req<{ users: User[] }>("/web/users").then((d) => d.users),

  /** Admin -> Users: add people, change roles, switch accounts off and on, invitations and reset links. */
  users: {
    create: (input: { name: string; email: string; role: Role; phone?: string; region?: string; licenseNumber?: string }) =>
      req<{ user: User; invitation: UserLink }>("/web/users", { method: "POST", body: JSON.stringify(input) }),
    setRole: (id: string, role: Role, reassignToId?: string | null) =>
      req<{ user: User; handedBack: number }>(`/web/users/${id}/role`, { method: "POST", body: JSON.stringify({ role, reassignToId: reassignToId ?? null }) }),
    deactivate: (id: string, body: { reason?: string; reassignToId?: string | null }) =>
      req<{ user: User; handedBack: number }>(`/web/users/${id}/deactivate`, { method: "POST", body: JSON.stringify(body) }),
    reactivate: (id: string) => req<{ user: User; needsInvitation: boolean }>(`/web/users/${id}/reactivate`, { method: "POST" }),
    /** Inspectors only: Houspect and QC, or QC only (the phone then opens straight on QC). Ends their sessions. */
    setHouspectAccess: (id: string, enabled: boolean) =>
      req<{ user: User }>(`/web/users/${id}/houspect-access`, { method: "POST", body: JSON.stringify({ enabled }) }),
    resendInvitation: (id: string) => req<{ invitation: UserLink }>(`/web/users/${id}/invitation`, { method: "POST" }),
    sendReset: (id: string) => req<{ reset: UserLink & { expiresInMinutes: number } }>(`/web/users/${id}/password-reset`, { method: "POST" }),
    cancelInvitation: (id: string) => req<void>(`/web/users/${id}/invitation`, { method: "DELETE" }),
  },

  /** Admin-only: edit another user's profile (name/phone/region/license). */
  updateUser: (
    id: string,
    patch: { name?: string; phone?: string | null; region?: string | null; licenseNumber?: string | null },
  ) => req<{ user: User }>(`/web/users/${id}`, { method: "PATCH", body: JSON.stringify(patch) }).then((d) => d.user),

  /** Admin-only: permanently delete an inspector or reviewer account (refused when they already have records). */
  deleteUser: (id: string) => req<void>(`/admin/users/${id}`, { method: "DELETE" }),

  updateSection: (
    id: string,
    patch: {
      reviewStatus?: SectionReviewStatus;
      reviewComment?: string;
      reportText?: string;
      fields?: Record<string, unknown>;
      excludedPhotoUrls?: string[];
      photos?: string[];
      // How each photo of the section prints ({ "<photo id>": { size: "large" } }); photos with no entry print at the standard size.
      photoMeta?: Record<string, { size: PhotoPrintSize }>;
      textEdits?: import("./textEdits").TextEdits;
      // True when `damages[].photos` is the complete list (the photo panel moved or removed a photo): replace, don't merge.
      replaceDamagePhotos?: boolean;
      // The reviewer's Field Data edit -- see web.schemas.ts's sectionUpdateSchema.
      answers?: Record<string, unknown>;
      damages?: { type: string; location: string; direction: string; widthMm: number; lengthMm: number; notes: string; photos?: string[] }[];
    },
  ) => req<{ section: unknown }>(`/web/sections/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),

  /** Rotate / crop one photo of a section into a new copy; the server points the section at the copy everywhere. `edit` is relative to the ORIGINAL photo. */
  editSectionPhoto: (sectionId: string, body: { url: string; edit: PhotoEditSpec }) =>
    req<{ url: string }>(`/web/sections/${sectionId}/photos/edit`, { method: "POST", body: JSON.stringify(body) }),
  /** Put an edited photo back to its original. */
  revertSectionPhoto: (sectionId: string, url: string) =>
    req<{ url: string }>(`/web/sections/${sectionId}/photos/revert`, { method: "POST", body: JSON.stringify({ url }) }),
  /** Swap a photo for one just uploaded (`withUrl`), everywhere it is used; "Revert" undoes it. */
  replaceSectionPhoto: (sectionId: string, url: string, withUrl: string) =>
    req<{ url: string }>(`/web/sections/${sectionId}/photos/replace`, { method: "POST", body: JSON.stringify({ url, with: withUrl }) }),
  /** Deletes photos from the whole inspection. `photos`: the photographs, for undoing it; `versions`: those and every rotated or cropped copy of them. */
  deletePhotos: (inspectionId: string, urls: string[], reason?: string) =>
    req<{ photos: string[]; versions: string[]; sections: string[] }>(`/web/inspections/${inspectionId}/photos/delete`, { method: "POST", body: JSON.stringify({ urls, ...(reason ? { reason } : {}) }) }),
  /** The deleted photos this person may restore, the latest first. */
  deletedPhotos: (inspectionId: string) => req<{ photos: import("./deletedPhotos").DeletedPhoto[] }>(`/web/inspections/${inspectionId}/photos/deleted`).then((d) => d.photos),
  /** Puts deleted photos back where they were -- or, in the sections of `atEnd` (changed since), among the section's own photos. */
  restorePhotos: (inspectionId: string, ids: string[]) =>
    req<{ photos: string[]; versions: string[]; sections: string[]; atEnd: string[] }>(`/web/inspections/${inspectionId}/photos/restore`, { method: "POST", body: JSON.stringify({ ids }) }),
  /** Bring the photos of an inspection (or one section) to 1024 x 768 and under 200 KB, as new copies; the originals are kept. */
  optimizePhotos: (inspectionId: string, sectionId?: string) =>
    req<PhotoOptimizeResult>(`/web/inspections/${inspectionId}/photos/optimize`, { method: "POST", body: JSON.stringify(sectionId ? { sectionId } : {}) }),
  /** Which of these photos are edited copies (of which original) and which a reviewer added. */
  photoInfo: (ids: string[]) =>
    req<{ photos: Record<string, PhotoInfo> }>(`/web/photos/info`, { method: "POST", body: JSON.stringify({ ids }) }).then((d) => d.photos),

  /** A damage record's own photo-exclusion list -- see updateSection above for the same idea, one level down. */
  updateDamage: (id: string, patch: { excludedPhotoUrls?: string[]; photos?: string[] }) =>
    req<{ damage: unknown }>(`/web/damages/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),

  /** Approve every section of an inspection in one request (the reviewer's "Approve All"). */
  /** Sends the inspection back to its inspector to be corrected, with a reason (the assigned reviewer or an admin). */
  returnToInspector: (id: string, reason: string) =>
    req<{ inspection: Inspection; revisions: { key: string; name: string; comment: string }[] }>(`/web/inspections/${id}/return-to-inspector`, { method: "POST", body: JSON.stringify({ reason }) }),
  /** An admin sends a returned inspection for review in its inspector's place, as the server holds it now. */
  moveToReview: (id: string) => req<{ inspection: Inspection }>(`/web/inspections/${id}/move-to-review`, { method: "POST" }).then((d) => d.inspection),
  /** The office, "New inspection" (officeJobs.ts): made and sent to its inspector; changed or cancelled until they have opened it. */
  createOfficeJob: (input: OfficeKind & OfficeDetails) =>
    req<{ inspection: Inspection }>("/web/inspections", { method: "POST", body: JSON.stringify(officeJobBody(input)) }).then((d) => d.inspection),
  /** `reportFreed`: it had a previous stage's report, and is for another stage now: that report belongs to no job any more. */
  changeOfficeJob: (id: string, input: OfficeKind & OfficeDetails) =>
    req<{ inspection: Inspection; reportFreed?: boolean }>(`/web/inspections/${id}/office-job`, { method: "PATCH", body: JSON.stringify(officeJobBody(input)) }),
  cancelOfficeJob: (id: string) => req<{ cancelled: boolean }>(`/web/inspections/${id}/office-job`, { method: "DELETE" }),
  /** "Send to…": who it can be sent to (active inspectors and reviewers), and sending it with a reason. */
  sendTargets: (id: string) => req<{ targets: import("./components/SendToDialog").SendTarget[] }>(`/web/inspections/${id}/send-targets`).then((d) => d.targets),
  sendTo: (id: string, userId: string, reason: string) =>
    req<{ inspection: Inspection | null; to: import("./components/SendToDialog").SendTarget }>(`/web/inspections/${id}/send-to`, { method: "POST", body: JSON.stringify({ userId, reason }) }),
  /** Returned / sent back for review, with the sections that changed in each round (admins and reviewers). */
  inspectionHistory: (id: string) => req<import("./reviewRound").InspectionHistory>(`/web/inspections/${id}/history`),
  approveAllSections: (id: string) => req<{ inspection: Inspection }>(`/web/inspections/${id}/approve-all`, { method: "POST" }).then((d) => d.inspection),

  /** Re-run the Egnyte folder placement for one inspection (after a failure, or once its job number was corrected). */
  resolveEgnyte: (id: string) => req<{ inspection: Inspection }>(`/web/inspections/${id}/egnyte/resolve`, { method: "POST" }).then((d) => d.inspection),

  /** Per-reviewer counts, the unassigned count and the pending hand-over requests the caller is part of. */
  getAssignments: () => req<AssignmentOverview>("/web/assignments"),
  /** Take an inspection (no reviewerId), or assign it to a reviewer. */
  assignInspection: (id: string, reviewerId?: string) =>
    req<{ inspectionId: string; reviewerId: string; changed: boolean }>(`/web/inspections/${id}/assign`, { method: "POST", body: JSON.stringify(reviewerId ? { reviewerId } : {}) }),
  /** Ask the reviewer who holds an inspection to hand it over. */
  requestTransfer: (id: string) => req<{ request: { id: string } }>(`/web/inspections/${id}/transfer-requests`, { method: "POST" }),
  respondTransfer: (requestId: string, accept: boolean) =>
    req<{ id: string; status: string }>(`/web/transfer-requests/${requestId}/respond`, { method: "POST", body: JSON.stringify({ accept }) }),
  cancelTransfer: (requestId: string) => req<{ id: string; status: string }>(`/web/transfer-requests/${requestId}`, { method: "DELETE" }),

  updateInspection: (id: string, patch: { status?: InspectionStatus; notes?: string; reviewerId?: string | null }) =>
    req<{ inspection: Inspection }>(`/web/inspections/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),

  /** One of the report's headings for this inspection (item 13): `text` null = back to the template's heading. */
  setSectionHeading: (id: string, body: { slot: string; template: string; text: string | null }) =>
    req<{ inspection: Inspection }>(`/web/inspections/${id}/section-headings`, { method: "PATCH", body: JSON.stringify(body) }),

  /**
   * The inspector's own draft-editing endpoint (same one the mobile app and
   * acespect-dashboard use) -- `sections`, when given, replaces the stored
   * set wholesale. Only works while the inspection is still a draft owned
   * by the calling inspector.
   */
  updateInspectionDraft: (
    id: string,
    patch: {
      jobNo?: string;
      address?: string;
      suburb?: string;
      client?: string;
      date?: string;
      notes?: string;
      /** The copy this save is based on (the inspection's saveNumber when it was loaded). */
      baseSaveNumber?: number;
      deviceId?: string;
      sections?: Array<{
        key: string;
        name: string;
        icon: string;
        order: number;
        status: "complete" | "partial" | "pending";
        reportText: string;
        fields: Record<string, unknown>;
        answers?: Record<string, unknown>;
        photos: string[];
        damages: Array<{
          type: string;
          location: string;
          direction: string;
          widthMm: number;
          lengthMm: number;
          notes: string;
          photos: string[];
          order: number;
        }>;
      }>;
    },
  ) => req<{ inspection: unknown }>(`/inspections/${id}`, { method: "PATCH", body: JSON.stringify({ deviceId: "web", ...patch }) }),

  finalizeInspection: (id: string) => req<{ inspection: unknown }>(`/inspections/${id}/finalize`, { method: "POST" }),

  /**
   * Starts a brand-new draft from the web (mobile's own "new inspection"
   * flow never touches the backend until it already has answers to submit,
   * since it works from a local offline DB first -- web has no equivalent,
   * so this creates the draft row immediately, pre-seeded with one empty
   * section per templatable key so InspectorFormEditor has something to
   * show right away). Returns the new inspection's id to navigate to.
   */
  createInspection: (input: {
    inspectionType: string;
    propertyType: string;
    jobNo?: string;
    address?: string;
    suburb?: string;
    client?: string;
    date?: string;
    sections: Array<{
      key: string;
      name: string;
      icon: string;
      order: number;
      status: "complete" | "partial" | "pending";
      reportText: string;
      fields: Record<string, unknown>;
      answers?: Record<string, unknown>;
      photos: string[];
      damages: Array<{
        type: string;
        location: string;
        direction: string;
        widthMm: number;
        lengthMm: number;
        notes: string;
        photos: string[];
        order: number;
      }>;
    }>;
  }) =>
    req<{ inspectionId: string; status: string }>("/inspections/submit", {
      method: "POST",
      // Started on the website: not "Sent from phone", so it can also be continued on the phone.
      body: JSON.stringify({ ...input, deviceId: "web" }),
    }),

  /**
   * Uploads one photo taken on a different device than the one the
   * inspection was started on (e.g. a proper camera) so it lands in the
   * same photo store as everything shot in-app. `sectionKey` groups it
   * under that section for organizational purposes; omit it for an
   * ungrouped upload. Bypasses `req()` -- a multipart body must not carry a
   * JSON Content-Type, and the browser needs to set its own boundary.
   */
  async uploadInspectionPhoto(file: File, inspectionId?: string, sectionKey?: string): Promise<{ id: string; url: string }> {
    const form = new FormData();
    form.append("photo", file);
    if (inspectionId) form.append("inspectionId", inspectionId);
    if (sectionKey) form.append("sectionKey", sectionKey);
    const token = getToken();
    const res = await fetchWithRefresh(`${API_BASE}/inspections/photos`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form,
    });
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        message = (await res.json())?.error?.message ?? message;
      } catch {
        /* non-JSON */
      }
      throw new Error(message);
    }
    // Photo links are signed and expire: show the new photo with the signed link the server sends back. Whatever is saved with it has the
    // signature removed by the server, so the stored link stays the plain one.
    const uploaded = (await res.json()) as { id: string; url: string; signedUrl?: string };
    return { ...uploaded, url: uploaded.signedUrl ?? uploaded.url };
  },

  /**
   * Downloads a section's non-field-bound photos as one zip. The download is not public: this asks the server (signed in) for a short-lived
   * link -- refused unless the person may open the inspection -- and then opens that link, which a plain `<a href>` cannot do.
   */
  downloadSectionPhotos: async (sectionId: string): Promise<void> => {
    const { url } = await req<{ url: string }>(`/inspections/sections/${sectionId}/photos-link`);
    const a = document.createElement("a");
    a.href = new URL(url, new URL(API_BASE, window.location.origin).origin).toString();
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  },

  /** The long-lived "download all original photos" link printed in the report (absolute, so it works from the PDF), and how many photos it holds. */
  getOriginalPhotosLink: async (inspectionId: string): Promise<{ url: string; count: number; expiresAt: string }> => {
    const r = await req<{ url: string; count: number; expiresAt: string }>(`/inspections/${inspectionId}/original-photos-link`);
    return { ...r, url: new URL(r.url, new URL(API_BASE, window.location.origin).origin).toString() };
  },

  getTemplateSummary: (inspectionType: string, propertyType: string) =>
    req<{ summary: TemplateSummaryRow[] }>(
      `/templates/summary?inspectionType=${encodeURIComponent(inspectionType)}&propertyType=${encodeURIComponent(propertyType)}`,
    ).then((d) => d.summary),
  getTemplates: (inspectionType: string, propertyType: string, sectionKey: string) =>
    req<{ templates: Template[] }>(
      `/templates?inspectionType=${encodeURIComponent(inspectionType)}&propertyType=${encodeURIComponent(propertyType)}&sectionKey=${encodeURIComponent(sectionKey)}`,
    ).then((d) => d.templates),
  getTemplate: (id: string) => req<{ template: Template }>(`/templates/${id}`).then((d) => d.template),
  createTemplate: (data: { inspectionType: string; propertyType: string; sectionKey: string; name: string; fields: TemplateField[] }) =>
    req<{ template: Template }>("/templates", { method: "POST", body: JSON.stringify(data) }).then((d) => d.template),
  updateTemplate: (id: string, patch: { name?: string; fields?: TemplateField[] }) =>
    req<{ template: Template }>(`/templates/${id}`, { method: "PATCH", body: JSON.stringify(patch) }).then(
      (d) => d.template,
    ),
  publishTemplate: (id: string) =>
    req<{ template: Template }>(`/templates/${id}/publish`, { method: "POST" }).then((d) => d.template),
  getTemplateAdoption: (inspectionType: string, propertyType: string) =>
    req<{ adoption: TemplateAdoptionRow[] }>(
      `/templates/adoption/${encodeURIComponent(inspectionType)}/${encodeURIComponent(propertyType)}`,
    ).then((d) => d.adoption),

  // ─── QC — requirements-spec admin (see acespect-backend/src/modules/qc) ──
  qc: {
    /** Field definitions for every entity and form; the admin's forms are rendered from this. */
    spec: () => req<QcSpecPayload>("/qc/spec"),
    getConfig: () => req<QcConfigBundle>("/qc/config"),

    clients: {
      list: () => req<{ clients: QcClientRow[] }>("/qc/clients").then((d) => d.clients),
      create: (input: FieldData) =>
        req<{ client: QcClientRow; firstAdmin: QcPersonRow; temporaryPassword?: string }>("/qc/clients", { method: "POST", body: JSON.stringify(input) }),
      update: (id: string, input: FieldData) =>
        req<{ client: QcClientRow }>(`/qc/clients/${id}`, { method: "PATCH", body: JSON.stringify(input) }).then((d) => d.client),
      setStatus: (id: string, status: string, reason?: string) =>
        req<{ client: QcClientRow }>(`/qc/clients/${id}/status`, { method: "POST", body: JSON.stringify({ status, reason }) }).then((d) => d.client),
      remove: (id: string) => req<void>(`/qc/clients/${id}`, { method: "DELETE" }),
    },
    masterContractors: {
      list: (clientId?: string) =>
        req<{ masterContractors: QcMasterContractorRow[] }>(`/qc/master-contractors${clientId ? `?clientId=${clientId}` : ""}`).then((d) => d.masterContractors),
      create: (input: FieldData) => req("/qc/master-contractors", { method: "POST", body: JSON.stringify(input) }),
      update: (id: string, input: FieldData) => req(`/qc/master-contractors/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
      remove: (id: string) => req<void>(`/qc/master-contractors/${id}`, { method: "DELETE" }),
    },
    tradeCompanies: {
      list: () => req<{ tradeCompanies: QcTradeCompanyRow[] }>("/qc/trade-companies").then((d) => d.tradeCompanies),
      create: (input: FieldData) => req("/qc/trade-companies", { method: "POST", body: JSON.stringify(input) }),
      update: (id: string, input: FieldData) => req(`/qc/trade-companies/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
      remove: (id: string) => req<void>(`/qc/trade-companies/${id}`, { method: "DELETE" }),
    },
    tradeCategories: {
      list: () => req<{ tradeCategories: QcTradeCategory[] }>("/qc/trade-categories").then((d) => d.tradeCategories),
      create: (input: FieldData) => req("/qc/trade-categories", { method: "POST", body: JSON.stringify(input) }),
      update: (id: string, input: FieldData) => req(`/qc/trade-categories/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
      remove: (id: string) => req<{ retired: boolean }>(`/qc/trade-categories/${id}`, { method: "DELETE" }),
    },

    projects: {
      list: (clientId?: string) => req<{ projects: QcProjectRow[] }>(`/qc/projects${clientId ? `?clientId=${clientId}` : ""}`).then((d) => d.projects),
      get: (id: string) => req<{ project: QcProjectRow }>(`/qc/projects/${id}`).then((d) => d.project),
      create: (input: FieldData) => req<{ project: QcProjectRow }>("/qc/projects", { method: "POST", body: JSON.stringify(input) }).then((d) => d.project),
      update: (id: string, input: FieldData) =>
        req<{ project: QcProjectRow }>(`/qc/projects/${id}`, { method: "PATCH", body: JSON.stringify(input) }).then((d) => d.project),
      remove: (id: string) => req<void>(`/qc/projects/${id}`, { method: "DELETE" }),
      team: (id: string) => req<{ team: QcTeamMember[] }>(`/qc/projects/${id}/team`).then((d) => d.team),
      addTeamMember: (id: string, input: FieldData) => req<{ warnings?: string[] }>(`/qc/projects/${id}/team`, { method: "POST", body: JSON.stringify(input) }),
      removeTeamMember: (memberId: string, removalReason?: string, reassignToId?: string) =>
        req<void>(`/qc/team/${memberId}`, { method: "DELETE", body: JSON.stringify({ removalReason, reassignToId }) }),
    },
    sites: {
      list: (projectId?: string) => req<{ sites: QcSiteRow[] }>(`/qc/sites${projectId ? `?projectId=${projectId}` : ""}`).then((d) => d.sites),
      create: (input: FieldData) => req("/qc/sites", { method: "POST", body: JSON.stringify(input) }),
      update: (id: string, input: FieldData) => req(`/qc/sites/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
      remove: (id: string) => req<void>(`/qc/sites/${id}`, { method: "DELETE" }),
    },
    lots: {
      list: (filters: { projectId?: string; siteId?: string } = {}) => {
        const params = new URLSearchParams();
        if (filters.projectId) params.set("projectId", filters.projectId);
        if (filters.siteId) params.set("siteId", filters.siteId);
        return req<{ lots: QcLotRow[] }>(`/qc/lots?${params.toString()}`).then((d) => d.lots);
      },
      create: (input: FieldData) => req("/qc/lots", { method: "POST", body: JSON.stringify(input) }),
      update: (id: string, input: FieldData) => req<{ warning?: string | null }>(`/qc/lots/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
      remove: (id: string) => req<void>(`/qc/lots/${id}`, { method: "DELETE" }),
    },

    people: {
      list: (filters: { clientId?: string; role?: string; q?: string } = {}) => {
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
        return req<{ people: QcPersonRow[] }>(`/qc/people?${params.toString()}`).then((d) => d.people);
      },
      create: (input: FieldData) => req<{ person: QcPersonRow; temporaryPassword?: string }>("/qc/people", { method: "POST", body: JSON.stringify(input) }),
      update: (id: string, input: FieldData) => req<{ person: QcPersonRow }>(`/qc/people/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
      deactivate: (id: string, input: { reason: string; reassignToId?: string }) =>
        req<{ reassigned: number }>(`/qc/people/${id}/deactivate`, { method: "POST", body: JSON.stringify(input) }),
      reactivate: (id: string) => req<void>(`/qc/people/${id}/reactivate`, { method: "POST" }),
      saveCredentials: (id: string, input: FieldData) => req(`/qc/people/${id}/credentials`, { method: "PUT", body: JSON.stringify(input) }),
      setCredentialStatus: (id: string, status: string) =>
        req(`/qc/people/${id}/credentials/status`, { method: "POST", body: JSON.stringify({ status }) }),
    },
    /** Accounts that can be given QC work (assignee pickers). */
    getAssignableUsers: () => req<{ users: QcPerson[] }>("/qc/users").then((d) => d.users),

    defects: {
      list: (filters: Record<string, string | undefined> = {}) => {
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
        return req<{ defects: QcDefect[] }>(`/qc/defects?${params.toString()}`).then((d) => d.defects);
      },
      // The admin only picks the lot and the person; the rest is filled in on site and confirmed as Open.
      create: (input: { propertyId: string; assignedToId: string } & FieldData) =>
        req<{ defect: QcDefect }>("/qc/defects", { method: "POST", body: JSON.stringify(input) }).then((d) => d.defect),
      get: (id: string) => req<QcDefectDetail>(`/qc/defects/${id}`),
      update: (id: string, patch: FieldData) =>
        req<{ defect: QcDefect }>(`/qc/defects/${id}`, { method: "PATCH", body: JSON.stringify(patch) }).then((d) => d.defect),
      /** Lifecycle action (confirm, release, allocate, verify...). Photos travel with the form. */
      act: (id: string, action: string, payload: Record<string, unknown>, files: File[] = []) =>
        reqForm<QcDefectDetail>(`/qc/defects/${id}/actions/${action}`, qcForm(payload, files)),
      comment: (id: string, payload: { text: string; visibleTo?: string }, files: File[] = []) =>
        reqForm<{ comment: unknown }>(`/qc/defects/${id}/comments`, qcForm(payload, files)),
      bulkRelease: (ids: string[], cover_note?: string) =>
        req<{ results: Array<{ id: string; ok: boolean; message?: string }> }>("/qc/defects/bulk/release", { method: "POST", body: JSON.stringify({ ids, cover_note }) }),
      addPhotos: (id: string, files: File[]) => reqForm<{ defect: QcDefect }>(`/qc/defects/${id}/photos`, qcForm({}, files)),
    },
  },

  /** Admin-only troubleshooting feed: the mobile submit/update/finalize/photo pipeline's own trail. See acespect-backend's SubmissionLogEntry. */
  /** Admin-only: is outbound email (alerts, invitations, resets) set up on the server? */
  getMailStatus: () => req<{ configured: boolean; from: string; host: string | null; recipients: string[]; customRecipients: boolean }>("/web/mail-status"),
  /** Admin-only: sends a test email to the signed-in admin. */
  sendTestMail: () => req<{ result: "SENT" | "SKIPPED" | "FAILED"; to?: string; error?: string | null }>("/web/mail-test", { method: "POST" }),

  /** Admin-only: submissions that look wrong, and uploaded photos whose inspection never arrived. */
  getSubmissionHealth: () => req<SubmissionHealth>("/web/submission-health"),

  getSubmissionLogs: (filters: { event?: string; jobNo?: string; inspectorId?: string; limit?: number } = {}) => {
    const params = new URLSearchParams();
    if (filters.event) params.set("event", filters.event);
    if (filters.jobNo) params.set("jobNo", filters.jobNo);
    if (filters.inspectorId) params.set("inspectorId", filters.inspectorId);
    params.set("limit", String(filters.limit ?? 200));
    return req<{ logs: SubmissionLogEntry[] }>(`/web/submission-logs?${params.toString()}`).then((d) => d.logs);
  },
};

export interface SubmissionHealth {
  /** Inspections that look wrong: only Job Information arrived, or the Egnyte folder needs attention. */
  flagged: { id: string; jobNo: string; type: string; status: string; createdAt: string; inspector: string; egnyteStatus: string | null; reasons: string[] }[];
  /** Photos that reached Egnyte for an inspection that never reached the server (the submission did not land). */
  orphanUploads: { draftId: string; photos: number; firstAt: string; lastAt: string; sections: string[] }[];
}

export interface SubmissionLogEntry {
  id: string;
  event: "received" | "saved" | "updated" | "finalized" | "photo_uploaded" | "rejected" | "failed" | "warning";
  inspector: { id: string; name: string | null; email: string } | null;
  inspectorId: string | null;
  inspectionId: string | null;
  jobNo: string | null;
  statusCode: number | null;
  message: string | null;
  detail: Record<string, unknown> | null;
  createdAt: string;
}

/** One inspector's adoption status for a profile's set of section templates — see templates.service.ts `getAdoption`. */
export interface TemplateAdoptionRow {
  inspectorId: string;
  name: string | null;
  email: string;
  status: "NOT_STARTED" | "UP_TO_DATE" | "UPDATE_AVAILABLE";
  notifiedAt: string | null;
  acceptedAt: string | null;
  sections: {
    sectionKey: string;
    currentVersion: number | null;
    latestVersion: number | null;
    upToDate: boolean;
    notifiedAt: string | null;
    acceptedAt: string | null;
  }[];
}
