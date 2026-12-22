import puppeteer, { type Browser, type BrowserContext, type Page } from 'puppeteer';
import { MemoryPeak, memoryText } from './reportMemory';
import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';
import { reportBrowserPath } from './reportBrowserSetup';
import { HOUSPECT_LOGO_DATA_URI } from './assets/houspectLogoBase64';
import { photosFailedMessage, routeReportPhotos, type ReportPhotoLog } from './reportPhotos';
import { reportPhotoSource } from './reportPhotoSource';
import { assertReportUnlocked } from './reportLock';
import { assertReportReviewed } from './reportReviewGuard';
import { readPrintedPhotoNumbers, savePrintedPhotoNumbers, type PrintedPhotoNumbers } from './reportPhotoNumbers';
import { reportStamp } from './reportStamp';

/**
 * Renders the inspection report to a real PDF by pointing a headless browser
 * at the exact same `/report/:id` page a reviewer already sees on the web
 * app, then calling `page.pdf()` -- reusing the live React report instead of
 * re-building its layout a second time in a PDF-specific API, so a future
 * layout tweak never has two places to update.
 *
 * `page.pdf()` renders using the print CSS media type by default, which is
 * exactly why `src/index.css`'s `@media print` block (hiding the toolbar,
 * forcing page breaks between the cover/scope/body) already applies with no
 * separate print-only route needed.
 */

export const BRAND_NAVY = '#1b3a6b'; // the one navy of the whole report (its cover, bands, footer)
export const BRAND_RED = '#d1262b';
const MARGIN_H = '22mm'; // wider side margins than before, matching the reference

// Acespect Pty Ltd trades AS Houspect Victoria -- this is this business's
// own real identity on the report, not a third party's. Real details taken
// straight off Houspect Victoria's own master report template's footer.
export const COMPANY_NAME = 'Acespect Pty Ltd trading as Houspect Victoria';
export const COMPANY_ABN_ACN = 'ABN 24 237 148 557 ACN 688 819 712';
// Puppeteer's header/footer templates are their own isolated, unscripted
// document -- values from the page being printed (client name, job no) have
// to be baked into the template's own HTML string before it's handed to
// page.pdf(), so this escapes them the same way React would.
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Puppeteer's header/footer templates are plain, unscripted HTML -- no access
// to the report's own React components or this server's filesystem paths, so
// the real logo is inlined as a data URI (see assets/houspectLogoBase64.ts)
// rather than referenced by URL. Sized and positioned to match the
// reference's own larger, lower-sitting logo (the previous size read as a
// visibly different, much smaller logo next to the reference).
const HEADER_TEMPLATE = `
  <div style="width:100%; font-family: Arial, Helvetica, sans-serif; padding: 4mm ${MARGIN_H} 0; box-sizing: border-box;">
    <div style="display:flex; justify-content:flex-end;">
      <img src="${HOUSPECT_LOGO_DATA_URI}" style="height:20mm; width:auto; display:block;" />
    </div>
  </div>
`;

// The footer of every report, as in the Houspect Lock-up Report design sample: a thin rule, then Client / Date (the
// inspection date) / Job No / Page, the company details, and a red and a navy bar along the bottom edge.
function buildFooterTemplate(clientName: string, jobNo: string, inspectionDate: string): string {
  const client = escapeHtml(clientName || '—');
  const job = escapeHtml(jobNo || '—');
  const date = escapeHtml(inspectionDate || '—');
  const label = (t: string) => `<span style="font-weight:700;">${t}</span>`;
  const sep = '&nbsp;&nbsp;|&nbsp;&nbsp;';
  return `
    <div style="width:100%; font-family: Arial, Helvetica, sans-serif; box-sizing:border-box; color:#6b7280; font-size:8.5px; padding:0 ${MARGIN_H};">
      <div style="border-top:1px solid #e5e7eb; padding-top:5px; text-align:center;">
        ${label('Client:')} ${client}${sep}${label('Date:')} ${date}${sep}${label('Job No:')} ${job}${sep}${label('Page')} <span class="pageNumber"></span> of <span class="totalPages"></span>
      </div>
      <div style="text-align:center; margin-top:3px; font-size:8px;">
        PO BOX 2521 Mt Waverley VIC 3149${sep}P (03) 9808 4000${sep}E info@houspectvic.com.au${sep}W www.houspect.com.au/victoria
      </div>
      <div style="text-align:center; margin-top:1px; font-size:8px;">${COMPANY_NAME}&nbsp; ${COMPANY_ABN_ACN}</div>
      <div style="height:1.2mm; background:${BRAND_RED}; margin-top:6px; -webkit-print-color-adjust:exact; print-color-adjust:exact;"></div>
      <div style="height:2.4mm; background:${BRAND_NAVY}; -webkit-print-color-adjust:exact; print-color-adjust:exact;"></div>
    </div>
  `;
}

