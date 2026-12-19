/**
 * The reviewer's own wording of a photo reference -- the "Please refer to Photographs 9 to 12." line printed with a group of photos.
 *
 * It is kept with the section's other text edits (`textEdits.blocks`, see textEdits.ts), under a key naming which photos it belongs to:
 *
 *   photoref:general          the section's general photographs (printed last)
 *   photoref:defect:<n>       the photos of the section's n-th defect (its "DEFECT::n" sentence)
 *   photoref:item:<id>        an item's photos (a "PHOTOS::..." mark), named by the photos the mark lists: when the item's photos change,
 *                             its reference goes back to the standard words (it is never printed under other photos)
 *
 * The words are kept without photo numbers ("Please refer to Photographs:"); the printed report puts the numbers back after the last
 * "Photograph(s)" of them, in the singular or plural as the count needs. Kept as "" = the line is not printed.
 * Pure functions, no React (drawn in components/ReportSection.tsx); tested in tests/photo-refs.test.mjs.
 */
import { photoKey } from "./reportParts";

export const PHOTO_REF_GENERAL = "photoref:general";
export const photoRefOfDefect = (index: number): string => `photoref:defect:${index}`;
export const photoRefOfItem = (keys: string[]): string => `photoref:item:${hash(keys.map((k) => photoKey(k.trim())).join(","))}`;
export const isPhotoRefKey = (key: string): boolean => key.startsWith("photoref:");

/** "9" or "9 to 12", as the report numbers a group of photos. */
const numbersOf = (start: number, count: number): string => (count === 1 ? `${start}` : `${start} to ${start + count - 1}`);

/** "Photograph" / "Photographs" not already followed by a number. */
const PHOTO_WORD = /\b([Pp])hotograph(s?)\b(?![  ]*\d)/g;

/**
 * The reviewer's words with the group's photo numbers put back: "Please refer to Photographs:" -> "Please refer to Photographs 9 to 12:",
 * "See the photograph below." -> "See the photograph 9 below." (one photo). Without numbers (the reviewer's preview), or when the words
 * have no "Photograph" in them, or one already followed by numbers, the words are printed as they are.
 */
export function photoRefText(words: string, start: number | undefined, count: number): string {
  if (start === undefined || count <= 0) return words;
  let last: RegExpMatchArray | null = null;
  for (const m of words.matchAll(PHOTO_WORD)) last = m;
  if (!last || last.index === undefined) return words;
  const word = `${last[1]}hotograph${count === 1 ? "" : "s"}`;
  return `${words.slice(0, last.index)}${word} ${numbersOf(start, count)}${words.slice(last.index + last[0].length)}`;
}

/** The other way: the group's own numbers taken out of a line as printed, so the words kept do not carry numbers that will change. */
export function photoRefWords(text: string, start: number | undefined, count: number): string {
  if (start === undefined || count <= 0) return text;
  const numbers = numbersOf(start, count).replace(/ /g, "[ \\u00a0]+");
  return text.replace(new RegExp(`\\b([Pp])hotographs?[ \\u00a0]+${numbers}(?!\\d)`, "g"), (_m, p: string) => `${p}hotographs`);
}

/** A short, stable name for a list of photos (FNV-1a), so a key does not carry every photo's address. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
