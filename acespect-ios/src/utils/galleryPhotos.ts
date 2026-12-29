import type { AnswerTree } from '../components/inspection/fieldRenderers/types';

/** One section of the Photos screen (screens/inspection/PhotoGalleryScreen.tsx): its photos on this phone, in the order they were added. */
export interface GallerySection {
  key: string;
  name: string;
  photos: string[];
}

/**
 * The open inspection's photos grouped by section, for the Photos screen: in the order of the sections list (`order`, the hub's), then any
 * other section with photos, in the order they come. Each photo once, under the first section it is found in; empty sections are left out.
 */
export function gallerySections(bySection: { key: string; uris: string[] }[], order: string[], nameOf: (key: string) => string): GallerySection[] {
  const seen = new Set<string>();
  const merged = new Map<string, string[]>();
  for (const { key, uris } of bySection) {
    const list = merged.get(key) ?? [];
    for (const u of uris) if (!seen.has(u)) { seen.add(u); list.push(u); }
    merged.set(key, list);
  }
  const rank = (key: string) => { const i = order.indexOf(key); return i < 0 ? order.length : i; };
  const keys = [...merged.keys()];
  return keys
    .map((key, i) => ({ key, i }))
    .sort((a, b) => rank(a.key) - rank(b.key) || a.i - b.i)
    .map(({ key }) => ({ key, name: nameOf(key), photos: merged.get(key)! }))
    .filter((s) => s.photos.length > 0);
}

/** An answer tree with these photos taken out of every list they are in, at any depth. The same tree when none of them is in it. */
export function withoutPhotoFiles(tree: AnswerTree, uris: Set<string>): AnswerTree {
  let changed = false;
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) {
      const kept = v.filter((x) => !(typeof x === 'string' && uris.has(x)));
      if (kept.length !== v.length) changed = true;
      return kept.map(strip);
    }
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)]));
    return v;
  };
  const out = strip(tree) as AnswerTree;
  return changed ? out : tree;
}