/**
 * How long the report page may take to load (and then settle its photo layout). The photographs come from Egnyte, which allows about
 * two requests a second (see egnyteFetch in storage.ts), so a report with a hundred photographs needs close to a minute on a cold
 * cache -- the old 30 / 15 seconds cut those reports short and left their photographs out. A photograph that fails settles at once
 * after its retries (and then stops the report -- see reportPhotos.ts), so this is a ceiling, not a delay.
 */
const PHOTO_LOAD_TIMEOUT_MS = 240_000;

/**
 * Opens the real `/report/:id` page in a headless browser, signed in as the caller, and waits until the report -- and the photo grids
 * that lay themselves out from each photo's real shape -- has finished drawing. `use` then does what it needs with the page (print it
 * to PDF, read it out for the Word file). `print`: lay the page out as it prints (the toolbar hidden, the page breaks in place).
 */
/**
 * Each report starts its own headless browser (several hundred MB). Left unlimited, a few people pressing "Download PDF" together could use
 * up the server's memory and take the API down for everyone, phones included. At most REPORT_MAX_CONCURRENT run at once (default 2); others
 * wait their turn, and when too many are already waiting the request is turned away with a "busy, try again" instead of piling up.
 */
const MAX_RUNNING = Math.max(1, Number(process.env.REPORT_MAX_CONCURRENT ?? 2));
const MAX_WAITING = Math.max(1, Number(process.env.REPORT_MAX_WAITING ?? 8));
let running = 0;
const waiting: (() => void)[] = [];
async function takeTurn(): Promise<() => void> {
  if (running >= MAX_RUNNING) {
    if (waiting.length >= MAX_WAITING) throw new ApiError(503, 'Reports are being prepared for other people right now. Please try again in a minute.', 'REPORT_BUSY');
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running++;
  }
  return () => {
    const next = waiting.shift();
    if (next) next(); // hands the turn straight on (running stays the same)
    else running--;
  };
}

/** Where a report is up to, for a background job's "Preparing report…" (reportJobs.ts). */
export type ReportStage = 'waiting' | 'opening' | 'photos' | 'printing';

export interface ReportPageOptions {
  print?: boolean;
  width?: number;
  /** Told each stage as it starts; at 'opening' also given the photo log, so photographs loaded so far can be shown. */
  onStage?: (stage: ReportStage, photos?: ReportPhotoLog) => void;
  /** For the timing line in the log: which file this is ('pdf' / 'docx'). */
  label?: string;
  /** The fingerprint of what the report is made from (reportStamp.ts); worked out when the report starts if not given. */
  stamp?: string;
}

/** Seconds, one decimal, for the timing line. */
const secs = (ms: number) => `${(Math.max(0, ms) / 1000).toFixed(1)}s`;

/**
 * One line per report in the server log with how long each stage took, e.g.
 *   [report] pdf <id>: queue 0.0s · launch 1.1s · open 92.4s (250 photos 2.0s→91.9s, 0 missing) · settle 0.3s · print 18.7s · total 112.5s · 14.2 MB
 *     · memory peak 1180 MB (server 410 MB + browser 770 MB) of 1750 MB
 * "open" is the page loading, which includes fetching the photographs (they load while the page opens); the photo span shows when the
 * first was asked for and the last answered, measured from the start of "open".
 */
export class ReportTimer {
  private readonly t0 = Date.now();
  private last = this.t0;
  private readonly parts: string[] = [];
  openedAt = 0;
  /** Said at the end of the line (the memory peak, reportMemory.ts). */
  tail = '';
  mark(name: string, extra = ''): void {
    const now = Date.now();
    this.parts.push(`${name} ${secs(now - this.last)}${extra}`);
    this.last = now;
  }
  line(label: string, inspectionId: string, outcome = ''): string {
    return `[report] ${label} ${inspectionId}: ${[...this.parts, `total ${secs(Date.now() - this.t0)}`].join(' · ')}${outcome ? ` · ${outcome}` : ''}${this.tail ? ` · ${this.tail}` : ''}`;
  }
}

