import { env } from '../config/env';

/**
 * The deployed website's build version: the report's wording and layout are the website's code (the PDF and Word files are made from its
 * report page), so a report file made before a web deploy must not be handed out after it. The web build writes /version.json, a hash of
 * every file it built (acespect-web vite.config.ts); it is read from WEB_APP_URL, the same site the report page is opened from, each time a
 * report's fingerprint is taken (reportStamp.ts).
 *
 * Null when it cannot be read (no answer, an older website without the file, anything unexpected): the fingerprint is then left out, so
 * the report is made again rather than an earlier file handed out (reportJobs.ts never reuses a job without one).
 */

const VERSION = /^[0-9a-f]{16,128}$/;
const TIMEOUT_MS = Math.max(200, Number(process.env.REPORT_WEB_VERSION_TIMEOUT_MS ?? 3000));

/** Replaceable by a test (no website runs there). */
export const reportWebVersion = {
  read: async (): Promise<string | null> => {
    try {
      const origin = env.WEB_APP_URL.replace(/\/+$/, '');
      // Asked fresh every time (a cached answer from before a deploy is what this guards against).
      const res = await fetch(`${origin}/version.json?at=${Date.now()}`, { headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) return null;
      const version = ((await res.json()) as { version?: unknown } | null)?.version;
      return typeof version === 'string' && VERSION.test(version) ? version : null;
    } catch {
      return null;
    }
  },
};

let warned = 0;
/** The version, or null (with a warning at most every 10 minutes, so a website without it is noticed but the log is not flooded). */
export async function webBuildVersion(): Promise<string | null> {
  const v = await reportWebVersion.read().catch(() => null);
  if (!v && Date.now() - warned > 10 * 60_000) {
    warned = Date.now();
    console.warn('[report] the website build version (version.json) could not be read; report files are made again each time instead of handed out again');
  }
  return v;
}
