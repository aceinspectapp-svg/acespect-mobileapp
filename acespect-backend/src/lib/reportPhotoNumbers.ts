import type { Page } from 'puppeteer';
import { deletedAmong } from './deletedPhotos';
import { prisma } from './prisma';

/**
 * The numbers a report printed under its photographs ("Photo 12"), so the "download all original photos" zip can use the same numbers
 * (modules/inspections/photosZip.ts).
 *
 * They are read from the report page itself, after it has settled and just before it is printed or turned into a Word file
 * (reportPdf.ts, withReportPage): every report kind prints its numbers through the same photo grid (acespect-web reportKit.tsx,
 * PhotoGrid: "Photo {n}" under each photograph, numbered by PhotoNumberProvider), so this reads exactly what the file shows, for every
 * kind of report, without changing the page. Reading never changes what is printed.
 */

export interface PrintedPhotoNumbers {
  /** Photo ids by printed number: printed[0] is "Photo 1". "" where that number's photograph could not be read. */
  printed: string[];
  /** Photographs shown without a number (the front photo of some reports, comparison photos from a previous report). */
  unnumbered: string[];
  /** Photographs of `printed` deleted from the inspection since: not in the download, and not listed as missing from it. */
  deleted?: string[];
}

/** One photograph on the page: its link (or image address) and the caption printed under it, if any. */
export interface PageCell {
  src: string | null;
  caption: string | null;
}

const MEDIA_ID = /\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const idOf = (src: string | null): string => (src ? MEDIA_ID.exec(src)?.[1]?.toLowerCase() ?? '' : '');

/** The numbers, from the photographs as the page lists them (in page order). A number printed twice keeps its first photograph. */
export function numbersFromCells(cells: PageCell[]): PrintedPhotoNumbers {
  const printed: string[] = [];
  const unnumbered: string[] = [];
  for (const cell of cells) {
    const n = /^Photo (\d+)$/.exec((cell.caption ?? '').trim())?.[1];
    const id = idOf(cell.src);
    if (!n) {
      if (id && !unnumbered.includes(id)) unnumbered.push(id);
      continue;
    }
    const at = Number(n) - 1;
    if (at < 0 || at > 100_000) continue;
    while (printed.length <= at) printed.push('');
    if (!printed[at]) printed[at] = id;
  }
  return { printed, unnumbered: unnumbered.filter((id) => !printed.includes(id)) };
}

/**
 * Every photograph in the photo grids of the open report page, with its caption. Read only: nothing on the page is changed.
 * A photograph that could not be loaded shows "Photograph unavailable" with no link, so its number is kept with no photo ("").
 */
export async function readPrintedPhotoNumbers(page: Page): Promise<PrintedPhotoNumbers> {
  const cells = (await page.evaluate(READ_CELLS)) as PageCell[];
  return numbersFromCells(Array.isArray(cells) ? cells : []);
}

/** Run in the report page (as text: this server is not built with the browser's types). */
export const READ_CELLS = `(() => {
  const out = [];
  for (const grid of document.querySelectorAll('[data-photo-grid]')) {
    for (const cell of grid.querySelectorAll('img, [data-photo-missing]')) {
      // The photograph's own box: the link around the image (or the "unavailable" box) and the caption printed under it.
      const link = cell.closest('a');
      const box = link ? link.parentElement : cell.parentElement;
      const caption = box ? Array.from(box.children).find((c) => c.tagName === 'SPAN' && /^Photo \\d+$/.test((c.textContent || '').trim())) : undefined;
      const src = cell.tagName === 'IMG' ? ((link && link.getAttribute('href')) || cell.getAttribute('src')) : null;
      out.push({ src, caption: caption ? caption.textContent : null });
    }
  }
  return out;
})()`;

// The numbers of reports made recently, by the fingerprint of what they were made from, so a finished report handed out again
// (reportJobs.ts: the same file while the inspection is unchanged) puts its own numbers back -- the zip then matches that file.
const recent = new Map<string, PrintedPhotoNumbers>();
const RECENT_MAX = 200;

/** Saves the numbers of the report just made: they replace the ones of the same inspection version. */
export async function savePrintedPhotoNumbers(inspectionId: string, numbers: PrintedPhotoNumbers, stamp?: string): Promise<void> {
  if (stamp) {
    recent.delete(`${inspectionId}|${stamp}`);
    recent.set(`${inspectionId}|${stamp}`, numbers);
    while (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value!);
  }
  const inspection = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { version: true } });
  if (!inspection) return;
  const data = { stamp: stamp ?? null, printed: numbers.printed, unnumbered: numbers.unnumbered };
  await prisma.reportPhotoNumbers.upsert({
    where: { inspectionId_version: { inspectionId, version: inspection.version } },
    create: { inspectionId, version: inspection.version, ...data },
    update: data,
  });
}

/** A finished report was handed out again: its numbers become the latest again (if this server still has them). */
export async function reusePrintedPhotoNumbers(inspectionId: string, stamp: string | undefined): Promise<void> {
  const numbers = stamp ? recent.get(`${inspectionId}|${stamp}`) : undefined;
  if (numbers) await savePrintedPhotoNumbers(inspectionId, numbers, stamp);
}

/** The numbers of the latest report made of this inspection, or null when none was saved (a report made before this existed). */
export async function latestPrintedPhotoNumbers(inspectionId: string): Promise<PrintedPhotoNumbers | null> {
  const row = await prisma.reportPhotoNumbers.findFirst({ where: { inspectionId }, orderBy: [{ version: 'desc' }, { updatedAt: 'desc' }], select: { printed: true, unnumbered: true } });
  if (!row) return null;
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : '')) : []);
  const printed = strings(row.printed);
  if (!printed.some(Boolean)) return null;
  const deleted = await deletedAmong(prisma, printed.filter(Boolean));
  return { printed, unnumbered: strings(row.unnumbered).filter(Boolean), ...(deleted.length ? { deleted } : {}) };
}