export async function withReportPage<T>(
  inspectionId: string,
  authToken: string,
  use: (page: Page) => Promise<T>,
  options: ReportPageOptions = {},
): Promise<T> {
  // Locked once a final version is uploaded (lib/reportLock.ts): the printer refuses before opening anything, whoever asks.
  await assertReportUnlocked(inspectionId);
  // Never for an inspection that has not been reviewed yet (lib/reportReviewGuard.ts), whoever asks.
  await assertReportReviewed(inspectionId);
  const timer = new ReportTimer();
  // 'waiting' only when this report really has to wait for others to finish (at most REPORT_MAX_CONCURRENT run at once).
  if (running >= MAX_RUNNING) options.onStage?.('waiting');
  const done = await takeTurn();
  timer.mark('queue');
  options.onStage?.('opening');
  let outcome = 'failed';
  try {
    // Asked again after waiting its turn: a final version may have been uploaded, or a section reopened, meanwhile.
    await assertReportUnlocked(inspectionId);
    await assertReportReviewed(inspectionId);
    // What the report is made from now (reportStamp.ts), kept with its photo numbers (reportPhotoNumbers.ts).
    const stamp = options.stamp ?? (await reportStamp(inspectionId).then((r) => r.stamp).catch(() => undefined));
    const result = await withReportPageNow(inspectionId, authToken, use, { ...options, stamp }, timer);
    outcome = Buffer.isBuffer(result) ? `${(result.length / 1048576).toFixed(1)} MB` : 'done';
    return result;
  } finally {
    done();
    console.log(timer.line(options.label ?? 'file', inspectionId, outcome));
  }
}

// ---- one report browser, kept open between reports ------------------------------------------------------------------------
/**
 * Starting the headless browser takes a few seconds on a small server, every report. So it is kept open between reports, and each report
 * gets a browser context of its own (like a private window: its own storage -- the report page's sign-in -- cookies and cache), closed
 * when that report is done. The browser itself is closed after REPORT_BROWSER_IDLE_MS (default 2 minutes) without a report, to give its
 * memory back, and started again when it has closed or crashed. REPORT_BROWSER_KEEP=off starts one browser per report, as before.
 */
const KEEP_BROWSER = process.env.REPORT_BROWSER_KEEP !== 'off';
const BROWSER_IDLE_MS = Math.max(5_000, Number(process.env.REPORT_BROWSER_IDLE_MS ?? 120_000));
let sharedBrowser: Promise<Browser> | null = null;
let browserUsers = 0;
let idleTimer: NodeJS.Timeout | null = null;

async function launchReportBrowser(): Promise<Browser> {
  return puppeteer.launch({
    headless: true,
    // Chromium writes its profile and crash-reporter database under HOME / XDG folders. On a cloud container (Azure App Service)
    // those can be unset or read-only, and Chromium then exits at once ("chrome_crashpad_handler: --database is required"), so it is
    // pointed at /tmp, which is always writable. Locally (Windows, macOS) the defaults are left alone.
    env: process.platform === 'linux'
      ? { ...process.env, HOME: process.env.HOME || '/tmp', XDG_CONFIG_HOME: '/tmp/.chromium', XDG_CACHE_HOME: '/tmp/.chromium' }
      : process.env,
    // --disable-dev-shm-usage: containers (Azure App Service included) give /dev/shm only 64 MB, which a long report with many photos
    // overruns, crashing the page part-way ("Target closed"); Chromium then uses /tmp instead.
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-crash-reporter', '--no-zygote'],
    // In the production container this points at Alpine's own `chromium`
    // package (see Dockerfile) instead of Puppeteer's bundled download --
    // that download is a glibc build that doesn't run on Alpine's musl libc
    // anyway, and PUPPETEER_SKIP_DOWNLOAD skips fetching it at install time.
    // Unset locally, so `npm install`'s own downloaded Chrome is used as-is.
    // On Azure App Service (Node code deployment, no Dockerfile) it is the Chrome set up at start-up -- see reportBrowserSetup.ts.
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || (await reportBrowserPath()) || undefined,
  });
}

/** The kept browser, started when there is none (or it has closed). */
async function keptBrowser(): Promise<Browser> {
  if (sharedBrowser) {
    const browser = await sharedBrowser.catch(() => null);
    if (browser?.connected) return browser;
    sharedBrowser = null;
  }
  const starting = launchReportBrowser();
  sharedBrowser = starting;
  starting.then(
    (b) => b.on('disconnected', () => { if (sharedBrowser === starting) sharedBrowser = null; }),
    () => { if (sharedBrowser === starting) sharedBrowser = null; },
  );
  return starting;
}

