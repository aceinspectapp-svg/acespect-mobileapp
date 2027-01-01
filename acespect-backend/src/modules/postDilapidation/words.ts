import { readFileSync, statSync } from 'fs';
import path from 'path';
import { ApiError } from '../../utils/ApiError';

/**
 * The words that tag the paragraphs of a prior report, from config/post-dilapidation-words.txt: a word is added there, not in the code.
 * The file is read again once it has changed, so a new word counts from the next report on.
 */
const WORDS_FILE = path.join(__dirname, '..', '..', '..', 'config', 'post-dilapidation-words.txt');

/** The lists of the file, by their headings. */
const HEADINGS = {
  defects: 'Defect / item',
  conditions: 'General description: conditions',
  phrases: 'General description: phrases',
  notInspected: 'Could not be inspected',
  introduces: 'Introduces the items under it',
  printed: 'Only printed, nothing to answer',
} as const;
type List = keyof typeof HEADINGS;

export interface TagWords {
  /** A defect that is named. */
  defect: RegExp;
  /** The condition of the thing itself: "It is in fair condition". */
  states: RegExp;
  /** "Satisfactory and in typical condition." */
  opens: RegExp;
  /** A condition anywhere: "There are two trees in typical condition." */
  mentions: RegExp;
  phrase: RegExp;
  notInspected: RegExp;
  /** A last sentence that introduces the paragraphs under it: "The most significant items are:". */
  introduction: RegExp;
  /** Standard wording the paragraph starts with: "Pool and Spa Safety Disclaimer". */
  printed: RegExp;
}

const literal = (words: string): string => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+').replace(/['\u2019]/g, "['\u2019]");
/** As written, or with a usual ending: crack(s, ed, ing), chip(ped, ping), rot(ten), rust(y), damag(e, es, ed, ing). */
function withEndings(words: string): string {
  const last = words.slice(-1);
  if (!/[a-z]/i.test(last)) return literal(words);
  if (/e/i.test(last)) return `${literal(words.slice(0, -1))}(?:e[sdn]?|ing|y)`;
  return `${literal(words)}(?:${last}?(?:ed|en|ing|y)|e?s)?`;
}
/** One of them, as whole words. */
const anyOf = (list: string[]): string => `(?<![A-Za-z\\d])(?:${list.map(withEndings).join('|')})(?![A-Za-z\\d])`;

/** The lists of such a file. A mistake in it is told with its line, not guessed at. */
export function parseWords(text: string): Record<List, string[]> {
  const lists = Object.fromEntries(Object.keys(HEADINGS).map((k) => [k, [] as string[]])) as Record<List, string[]>;
  let list: string[] | undefined;
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line || line.startsWith('#')) return;
    const heading = /^\[(.*)\]$/.exec(line)?.[1]?.trim();
    if (heading !== undefined) {
      const key = (Object.keys(HEADINGS) as List[]).find((k) => HEADINGS[k].toLowerCase() === heading.toLowerCase());
      if (!key) throw new Error(`line ${i + 1}: there is no list called "${heading}"`);
      list = lists[key];
    } else if (!list) throw new Error(`line ${i + 1}: "${line}" stands above the first heading`);
    else list.push(line.toLowerCase());
  });
  const empty = (Object.keys(HEADINGS) as List[]).find((k) => !lists[k].length);
  if (empty) throw new Error(`the list "${HEADINGS[empty]}" is empty or missing`);
  return lists;
}

function compile(lists: Record<List, string[]>): TagWords {
  const conditions = lists.conditions.map(literal).join('|');
  const condition = '(?:condition|state of repair)';
  return {
    defect: new RegExp(anyOf(lists.defects), 'gi'),
    states: new RegExp(`\\b(?:is|are|be|constructed of\\b[^.]*?) in (?:an? )?(?:${conditions})\\b[^.]*\\b${condition}`, 'i'),
    opens: new RegExp(`^(?:in )?(?:an? )?(?:${conditions})\\b[^.]*?\\b${condition}`, 'i'),
    mentions: new RegExp(`\\bin (?:an? )?(?:${conditions})\\b[^.]*\\b${condition}`, 'i'),
    phrase: new RegExp(anyOf(lists.phrases), 'i'),
    notInspected: new RegExp(anyOf(lists.notInspected), 'i'),
    introduction: new RegExp(`(?:^|[.!?]["\u201d)]?\\s+)[A-Z][^.!?]*${anyOf(lists.introduces)}[^.!?]*:$`),
    printed: new RegExp(`^(?:${lists.printed.map(literal).join('|')})(?![A-Za-z\\d])`, 'i'),
  };
}

let known: { file: string; at: number; words: TagWords } | undefined;
export function tagWords(file = WORDS_FILE): TagWords {
  const at = statSync(file).mtimeMs;
  if (known?.file !== file || known.at !== at) {
    try {
      known = { file, at, words: compile(parseWords(readFileSync(file, 'utf8'))) };
    } catch (e) {
      throw new ApiError(500, `The list of words (config/${path.basename(file)}) has a mistake: ${(e as Error).message}.`, 'WORDS_FILE');
    }
  }
  return known.words;
}

/** Names a defect, and not only to say that there is none ("No visible cracks."; but "outside no 7 there is a crack"). */
export const namesDefect = (text: string, words: TagWords): boolean =>
  [...text.matchAll(words.defect)].some((m) => !/\b(?:no(?! \d)|not|without|free (?:of|from))\b[^.;!?]*$/i.test(text.slice(0, m.index)));

/** Standard wording of the office, the same in every report. A defect named in the same paragraph has to be looked at all the same. */
export const onlyPrinted = (text: string, words: TagWords): boolean => words.printed.test(text) && !namesDefect(text, words);

/** Says what condition the thing is in. A defect beside it is part of that ("It is in fair condition with some gaps."), unless the words only mention one. */
export function givesCondition(text: string, words: TagWords): boolean {
  const opening = words.opens.exec(text)?.[0];
  return words.states.test(text) || (!!opening && !namesDefect(opening, words)) || (words.mentions.test(text) && !namesDefect(text, words));
}
