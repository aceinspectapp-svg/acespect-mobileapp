import type { AnswerTree, AnswerValue } from '../components/inspection/fieldRenderers/types';

/**
 * A field's `path` (FieldRendererProps) names every step down to it: section, field, side / list position, field ... Some steps only say
 * where it is on screen (the open group of a long form) and are not in the answers: they start with this mark.
 */
const SCREEN_ONLY = '~';
export const screenStep = (name: string): string => `${SCREEN_ONLY}${name}`;
export const answerStepsOf = (path: string[]): string[] => path.filter((s) => !s.startsWith(SCREEN_ONLY));

/**
 * `tree` with these photos added to the photos field at `steps` (the path below the section). Returns null when the place is not there any
 * more (a damage entry that was deleted), so the caller can keep the photo with the section instead.
 */
export function addPhotosAt(tree: AnswerTree, steps: string[], uris: string[]): AnswerTree | null {
  const put = (node: unknown, rest: string[]): unknown => {
    const [step, ...below] = rest;
    if (step === undefined) {
      if (node !== undefined && node !== '' && !Array.isArray(node)) return null;
      const have = (Array.isArray(node) ? node : []) as string[];
      return [...have, ...uris.filter((u) => !have.includes(u))];
    }
    if (Array.isArray(node)) {
      const at = Number(step);
      if (!Number.isInteger(at) || at < 0 || at >= node.length) return null;
      const next = put(node[at], below);
      return next === null ? null : node.map((x, i) => (i === at ? next : x));
    }
    if (node !== undefined && (node === null || typeof node !== 'object')) return null;
    if (node === undefined && /^\d+$/.test(step)) return null; // an entry of a list that is not there any more
    const obj = (node ?? {}) as Record<string, unknown>;
    const next = put(obj[step], below);
    return next === null ? null : { ...obj, [step]: next };
  };
  return steps.length === 0 ? null : (put(tree, steps) as AnswerTree | null);
}

/** Every photo file on this phone that an answer (a damage entry, a room ...) holds, at any depth. */
export function photoFilesIn(value: AnswerValue): string[] {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      if (v.startsWith('file:')) out.add(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(value);
  return [...out];
}
