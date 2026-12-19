import type { HTTPRequest, Page } from 'puppeteer';

/**
 * How a report (PDF or Word) loads its photographs.
 *
 * The report page asks for every photograph at the same moment, and each one costs the server a few database look-ups (is it a tenant
 * file, where is it stored). On a small server (1 CPU, a handful of database connections) a report of a few hundred photographs used to
 * run the pool dry, and the photographs whose look-up timed out simply came out of the report as "Photograph unavailable".
 *
 * So the report's headless browser does not fetch photographs itself: each /api/v1/media/ request is handed to this server process, which
 * reads it straight from storage with the media route's own link checks (reportPhotoSource.ts -- or, given no reader, fetches it at the
 * very same URL over HTTP, signed link and all), at most REPORT_PHOTO_CONCURRENCY at a time across every report being made, tries a failed
 * one again, and gives the browser the answer. A photograph that still cannot be
 * loaded is remembered, and the report is stopped with a clear error instead of being printed without it. A photograph that is truly not
 * there (the media route answers 404) is the exception: the report prints "Photograph unavailable" for it, as before, and a warning naming
 * the photo id is logged, so the report can still be downloaded.
 */

/**
 * Photographs fetched at once, across all reports being made on this server: 12 from Azure Blob Storage, which answers many at once; 6 from
 * Egnyte, which allows about two requests a second whatever is asked (storage.ts spaces them out). The provider as storage.ts decides it
 * (STORAGE_PROVIDER, else Azure in production and Egnyte elsewhere), read here without loading storage.ts and the database with it.
 */
const ON_AZURE = (process.env.STORAGE_PROVIDER ?? (process.env.NODE_ENV === 'production' ? 'azure' : 'egnyte')) === 'azure';
export const REPORT_PHOTO_CONCURRENCY = Math.max(1, Number(process.env.REPORT_PHOTO_CONCURRENCY ?? (ON_AZURE ? 12 : 6)));
/** Tries per photograph (the first and the retries). */
const ATTEMPTS = 4;
/** Wait before each retry, in ms. */
const RETRY_DELAYS_MS = [500, 1500, 4000];
/** One try's limit. */
const ATTEMPT_TIMEOUT_MS = 30_000;

/** A photograph (or a file) served by the media route, as the report page links it. */
export function isMediaUrl(url: string): boolean {
  return /\/api\/v1\/media\/[0-9a-f-]{36}(?:[?#]|$)/i.test(url);
}

/** The photograph's id from its link, for error messages (the signature is never shown). */
export function mediaIdOf(url: string): string {
  return /\/api\/v1\/media\/([0-9a-f-]{36})/i.exec(url)?.[1] ?? url.split('?')[0]!;
}

// ---- one shared queue ---------------------------------------------------------------------------------------------------
let active = 0;
const queued: (() => void)[] = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (active >= REPORT_PHOTO_CONCURRENCY) await new Promise<void>((resolve) => queued.push(resolve));
  else active++;
  try {
    return await work();
  } finally {
    const next = queued.shift();
    if (next) next(); // the slot passes straight on (active stays the same)
    else active--;
  }
}

/** How many photograph fetches are running and waiting right now (for tests and the log). */
export function photoQueueState(): { active: number; queued: number } {
  return { active, queued: queued.length };
}

export interface FetchedReportPhoto {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/** A photograph that could not be loaded after every try. */
export class ReportPhotoError extends Error {
  constructor(readonly url: string, readonly reason: string, readonly status = 0) {
    super(`photograph ${mediaIdOf(url)} could not be loaded: ${reason}`);
  }
  /** The photograph is not there at all (404): printed as "Photograph unavailable"; the report is not stopped for it. */
  get missing(): boolean {
    return this.status === 404;
  }
}

/** The warning logged for a photograph that is not there, so it can be found and fixed. */
export function warnMissingPhoto(url: string, inspection = ''): void {
  // eslint-disable-next-line no-console
  console.warn(`[report] photograph ${mediaIdOf(url)} is missing (404)${inspection ? ` in inspection ${inspection}` : ''}; it prints as "Photograph unavailable".`);
}

/**
 * A failure worth trying again: no answer, a timeout, "too many requests", a server error, or the database being briefly out of connections
 * (the API answers that 400 DB_REQUEST_ERROR). A refused link (403) or a photograph that is not there (404) is final.
 */
function transient(status: number, body: Buffer): boolean {
  if (status === 408 || status === 425 || status === 429 || status >= 500) return true;
  if (status === 400) return /DB_REQUEST_ERROR/.test(body.toString('utf8', 0, Math.min(body.length, 2000)));
  return false;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The answer's headers the browser needs for an <img> (and a fetch) on the report page. */
const PASSED_HEADERS = ['content-type', 'cache-control', 'cross-origin-resource-policy', 'access-control-allow-origin', 'access-control-allow-credentials', 'vary'];

/** Reads a photograph without HTTP (reportPhotoSource.ts): the answer the media route would give, or a throw for a passing failure. */
export type ReportPhotoReader = (url: string, headers: Record<string, string>) => Promise<FetchedReportPhoto>;

/** `work`, or a rejection once `ms` have passed. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${Math.round(ms / 1000)} s`)), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Fetches one photograph through the shared queue, trying again on a passing failure. Resolves with the answer when it is a success;
 * otherwise throws ReportPhotoError with the last reason. `local` reads a media link without HTTP (reportPhotoSource.ts); `fetcher` is
 * for tests.
 */
export async function fetchReportPhoto(
  url: string,
  headers: Record<string, string> = {},
  { fetcher = fetch, delays = RETRY_DELAYS_MS, local }: { fetcher?: typeof fetch; delays?: number[]; local?: ReportPhotoReader } = {},
): Promise<FetchedReportPhoto> {
  let reason = 'unknown';
  let status = 0;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await wait(delays[Math.min(attempt - 1, delays.length - 1)] ?? 0);
    const result = await slot(async () => {
      try {
        if (local && isMediaUrl(url)) {
          const answer = await within(ATTEMPT_TIMEOUT_MS, local(url, headers));
          return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, headers: answer.headers, body: answer.body };
        }
        const res = await fetcher(url, { headers, signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS) });
        const body = Buffer.from(await res.arrayBuffer());
        const out: Record<string, string> = {};
        for (const h of PASSED_HEADERS) {
          const v = res.headers.get(h);
          if (v !== null) out[h] = v;
        }
        return { ok: res.ok, status: res.status, headers: out, body };
      } catch (e) {
        return { ok: false, status: 0, headers: {}, body: Buffer.alloc(0), error: e instanceof Error ? e.message : String(e) };
      }
    });
    if (result.ok) return { status: result.status, headers: result.headers, body: result.body };
    status = result.status;
    reason = result.status ? `the server answered ${result.status}` : `no answer (${(result as { error?: string }).error ?? 'network error'})`;
    if (result.status && !transient(result.status, result.body)) break;
  }
  throw new ReportPhotoError(url, reason, status);
}

