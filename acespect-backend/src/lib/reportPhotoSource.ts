import { buffer } from 'node:stream/consumers';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { ApiError } from '../utils/ApiError';
import { mediaAccess } from '../modules/media/media.controller';
import { fetchPhotoStream } from './storage';
import { mediaIdOf, type FetchedReportPhoto } from './reportPhotos';

/**
 * A report page's photograph read straight from this server's storage (or the copy it already holds in memory), with the very same link
 * checks the media route makes (media.controller.ts: a valid signed link, the security log for a tenant's file).
 *
 * The report printer used to ask this server for each photograph over HTTP at the page's own address -- which in production goes out
 * through the hosting front end and back in, a few at a time, one request per photograph. Reading it here gives the page the same answer
 * without that trip: 200 with the photograph, 403 for a link that is refused, 404 for a photograph that is not there. A database or
 * storage failure is thrown, and tried again by the caller (fetchReportPhoto). REPORT_PHOTOS_VIA_HTTP=1 goes back to asking over HTTP.
 */
export async function loadReportPhotoHere(url: string, requestHeaders: Record<string, string> = {}): Promise<FetchedReportPhoto> {
  const id = mediaIdOf(url);
  const query = new URL(url, 'http://report.invalid').searchParams;
  // What the route's own answer carries for an <img> on the report page (its origin is the website, the photograph's is this API).
  const headers: Record<string, string> = {
    'content-type': 'text/plain',
    'cross-origin-resource-policy': 'cross-origin',
    'access-control-allow-origin': requestHeaders.origin || '*',
    vary: 'Origin',
  };
  try {
    await mediaAccess(id, { e: query.get('e') ?? undefined, s: query.get('s') ?? undefined });
  } catch (e) {
    if (e instanceof ApiError) return { status: e.statusCode, headers, body: Buffer.from(e.message) };
    throw e;
  }
  const photo = await fetchPhotoStream(id);
  if (!photo) return { status: 404, headers, body: Buffer.from('Photo not found') };
  const body = await buffer(photo.body as unknown as WebReadableStream);
  return { status: 200, headers: { ...headers, 'content-type': photo.contentType, 'cache-control': 'private, max-age=60' }, body };
}

/** The reader the report printer uses: this one, unless REPORT_PHOTOS_VIA_HTTP=1 asks for the old way. */
export const reportPhotoSource = (): typeof loadReportPhotoHere | undefined => (process.env.REPORT_PHOTOS_VIA_HTTP === '1' ? undefined : loadReportPhotoHere);