function closeWhenIdle(): void {
  if (browserUsers > 0 || !sharedBrowser || idleTimer) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (browserUsers > 0 || !sharedBrowser) return;
    const closing = sharedBrowser;
    sharedBrowser = null;
    void closing.then((b) => b.close()).catch(() => undefined);
  }, BROWSER_IDLE_MS);
  idleTimer.unref();
}

/** A browser for one report, and what to call when the report is done with it. */
export async function takeReportBrowser(): Promise<{ browser: Browser; done: () => Promise<void> }> {
  if (!KEEP_BROWSER) {
    const browser = await launchReportBrowser();
    return { browser, done: async () => { await browser.close().catch(() => undefined); } };
  }
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  browserUsers++;
  try {
    const browser = await keptBrowser();
    let released = false;
    return {
      browser,
      done: async () => {
        if (released) return;
        released = true;
        browserUsers--;
        closeWhenIdle();
      },
    };
  } catch (e) {
    browserUsers--;
    closeWhenIdle();
    throw e;
  }
}

/** For tests and shutdown: closes the kept browser now. */
export async function closeReportBrowser(): Promise<void> {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const closing = sharedBrowser;
  sharedBrowser = null;
  await closing?.then((b) => b.close()).catch(() => undefined);
}

/** Where the report pages are opened from. Production must point at the deployed web app, never the local default. */
export function reportPageOrigin(): string {
  return env.WEB_APP_URL.replace(/\/+$/, '');
}

/** True when the backend runs in production but WEB_APP_URL was never set (still the local default), so no report can be made. */
export function reportPageMisconfigured(): boolean {
  const origin = reportPageOrigin();
  return process.env.NODE_ENV === 'production' && (!origin || /\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(origin));
}

/** A failure while making a report: logged with its real cause for the server log, answered with a plain message and a code. */
function reportFailure(stage: string, message: string, cause: unknown): ApiError {
  console.error(`[report] ${stage} failed:`, cause);
  // The first line of the underlying error (no stack), so the person who sees the message can pass on the real reason.
  const reason = (cause instanceof Error ? cause.message : String(cause)).split('\n')[0]?.slice(0, 240).trim();
  return new ApiError(502, reason ? `${message} Reason: ${reason}` : message, 'REPORT_FAILED', { stage });
}