/** What happened to the report page's photographs. */
export interface ReportPhotoLog {
  /** Photographs that could not be loaded, after every try (these stop the report). */
  failed: ReportPhotoError[];
  /** Photographs that are not there (404): printed as "Photograph unavailable", the report goes on. */
  missing: string[];
  /** Photograph requests not answered yet. */
  pending(): number;
  /** Photographs asked for and answered so far, and when the first was asked for and the last answered (ms since epoch; 0 = none yet). */
  stats(): { requested: number; loaded: number; firstAt: number; lastAt: number };
}

/**
 * Routes the report page's photograph requests through fetchReportPhoto (everything else goes on untouched). Call before the page is opened.
 * A photograph that fails for good is answered with its error (so the page settles) and listed in `failed`. `local`: see fetchReportPhoto.
 */
export async function routeReportPhotos(page: Page, inspectionId = '', { local }: { local?: ReportPhotoReader } = {}): Promise<ReportPhotoLog> {
  const failed: ReportPhotoError[] = [];
  const missing: string[] = [];
  let open = 0, requested = 0, loaded = 0, firstAt = 0, lastAt = 0;
  await page.setRequestInterception(true);
  page.on('request', (req: HTTPRequest) => {
    if (req.isInterceptResolutionHandled()) return;
    const url = req.url();
    if (!isMediaUrl(url) || (req.method() !== 'GET' && req.method() !== 'HEAD')) {
      void req.continue().catch(() => undefined);
      return;
    }
    open++;
    requested++;
    if (!firstAt) firstAt = Date.now();
    // The browser's own request headers (its Referer, Origin, User-Agent), less the ones that belong to its connection.
    const headers = Object.fromEntries(Object.entries(req.headers()).filter(([k]) => !/^(:|host$|connection$|keep-alive$|content-length$|accept-encoding$|transfer-encoding$|upgrade$|expect$)/i.test(k)));
    void fetchReportPhoto(url, headers, { local })
      .then(
        (p) => req.respond({ status: p.status, headers: p.headers, body: req.method() === 'HEAD' ? Buffer.alloc(0) : p.body }),
        (e: unknown) => {
          const err = e instanceof ReportPhotoError ? e : new ReportPhotoError(url, e instanceof Error ? e.message : String(e));
          if (err.missing) {
            // Not there at all: the page shows "Photograph unavailable" for it, as it always has, and the report goes on.
            missing.push(mediaIdOf(url));
            warnMissingPhoto(url, inspectionId);
            return req.respond({ status: 404, headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' }, body: 'Photograph not found' });
          }
          failed.push(err);
          return req.respond({ status: 502, headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' }, body: 'Photograph unavailable' });
        },
      )
      .catch(() => undefined) // the page was closed meanwhile
      .finally(() => { open--; loaded++; lastAt = Date.now(); });
  });
  return { failed, missing, pending: () => open, stats: () => ({ requested, loaded, firstAt, lastAt }) };
}

/** The plain message for a report whose photographs did not all load. */
export function photosFailedMessage(log: Pick<ReportPhotoLog, 'failed' | 'missing' | 'pending'>): string | null {
  const ids = [...new Set(log.failed.map((f) => mediaIdOf(f.url)))];
  if (ids.length) {
    const shown = ids.slice(0, 5).join(', ') + (ids.length > 5 ? ` and ${ids.length - 5} more` : '');
    return `${ids.length} photograph${ids.length === 1 ? '' : 's'} could not be loaded (${log.failed[0]!.reason}), so the report was not made. Please try again in a minute. Photo id${ids.length === 1 ? '' : 's'}: ${shown}.`;
  }
  const left = log.pending();
  if (left) return `${left} photograph${left === 1 ? ' was' : 's were'} still loading when the report's time ran out, so the report was not made. Please try again in a minute.`;
  return null;
}
