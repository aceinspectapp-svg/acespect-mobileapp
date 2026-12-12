import type { NewObservation, ParagraphAnswer, PreExisting } from './types';

/**
 * The update sentences of a post-dilapidation inspection, for when that inspection becomes the ORIGINAL of the next one (the 3rd
 * inspection): its updates turn into the paragraphs' `priorUpdate`. The same sentences as the report prints them -- keep in step with
 * acespect-web/src/web/postdilap/wording.ts (generatedNow / generatedObservation), which the report uses.
 */

const sentence = (s: string | undefined) => {
  const t = (s ?? '').trim().replace(/\s+/g, ' ');
  if (!t) return '';
  const first = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
};
const join = (...parts: (string | undefined)[]) => parts.map((p) => (p ?? '').trim()).filter(Boolean).join(' ');

export function generatedNow(a: ParagraphAnswer | undefined): string {
  const note = sentence(a?.note);
  switch (a?.status) {
    case 'no_change': return join('No visible significant change.', note);
    case 'changed': return note || 'Changed since the previous inspection.';
    case 'repaired': return join('This has been repaired.', note);
    case 'removed': return join('This has been removed.', note);
    case 'not_accessible': return join('Not accessible at the time of this inspection.', note);
    case 'inspected_now': return note || 'Inspected at this inspection.';
    default: return '';
  }
}

export const nowText = (a: ParagraphAnswer | undefined) => (a?.wording?.trim() ? a.wording.trim() : generatedNow(a));

const PRE_EXISTING_SENTENCE: Record<PreExisting, string> = {
  no: 'This was not visible in the photographs of the previous report.',
  yes: 'This appears to be visible in the photographs of the previous report.',
  unsure: 'It could not be determined from the photographs of the previous report whether this was present at the previous inspection.',
};

const size = (n: number | undefined) => (n === undefined || !Number.isFinite(n) ? '' : n >= 1000 ? `${+(n / 1000).toFixed(2)} metres` : `${+n.toFixed(1)} millimetres`);

export function generatedObservation(o: NewObservation): string {
  const where = [o.location?.trim(), o.element?.trim()].filter(Boolean).join(', ');
  const what = (o.defectType ?? '').replace(/^__other__:/, '').trim().toLowerCase() || 'new item';
  const dims = [o.widthMm !== undefined ? `${size(o.widthMm)} wide` : '', o.lengthMm !== undefined ? `${size(o.lengthMm)} long` : ''].filter(Boolean).join(' and ');
  const lead = sentence(`New observation${where ? `: at ${where.charAt(0).toLowerCase()}${where.slice(1)},` : ':'} there is ${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what}${dims ? ` approximately ${dims}` : ''}`);
  return join(lead, sentence(o.notes), o.preExisting ? PRE_EXISTING_SENTENCE[o.preExisting] : '');
}

export const observationText = (o: NewObservation) => (o.wording?.trim() ? o.wording.trim() : generatedObservation(o));
