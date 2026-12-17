import JSZip from 'jszip';
import sharp from 'sharp';
import type { Block, Run } from './blocks';

/**
 * A Word report (.docx) as a plain list of blocks: paragraphs (bold kept run by run, Word's own numbering and bullets turned into a label)
 * and the photos in the order they sit in the text. Tables are read row by row: a row whose first cell is only a number ("1") is one
 * numbered paragraph made of the other cells (how the app's Word export lays out a defect); a two-cell row is "label<TAB>value" (a cover
 * line); any other row gives its cells' paragraphs in order. The footers are read too (the app's report prints "Job No: …" there).
 */
export async function readDocx(buf: Buffer): Promise<{ blocks: Block[]; footer: string }> {
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('This is not a Word (.docx) file');
  const rels = relsOf((await zip.file('word/_rels/document.xml.rels')?.async('string')) ?? '');
  const numbering = numberingOf((await zip.file('word/numbering.xml')?.async('string')) ?? '');
  const footers: string[] = [];
  for (const name of Object.keys(zip.files).filter((n) => /^word\/footer\d*\.xml$/.test(n)).sort()) {
    const f = await zip.file(name)!.async('string');
    footers.push(paragraphsIn(f).map((p) => runsText(runsOf(p))).join(' '));
  }

  const counters = new Map<string, number[]>();
  const images = new Map<string, Promise<Buffer | null>>();
  const imageOf = (rid: string): Promise<Buffer | null> => {
    if (!images.has(rid)) {
      const target = rels.get(rid);
      const file = target ? zip.file(`word/${target.replace(/^\.?\//, '').replace(/^word\//, '')}`) : null;
      images.set(rid, file ? file.async('nodebuffer').then(toJpeg) : Promise.resolve(null));
    }
    return images.get(rid)!;
  };

  const blocks: Block[] = [];
  const body = xml.slice(xml.indexOf('<w:body'), xml.lastIndexOf('</w:body>'));
  const paraBlocks = async (p: string): Promise<Block[]> => {
    const out: Block[] = [];
    const runs = runsOf(p);
    const list = listOf(p, numbering, counters);
    if (runsText(runs).trim()) out.push({ k: 'p', runs, ...(list ? { list } : {}) });
    for (const rid of [...p.matchAll(/<a:blip\b[^>]*\br:embed="([^"]+)"/g)].map((m) => m[1]!)) {
      const jpeg = await imageOf(rid);
      if (jpeg) out.push({ k: 'img', jpeg });
    }
    return out;
  };

  for (const part of topLevel(body)) {
    if (part.startsWith('<w:p')) blocks.push(...(await paraBlocks(part)));
    else if (part.startsWith('<w:tbl')) blocks.push(...(await tableBlocks(part, paraBlocks)));
  }
  return { blocks, footer: footers.join(' ') };
}

/** The body's own paragraphs and tables, in order (not the ones nested inside a table). */
function topLevel(xml: string): string[] {
  const out: string[] = [];
  const re = /<w:(p|tbl)\b[^>]*?(\/>|>)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[2] === '/>') continue;
    const end = closing(xml, m.index, m[1]!);
    out.push(xml.slice(m.index, end));
    re.lastIndex = end;
  }
  return out;
}

/** Where the element opened at `at` closes, counting nested elements of the same name. */
function closing(xml: string, at: number, tag: string): number {
  const re = new RegExp(`<(/?)w:${tag}\\b[^>]*?(/?)>`, 'g');
  re.lastIndex = at;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[2] === '/') continue;
    depth += m[1] ? -1 : 1;
    if (depth === 0) return re.lastIndex;
  }
  return xml.length;
}

function children(xml: string, tag: string): string[] {
  const inner = xml.slice(xml.indexOf('>') + 1);
  const out: string[] = [];
  const re = new RegExp(`<w:${tag}\\b[^>]*?(/?)>`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(inner))) {
    if (m[1] === '/') continue;
    const end = closing(inner, m.index, tag);
    out.push(inner.slice(m.index, end));
    re.lastIndex = end;
  }
  return out;
}

async function tableBlocks(tbl: string, paraBlocks: (p: string) => Promise<Block[]>): Promise<Block[]> {
  const out: Block[] = [];
  for (const tr of children(tbl, 'tr')) {
    const cells = children(tr, 'tc');
    const cellBlocks: Block[][] = [];
    for (const tc of cells) {
      const inCell: Block[] = [];
      for (const part of topLevel(tc.slice(tc.indexOf('>') + 1))) {
        if (part.startsWith('<w:p')) inCell.push(...(await paraBlocks(part)));
        else inCell.push(...(await tableBlocks(part, paraBlocks)));
      }
      cellBlocks.push(inCell);
    }
    const texts = cellBlocks.map((bs) => bs.filter((b) => b.k === 'p').map((b) => (b.k === 'p' ? runsText(b.runs) : '')).join(' ').trim());
    const numbered = texts.length >= 2 && /^\d{1,3}\.?$/.test(texts[0]!) && texts.slice(1).some(Boolean);
    if (numbered) {
      const runs: Run[] = [];
      const imgs: Block[] = [];
      for (const bs of cellBlocks.slice(1)) {
        for (const b of bs) {
          if (b.k === 'img') { imgs.push(b); continue; }
          if (runs.length) runs.push({ t: '\n', b: false });
          runs.push(...b.runs);
        }
      }
      out.push({ k: 'p', runs, list: { kind: 'num', label: texts[0]!.replace(/\.$/, '') } }, ...imgs);
    } else if (cells.length === 2 && texts[0] && texts[1] && texts[0].length <= 40 && cellBlocks.every((bs) => bs.filter((b) => b.k === 'p').length <= 3)) {
      out.push({ k: 'p', runs: [{ t: `${texts[0]}\t${texts[1]}`, b: false }] }, ...cellBlocks.flat().filter((b) => b.k === 'img'));
    } else {
      for (const bs of cellBlocks) out.push(...bs);
    }
  }
  return out;
}