async function withReportPageNow<T>(
  inspectionId: string,
  authToken: string,
  use: (page: Page) => Promise<T>,
  options: ReportPageOptions,
  timer: ReportTimer,
): Promise<T> {
  if (reportPageMisconfigured()) {
    console.error('[report] WEB_APP_URL is not set on this server (still ' + reportPageOrigin() + '), so the report page cannot be opened.');
    throw new ApiError(503, 'Reports cannot be made yet: the server is not told where the web app is (WEB_APP_URL). Ask an administrator to set it.', 'REPORT_NOT_CONFIGURED');
  }
  let lease: Awaited<ReturnType<typeof takeReportBrowser>>;
  try {
    lease = await takeReportBrowser();
  } catch (e) {
    throw reportFailure('browser', 'The server could not start its report printer (headless browser). Check the server log for "[report] browser".', e);
  }
  const browser = lease.browser;
  // This server's and the browser's memory, sampled while the report is made (for the timing line: how close a large report comes to the
  // plan's limit).
  const memory = new MemoryPeak(browser.process()?.pid);
  let context: BrowserContext | undefined;
  try {
    // A context of its own (like a private window), so two reports made at once never share a sign-in, and nothing is left behind.
    try {
      context = await browser.createBrowserContext();
    } catch (e) {
      throw reportFailure('browser', 'The server could not start its report printer (headless browser). Check the server log for "[report] browser".', e);
    }
    timer.mark('launch');
    const page = await context.newPage();
    if (options.print) await page.emulateMediaType('print');
    // The width the page prints at (A4 less its side margins), so the page lays out the way the PDF does.
    if (options.width) await page.setViewport({ width: options.width, height: 1100, deviceScaleFactor: 2 });

    // Seed the SPA's own auth session before any of its scripts run, so its
    // client-side API calls (fetching the inspection, its photos, etc.) carry
    // the same Authorization the caller of this endpoint already has -- the
    // headless page authenticates exactly the way a signed-in reviewer's own
    // browser tab would, via the same localStorage key `api.ts` reads.
    await page.evaluateOnNewDocument((token: string) => {
      localStorage.setItem('acespect_token', token);
    }, authToken);
    // The photographs are fetched by this server, a few at a time and tried again on a failure (reportPhotos.ts).
    const photos = await routeReportPhotos(page, inspectionId, { local: reportPhotoSource() });
    options.onStage?.('opening', photos);

    const url = `${reportPageOrigin()}/report/${inspectionId}`;
    const openStart = Date.now();
    const photoSpan = () => {
      const st = photos.stats();
      return st.requested
        ? ` (${st.requested} photos ${secs(st.firstAt - openStart)}→${secs(st.lastAt - openStart)}, ${photos.missing.length} missing, ${photos.failed.length} failed)`
        : ' (no photos)';
    };
    try {
      await page.goto(url, { waitUntil: 'networkidle0', timeout: PHOTO_LOAD_TIMEOUT_MS });
    } catch (e) {
      timer.mark('open', photoSpan());
      throw reportFailure('open', `The server could not open the report page at ${reportPageOrigin()}. Check WEB_APP_URL on the server.`, e);
    }
    timer.mark('open', photoSpan());
    options.onStage?.('photos', photos);
    // Past the "Loading…" / "Inspection not found." placeholder -- the real
    // document only exists once this class mounts.
    try {
      await page.waitForSelector('.report-page', { timeout: 15_000 });
    } catch (e) {
      const shown = String(await page.evaluate("(document.body && document.body.innerText || '').slice(0, 200)").catch(() => ''));
      throw reportFailure(
        'render',
        `The report page at ${reportPageOrigin()} did not show the report${shown ? ` (it showed: "${shown.replace(/\s+/g, ' ').trim()}")` : ''}. Check that the web app and this server point at each other.`,
        e,
      );
    }
    // The photo grids lay themselves out from each photo's real shape, which is
    // only known once the images have loaded -- print after that has settled
    // (a grid marks itself data-photo-grid-pending until then). Bounded; a photo
    // still loading at the end fails the report below rather than being left out.
    await page
      .waitForFunction("!document.querySelector('[data-photo-grid-pending]')", { timeout: PHOTO_LOAD_TIMEOUT_MS })
      .catch(() => undefined);
    timer.mark('settle');
    // A photograph that could not be loaded (after its retries) stops the report: it is never printed without it.
    const photoProblem = photosFailedMessage(photos);
    if (photoProblem) {
      console.error(`[report] photos failed for inspection ${inspectionId}:`, photos.failed.map((f) => f.message).slice(0, 20), `(${photos.pending()} still loading)`);
      throw new ApiError(502, photoProblem, 'REPORT_PHOTOS_FAILED', { stage: 'photos' });
    }
    options.onStage?.('printing', photos);
    // The photo numbers this report prints, read (never changed) from the settled page, for the original-photos zip (reportPhotoNumbers.ts).
    const numbers: PrintedPhotoNumbers | null = await readPrintedPhotoNumbers(page).catch((e) => {
      console.error(`[report] photo numbers could not be read for inspection ${inspectionId}:`, e);
      return null;
    });
    try {
      const result = await use(page);
      timer.mark('print');
      if (numbers) {
        await savePrintedPhotoNumbers(inspectionId, numbers, options.stamp).catch((e) => console.error(`[report] photo numbers not saved for inspection ${inspectionId}:`, e));
      }
      return result;
    } catch (e) {
      timer.mark('print');
      if (e instanceof ApiError) throw e;
      throw reportFailure('print', 'The report page opened but could not be turned into a file. Check the server log for "[report] print".', e);
    }
  } finally {
    timer.tail = memoryText(memory.stop());
    await context?.close().catch(() => undefined);
    await lease.done();
  }
}

export async function generateInspectionReportPdf(
  inspectionId: string,
  authToken: string,
  meta: { clientName: string; jobNo: string; inspectionDate?: string },
  onStage?: ReportPageOptions['onStage'],
): Promise<Buffer> {
  return withReportPage(inspectionId, authToken, async (page) => {
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: HEADER_TEMPLATE,
      footerTemplate: buildFooterTemplate(meta.clientName, meta.jobNo, meta.inspectionDate ?? ''),
      // Wider side margins and a taller bottom margin than before (the
      // previous 34mm let body text on several content-heavy pages run
      // into the footer bars) -- the top margin grew slightly too, to fit
      // the now-larger header logo without crowding the page content.
      margin: { top: '30mm', bottom: '42mm', left: MARGIN_H, right: MARGIN_H },
    });
    return Buffer.from(pdf);
  }, { onStage, label: 'pdf' });
}