const decode = (s: string): string =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');

function paragraphsIn(xml: string): string[] {
  return [...xml.matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g)].map((m) => m[0]);
}

/** A paragraph's runs, bold or not (deleted text and field instructions are left out). */
function runsOf(p: string): Run[] {
  const runs: Run[] = [];
  for (const m of p.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
    const r = m[1]!;
    const rPr = r.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] ?? '';
    const bold = /<w:b(?:\s+w:val="(?:1|true|on)")?\s*\/>/.test(rPr) || /<w:b>\s*<\/w:b>/.test(rPr);
    let t = '';
    for (const piece of r.matchAll(/<w:(t|tab|br|cr)\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:t>)/g)) {
      if (piece[1] === 't') t += decode(piece[2] ?? '');
      else if (piece[1] === 'tab') t += '\t';
      else t += '\n';
    }
    if (!t) continue;
    const last = runs[runs.length - 1];
    if (last && last.b === bold) last.t += t;
    else runs.push({ t, b: bold });
  }
  return runs;
}

export const runsText = (runs: Run[]): string => runs.map((r) => r.t).join('');

function relsOf(xml: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = m[0].match(/\bId="([^"]+)"/)?.[1];
    const target = m[0].match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target && /\/image"/.test(m[0])) map.set(id, target);
  }
  return map;
}

interface Numbering { nums: Map<string, string>; levels: Map<string, Map<number, { fmt: string; text: string; start: number }>> }

function numberingOf(xml: string): Numbering {
  const levels = new Map<string, Map<number, { fmt: string; text: string; start: number }>>();
  for (const m of xml.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
    const lv = new Map<number, { fmt: string; text: string; start: number }>();
    for (const l of m[2]!.matchAll(/<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g)) {
      lv.set(Number(l[1]), {
        fmt: l[2]!.match(/<w:numFmt\b[^>]*w:val="([^"]+)"/)?.[1] ?? 'decimal',
        text: decode(l[2]!.match(/<w:lvlText\b[^>]*w:val="([^"]*)"/)?.[1] ?? ''),
        start: Number(l[2]!.match(/<w:start\b[^>]*w:val="(\d+)"/)?.[1] ?? 1),
      });
    }
    levels.set(m[1]!, lv);
  }
  const nums = new Map<string, string>();
  for (const m of xml.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
    const a = m[2]!.match(/<w:abstractNumId\b[^>]*w:val="(\d+)"/)?.[1];
    if (a) nums.set(m[1]!, a);
  }
  return { nums, levels };
}

/** Word's own numbering of the paragraph, counted the way Word does: "3" for a numbered list, a bullet for a bulleted one. */
function listOf(p: string, numbering: Numbering, counters: Map<string, number[]>): { kind: 'num' | 'bullet'; label?: string } | undefined {
  const pPr = p.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/)?.[1] ?? '';
  const numId = pPr.match(/<w:numId\b[^>]*w:val="(\d+)"/)?.[1];
  if (!numId || numId === '0') return undefined;
  const ilvl = Number(pPr.match(/<w:ilvl\b[^>]*w:val="(\d+)"/)?.[1] ?? 0);
  const abs = numbering.nums.get(numId);
  const lvl = abs ? numbering.levels.get(abs)?.get(ilvl) : undefined;
  if (!lvl || lvl.fmt === 'bullet' || lvl.fmt === 'none') return { kind: 'bullet' };
  const key = numId;
  const c = counters.get(key) ?? [];
  c[ilvl] = (c[ilvl] ?? lvl.start - 1) + 1;
  c.length = ilvl + 1;
  counters.set(key, c);
  return { kind: 'num', label: String(c[ilvl]) };
}

/** A photo as JPEG; drawings Word keeps as EMF/WMF, and tiny images (icons, the logo), are left out. */
async function toJpeg(buf: Buffer): Promise<Buffer | null> {
  try {
    const img = sharp(buf, { failOn: 'none' });
    const meta = await img.metadata();
    if (!meta.width || !meta.height || meta.width < 120 || meta.height < 90) return null;
    return await img.rotate().jpeg({ quality: 88 }).toBuffer();
  } catch {
    return null;
  }
}
