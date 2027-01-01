import type { FormSection } from "../mockData";
import type { InspectionOriginal } from "../postDilapApi";
import type { BaselineMeta, BaselineParagraph, BaselinePhoto, BaselineSection, NewObservation, ParagraphAnswer, ParagraphStatus, PostDilapAnswers, PreExisting } from "../postDilapTypes";
import { article, capitalize, joinList, KEEP_CAPITAL, LOCATION_STARTS_WITH_PREPOSITION_RE, lower, obstructionPhrase, stripKeepMarks, typedCase, typedPhrase, withThe } from "../wording/shared";

/**
 * Post-dilapidation report wording, as Houspect's three office templates set it out (ACESPECT Post Dilapidation Office Template Nov 2026,
 * its Public Assets version and its version for the 3RD inspection), and as the office fills them in:
 *
 *   "The initial observations in Houspect Report dated …, are provided followed by the latest inspection updates in bold. All new
 *    photographs have been provided. New observations are included at the relevant sections in the report."
 *   Admin: "Copy defects from previous report(s), delete the photographs and their numbers and include the inspector's updates in bold
 *    with new photo numbers and photos." Wording for updates: "No visible significant change", "No visible significant change except for
 *    one item", "… except for two items" (digits from 10).
 *
 * So each original paragraph prints word for word, without its photo numbers, followed by the update in bold and the new photo numbers. A
 * new item is a bold sentence of its own ("At the south end there are dents to the cladding."), right after the item it was recorded with, or
 * at the end of the section. What is in the way now is part of the section's first update ("No visible significant change. Sections were
 * obscured by stored goods."); what was in the way then stays in the original's own words. At the 3rd inspection the 2nd one's update stands
 * in italics between the two, and each update starts with the date of its inspection.
 *
 * The inspector only picked answers on the phone; this module writes the sentences, and the reviewer can reword any of them. Kept free of
 * React so the review page, the report and the tests use the same sentences.
 */

/** The original section the answers belong to: `pd_<id>` → id. */
export const POST_DILAP_PREFIX = "pd_";
export const isPostDilapKey = (key: string | undefined) => !!key && key.startsWith(POST_DILAP_PREFIX);
export const baselineIdOf = (key: string) => key.slice(POST_DILAP_PREFIX.length);
/** The original's Description and Overview: a section of its own, where the scope and the limitations are answered. */
export const DESCRIPTION_ID = "description";

export const STATUS_LABEL: Record<ParagraphStatus, string> = {
  no_change: "No visible significant change",
  changed: "Changed",
  repaired: "Repaired",
  removed: "Removed",
  not_accessible: "Not accessible",
  inspected_now: "Inspected now",
};

export const PRE_EXISTING_LABEL: Record<PreExisting, string> = { no: "No", yes: "Yes", unsure: "Unsure" };

const sentence = (s: string | undefined) => {
  const t = (s ?? "").trim().replace(/\s+/g, " ");
  if (!t) return "";
  const first = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
};
const join = (...parts: (string | undefined)[]) => parts.map((p) => (p ?? "").trim()).filter(Boolean).join(" ");

/** After these a full stop does not end the sentence ("approx. two metres"); after "mm." only where the words carry on ("2 mm. wide"). */
const ABBREVIATED = /(?:^|[\s(])(?:approx|appx|e\.g|eg|i\.e|ie|etc|incl|excl|max|min|vs|st|rd|ave)$/i;
const UNIT = /(?:^|[\s\d])(?:mm|cm|m)$/i;
/** A new line is a new sentence, unless the line before stops half-way ("the gate, the latch,") or this one only carries it on ("and the gate"). */
const STOPS_HALF_WAY = /[,;:\u2013\u2014-]$/;
const CARRIES_ON = /^(?:(?:and|or|but|nor|of|which|than|due to|because|wide|long|deep|high|thick|across|apart)\b|(?:to|by|x) \d)/;

/**
 * What the inspector typed, as sentences: "paving has sunk 20mm\nthe gate is new" → "Paving has sunk 20mm. The gate is new." Every line is a
 * sentence with its capital and its full stop, and so is each sentence inside a line. The words themselves stay as typed.
 */
export function typedSentences(typed: string | undefined): string {
  const lines = (typed ?? "").split("\n").map((l) => l.replace(/\s+/g, " ").trim().replace(/^[-*\u2022\u2013] /, "")).filter((l) => /[\p{L}\d]/u.test(l));
  const sentences: string[] = [];
  for (const line of lines) {
    const last = sentences[sentences.length - 1];
    if (last && (STOPS_HALF_WAY.test(last) || CARRIES_ON.test(line))) sentences[sentences.length - 1] = `${last} ${line}`;
    else sentences.push(line);
  }
  return sentences.map((s) => {
    const words = s.replace(/[\s,;\u2013\u2014-]+$/, "")
      .replace(/^[a-z](?![A-Z])/, (c) => c.toUpperCase())
      .replace(/([.!?]["'\u2019\u201d)\]]*\s)([a-z])(?![A-Z])/g, (all, stop: string, letter: string, at: number, whole: string) => {
        const before = whole.slice(0, at);
        const goesOn = ABBREVIATED.test(before) || before.endsWith(".") || (UNIT.test(before) && CARRIES_ON.test(whole.slice(at + stop.length)));
        return goesOn ? all : `${stop}${letter.toUpperCase()}`;
      });
    return /[.!?:\u2026]["'\u2019\u201d)\]]*$/.test(words) ? words : `${words}.`;
  }).join(" ");
}

/**
 * A line of an ordinary section in a post-dilapidation report: an area the inspector added, or this inspection's own notes. The template has
 * no condition labels (the area's sentence says its condition), no note that says what kind of inspection this is ("Post project?" in the
 * notes of a commercial property: the title and the scope say it), and what was typed reads as sentences.
 */
export function ordinaryLine(saved: string): string {
  if (saved.startsWith("COND::")) return "";
  const line = saved.replace(/^This is a (?:pre|post)-project inspection\.(?:\s+|$)/i, ""); // (what follows it in the same paragraph stays)
  const mark = /^DEFECT::\d+::/.exec(line)?.[0] ?? "";
  return !mark && /^[A-Z]+::/.test(line) ? line : mark + typedSentences(line.slice(mark.length));
}

/** Typed words put inside a sentence: lower case but for names and places, without the full stop they were ended with. */
const inside = (typed: string | undefined) => stripKeepMarks(lower(typedCase(typedPhrase(typed ?? ""))));

/**
 * The original wording with its photographs' numbers taken out, as the template asks ("delete the photographs and their numbers"):
 * "… Please refer to Photographs 0353, 0355 and 0356." → "… Please refer to Photographs."
 */
export function withoutPhotoNumbers(text: string): string {
  return text
    .replace(/((?:Please )?refer to Photo(?:graph)?s?)[\s.:]*(?:\d[\d\s,&\u2013-]*(?:(?:to|and)\s+\d[\d\s,&\u2013-]*)*)+\.?/gi, "$1.")
    .replace(/\s+\./g, ".")
    .trim();
}

/** ... and without the whole reference, which says nothing once its numbers are gone. The office's own second reports leave it out. */
export function withoutPhotoReferences(text: string): string {
  return withoutPhotoNumbers(text)
    .replace(/\s*\(\s*(?:please )?refer to Photo(?:graph)?s?[\s.]*\)/gi, "")
    .replace(/([,;]?)\s*\bPlease refer to Photo(?:graph)?s?\s*(?:\.|$)/gi, (_all, comma: string) => (comma ? "." : ""))
    // The Public Assets template writes it without "Please": then only a sentence of its own is one.
    .replace(/(^|[.!?:])\s*Refer to Photo(?:graph)?s?\s*(?:\.|$)/g, "$1")
    .trim();
}

/** Public Assets: where a survey starts and which way it goes. Printed as it is, above the first heading of its part. */
export const SURVEY_WALK = /^(?:The following observations (?:commenced|proceeded)|The road \/ lane runs)\b/i;

/** "The most significant items are:": a sentence that only introduces the items under it. */
const INTRODUCTION = /(^|[.!?]["”)]?\s+)([A-Z][^.!?]*\b(?:items?|defects?|cracks?|damages?|observations?|following|follows)\b[^.!?]*:)$/;
/** A paragraph's own words, and the introduction it ends with: an update is about the words, and the introduction belongs right above its items. */
export function introductionOf(text: string): { words: string; introduces: string } {
  const m = INTRODUCTION.exec(text);
  return m ? { words: text.slice(0, m.index + m[1]!.length).trim(), introduces: m[2]! } : { words: text, introduces: "" };
}

/** "one", "two" … "nine", then digits (the template: "If more than 9 items, use digits ie. 10, 11, 12"). */
export const countWord = (n: number) => (n >= 1 && n <= 9 ? ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][n - 1]! : String(n));

/** The template's update wording: "No visible significant change except for two items." */
export const exceptForItems = (n: number) => `No visible significant change except for ${countWord(n)} item${n === 1 ? "" : "s"}.`;

/** What prints for a paragraph the inspector gave no answer for: the reviewer sees it before the report goes out. */
const NOT_RECORDED = "Not recorded at this inspection.";

// A note that already says what the answer says is not introduced with the answer a second time ("Removed. The shed has been removed.").
const SAYS_REPAIRED = /\brepair/i;
const SAYS_REMOVED = /\b(?:removed|demolished|dismantled|taken (?:down|away|out)|no longer|gone)\b/i;
const SAYS_NOT_INSPECTED = /\bnot (?:be )?(?:inspected|accessed|accessible|viewed|seen)\b|\bno access\b|\binaccessible\b|\bprevented access\b/i;

/** Words that only say which one or how many: "the old fence at the front", "2 pickets", "the left-hand side of the wall". */
const WHICH_ONE = new Set(("the a an this these its of in on at to near along one two three four five six seven eight nine ten both all some several many most half part parts " +
  "section sections piece pieces side sides end ends corner corners top bottom front rear back left right hand upper lower north south east west northern southern eastern western " +
  "whole entire old existing original previous small large big first second").split(" "));
/** ... and what it is made of or was like, which the original may have worded differently. */
const KIND = /^(?:timber|wood(?:en)?|metal|steel|iron|brick|concrete|glass|plastic|loose|broken|damaged|cracked)$/i;
/** Words that say more than which thing it is: the note is then left as it was typed. */
const SAYS_MORE = /\b(?:no|not|none|never|now|is|are|was|were|be|been|being|has|have|had|there|here|which|that|it|they|still|only|also|can|could|will|would|new|same|by|for|with|without|from)\b/i;
/** "most of the pickets", "part of the fence". */
const SOME_OF = /^(?:the )?(part|section|piece|one|1|parts|sections|pieces|both|several|many|two|three|four|five|six|seven|eight|nine|ten|\d+|half|most|all|some) of /i;
const stem = (word: string) => word.toLowerCase().replace(/s$/, "").replace(/e$/, "");

/**
 * "The garage" → "The garage has been removed.", "2 pickets" → "2 pickets have been removed.": a note that only names what was removed (or
 * repaired) is finished into a sentence. "" when it says anything else. The thing itself has to be in the original (`about`: its heading and
 * its paragraph), and the other words there too, or only say which one; after "the" they may be any ("the neighbour's shed").
 */
function finishedNote(note: string | undefined, about: string, done: "removed" | "repaired"): string {
  const own = new Set((about.toLowerCase().match(/[a-z]+/g) ?? []).map(stem));
  const things = inside((note ?? "").replace(/\s*\n\s*/g, ", ")).split(/\s*(?:,|&|\band\b)\s*/).filter(Boolean);
  const onlyNamed = (thing: string) => {
    const words = thing.match(/[a-z0-9]+/gi) ?? [];
    const name = headOf(thing).match(/[a-z]+/gi)?.pop() ?? "";
    const theOne = /^the /.test(thing) && words.length <= 6 && !/ (?:the|an?|this|these|its|his|her|their|our|my)\b/.test(thing);
    return !SAYS_MORE.test(thing) && !LOCATION_STARTS_WITH_PREPOSITION_RE.test(thing) && !(things.length > 1 && KIND.test(name)) // "timber and brick fence"
      && own.has(stem(name)) && !WHICH_ONE.has(name.toLowerCase()) && !/^(?:areas?|places?|cent(?:re|er)|middle|\w{3,}(?:ed|ly))$/i.test(name)
      && words.every((w) => /^\d+$/.test(w) || WHICH_ONE.has(w.toLowerCase()) || KIND.test(w) || own.has(stem(w)) || (theOne && !/ed$/i.test(w)));
  };
  if (things.length === 0 || !things.every((thing) => onlyNamed(thing.replace(SOME_OF, "")))) return "";
  const [thing] = things as [string];
  const amountOf = SOME_OF.exec(thing)?.[1]?.toLowerCase();
  // "part of the pickets has", "two of the pickets have", "most of the fence has", "most of the pickets have".
  const several = things.length > 1 || (amountOf && !/^(?:half|most|all|some)$/.test(amountOf) ? !/^(?:part|section|piece|one|1)$/.test(amountOf) : isPlural(thing.replace(SOME_OF, "")));
  const first = /^(?:section|piece) of /i.test(thing) ? `a ${thing}` : HAS_ARTICLE.test(thing) || /^(?:both|all|most|half|parts?|sections|pieces)\b/i.test(thing) ? thing : withThe(thing);
  return `${capitalize(joinList([first, ...things.slice(1)]))} ${several ? "have" : "has"} been ${done}.`;
}

/** The inspector's comments on one paragraph as they were typed: the note, then the further ones. */
const commentsOf = (a: ParagraphAnswer | undefined): string[] => [a?.note, ...(a?.moreNotes ?? [])].filter((t): t is string => !!typedSentences(t));

/**
 * The update for one original paragraph, before any reviewer rewording. `exceptFor`: the changed items its "no change" leaves out. `about`:
 * what the original says there, for a note that only names the thing. `newItems`: how many new items were recorded with it; they print right
 * after it, so "Changed" needs no words of its own then.
 */
export function generatedNow(a: ParagraphAnswer | undefined, exceptFor = 0, about = "", newItems = 0): string {
  const note = commentsOf(a).map(typedSentences).join(" ");
  const done = (says: RegExp, what: "repaired" | "removed") => {
    const said = commentsOf(a).map((t) => (says.test(typedSentences(t)) ? "" : finishedNote(t, about, what)) || typedSentences(t)).join(" ");
    return says.test(said) ? said : join(capitalize(`${what}.`), said);
  };
  switch (a?.status) {
    case "no_change":
      return join(exceptFor ? exceptForItems(exceptFor) : "No visible significant change.", note);
    case "changed":
      return note || (exceptFor ? exceptForItems(exceptFor) : newItems ? "" : "Changed since the previous inspection.");
    case "repaired":
      return done(SAYS_REPAIRED, "repaired");
    case "removed":
      return done(SAYS_REMOVED, "removed");
    case "not_accessible":
      return SAYS_NOT_INSPECTED.test(note) ? note : join("Not accessible at the time of this inspection.", note);
    case "inspected_now":
      return note || "Inspected at this inspection.";
    default:
      return NOT_RECORDED;
  }
}

// ---------------------------------------------------------------- New items ----------------------------------------

/** What the answer to "Visible in the original photos?" adds. "No" adds nothing: a new item is what the report takes it for. */
const PRE_EXISTING_SENTENCE: Record<PreExisting, string> = {
  no: "",
  yes: "This appears to be visible in the photographs of the previous report.",
  unsure: "It could not be determined from the photographs of the previous report whether this was present at the previous inspection.",
};

const amount = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
const size = (n: number | undefined) => (n === undefined || !Number.isFinite(n) || n <= 0 ? "" : n >= 1000 ? amount(+(n / 1000).toFixed(2), "metre") : amount(+n.toFixed(2), "millimetre"));

/** The phone's list of new items, as a sentence says them. */
const ITEM_PHRASE: Record<string, string> = {
  "crack": "a crack",
  "chip / spall": "a chip or spall",
  "damage": "damage",
  "stain / water mark": "a stain or water mark",
  "movement / gap": "movement or a gap",
};
const SAYS_IS = /\b(?:is|are|was|were|has|have)\b/i;
const HAS_ARTICLE = /^(?:an?|the|some|several|many|numerous|multiple|various|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b/i;
/** Things that are not counted: "there is cracking", "there is water damage". */
const NOT_COUNTED = /(?:damage|corrosion|mou?ld|moisture|damp|dampness|efflorescence|movement|displacement|subsidence|settlement|deterioration|erosion|condensation|leakage|litter|debris|rubbish|rust|rot|decay|wear|tear|moss|vegetation|water|gas|paint|render|mortar|grout)$/i;
const COUNTED_ING = /(?:opening|railing|ceiling|awning|fitting|building|covering)$/i;
/** The thing itself in a typed phrase: "loose bricks" of "loose bricks to the parapet", "new paving" of "new paving constructed of concrete". */
const headOf = (phrase: string) =>
  phrase.split(/,|\s(?:to|in|into|on|at|of|between|near|along|with|without|from|around|under|over|above|below|behind|inside|outside|across|through|due|where|that|which|and|or)\s/i)[0]!.trim()
    .replace(/\s+(?!(?:shed|bed)$)(?:[a-z]+ed|broken|built|made|bent|torn|worn)$/i, "")
    .replace(/(\w*[^\Wsui]s)\s+[a-z]+ing$/i, "$1");
const isPlural = (phrase: string) => /s$/i.test(headOf(phrase)) && !/(?:ss|us|is|\bgas)$/i.test(headOf(phrase));

/** "there are dents", "there is cracking", "there is a broken vent cover". */
function thereIs(phrase: string): string {
  const head = headOf(phrase);
  const bare = HAS_ARTICLE.test(phrase) || isPlural(phrase) || NOT_COUNTED.test(head) || (/ing$/i.test(head) && !COUNTED_ING.test(head));
  return `there ${isPlural(phrase) ? "are" : "is"} ${bare ? "" : `${article(phrase)} `}${phrase}`;
}

/**
 * A place as it was typed, each part of it on its own ("Warehouse, North wall" -> "warehouse, north wall"). A street number reads as the
 * templates have it ("at No. 9"), also when only the number was typed: public assets are asked for the street number.
 */
function placeWords(typed: string | undefined): string {
  const text = typedPhrase(typed ?? "").replace(/^[\s,\u2013-]+|[\s,\u2013-]+$/g, "");
  if (/^\d+[a-z]?$/i.test(text)) return `No. ${text}`;
  return text
    .replace(/(\d[A-Z]|(?<=\s)[A-Z])(?![\w'])|\b([A-Z]{1,2})(?=\d)/g, `$1$2${KEEP_CAPITAL}`) // "12A Smith Street", "Block B", "Column C4"
    .split(/(\s*,\s*(?!\d{3}\b)|\s+[-\u2013]\s+)/)
    .map((part, i) => (i % 2 ? part : inside(part)))
    .join("")
    .replace(/\bno\.?\s*(?=\d)/gi, "No. ");
}

const PART_ENDS = String.raw`(?=$|,|\s[-\u2013]\s|\s(?:in|on|at|near|to|and|or|of|by|from|beside|behind|above|below|under|over|opposite|outside|inside|next|facing)\b)`;
/** A name takes no "the": "At unit 3", "At No. 9", "At 12 Smith Street", "At both sides of the gate" -- but "At the level 2 corridor". */
const IS_NAME = new RegExp([
  String.raw`^(?:all|both|each|every|several|some|various|most|many|multiple|one|two|three|four|five|six)\b`,
  String.raw`^(?:Nos?\.|\d[\d,.]*[A-Za-z]?(?:\s*[-\u2013/]\s*\d+[A-Za-z]?)?)\s`,
  String.raw`^(?:(?!(?:of|in|on|at|to|near|by|from|the|and|or|between|outside|inside|opposite|behind|beside|above|below|under|over|facing|next)\s)[^\s,]+\s){1,4}(?:\d+[A-Za-z]?|[A-Z]{1,2}\d*)${PART_ENDS}`,
  String.raw`^(?:[A-Z][\w']*\s)+(?:Street|St|Road|Rd|Avenue|Ave|Crescent|Cres|Parade|Grove|Boulevard)${PART_ENDS}`,
].join("|"));
const the = (words: string) => (IS_NAME.test(words) ? words : withThe(words));
/** More ways to begin a place than the ordinary forms' own list has. */
const BEGINS_A_PLACE = /^(?:by|against|to|from|towards?|beneath|underneath|alongside|throughout|halfway|midway)\s/i;

/** "At the south end" / "Above the front window" / "At the warehouse, north wall," / "" when no place was given. */
function atPlace(location: string | undefined): string {
  const where = placeWords(location);
  if (!where) return "";
  return `${LOCATION_STARTS_WITH_PREPOSITION_RE.test(where) || BEGINS_A_PLACE.test(where) ? capitalize(where) : `At ${the(where)}`}${/,(?!\d{3}\b)/.test(where) ? "," : ""}`;
}

/** What a new item is, as it was picked or typed: "" while "Other" is picked and nothing is typed for it. */
export const newItemName = (o: Pick<NewObservation, "defectType">): string => (o.defectType ?? "").replace(/^(?:__other__:|other$)/i, "");

/** A new item as the office words it: "At the south end there are dents to the cladding." */
export function generatedObservation(o: NewObservation): string {
  const place = atPlace(o.location);
  const element = inside(o.element);
  const typed = inside(newItemName(o));
  const dims = [size(o.widthMm) && `${size(o.widthMm)} wide`, size(o.lengthMm) && `${size(o.lengthMm)} long`].filter(Boolean).join(" and ");
  let said: string;
  let measured = "";
  if (typed === "missing" || SAYS_IS.test(typed)) {
    // "the vent cover is broken", "the downpipe is missing": the measurements stand on their own.
    const what = element ? the(element) : "an item";
    said = typed === "missing" ? `${what} ${isPlural(what) ? "are" : "is"} missing`
      : /^(?:is|are|was|were|has|have)\b/i.test(typed) ? `${what} ${typed}`
      : HAS_ARTICLE.test(typed) || /^there\b/i.test(typed) ? typed : `the ${typed}`;
    measured = dims ? `It is approximately ${dims}.` : "";
  } else {
    const phrase = ITEM_PHRASE[typed];
    // The element, unless the place or the typed words name it already ("at the southwest corner downpipe there are dents").
    const named = `${place} ${typed}`.toLowerCase();
    const to = element && !named.includes(element.toLowerCase()) ? ` to ${the(element)}` : "";
    said = `${phrase ? `there is ${phrase}` : typed ? thereIs(typed) : "there is a new item"}${to}${dims ? ` approximately ${dims}` : ""}`;
  }
  return join(sentence(join(place, said)), measured, typedSentences(o.notes), o.preExisting ? PRE_EXISTING_SENTENCE[o.preExisting] : "");
}

export const observationText = (o: NewObservation) => (o.wording?.trim() ? o.wording.trim() : generatedObservation(o));

// ---------------------------------------------------------------- What is in the way now ----------------------------------------

/** The phone's answer for "nothing is in the way", alone. */
export const NOT_OBSCURED = "Not obscured";
const OTHER = "__other__:";
/** What was typed for "Other", without the words the sentence says itself. */
const typedObscured = (t: string) => inside(t.replace(/^\s*sections?\s+(?:were\s+|was\s+|are\s+)?obscured\s+by\s+/i, ""));

/** What is in the way now, in a sentence's words: "vegetation and a parked car". As picked on the phone, or as typed on app 1.4.0. */
export function obscuredWords(a: PostDilapAnswers | undefined): string {
  if (!a?.obscuredNow) return typedObscured(a?.obscuredBy ?? "");
  const picked = a.obscuredNow.filter((v) => v !== NOT_OBSCURED && v !== "other");
  // "Equipment / machinery" is two things in the sentence, as in the ordinary report of a commercial property.
  return joinList(picked.flatMap((v) => (v.startsWith(OTHER) ? [typedObscured(v.slice(OTHER.length))] : obstructionPhrase(v).split(/\s+\/\s+/))).filter(Boolean));
}

/** "Sections were obscured by stored goods." -- the original reports' own phrase. */
export function generatedObscured(a: PostDilapAnswers | undefined): string {
  const by = obscuredWords(a);
  return by ? sentence(`Sections were obscured by ${by}`) : "";
}
export const obscuredText = (a: PostDilapAnswers | undefined) => (a?.introWording?.trim() ? a.introWording.trim() : generatedObscured(a));

/** The same answer as the reviewer sees and corrects it: not answered, not obscured, or obscured by these words. */
export function obscuredAnswer(a: PostDilapAnswers): { state: "" | "no" | "yes"; by: string } {
  const picked = a.obscuredNow;
  if (!picked) return a.obscuredBy?.trim() ? { state: "yes", by: a.obscuredBy } : { state: "", by: "" };
  if (picked.includes(NOT_OBSCURED)) return { state: "no", by: "" };
  const typed = picked.find((v) => v.startsWith(OTHER))?.slice(OTHER.length) ?? "";
  // Words typed here stay as they are typed; the phone's buttons read as the sentence has them.
  return { state: picked.length ? "yes" : "", by: picked.every((v) => v === "other" || v.startsWith(OTHER)) ? typed : obscuredWords(a) };
}
export const withObscured = (a: PostDilapAnswers, state: "" | "no" | "yes", by = ""): PostDilapAnswers => ({
  ...a, obscuredBy: undefined, obscuredNow: state === "no" ? [NOT_OBSCURED] : state === "yes" ? ["other", ...(by ? [`${OTHER}${by}`] : [])] : undefined,
});

// ---------------------------------------------------------------- The scope and the limitations ----------------------------------------

/** What the inspector found different about the scope, for SCOPE OF INSPECTION AND COMMENTS; "" when it is the same. */
export const scopeDifference = (a: PostDilapAnswers | undefined): string => (a?.scope === "different" ? typedSentences(a.scopeNote) : "");
/** What limited the inspection, for NOTES ("no access due to locked room or shed", as the template has it there); "" when nothing did. */
export const limitationsText = (a: PostDilapAnswers | undefined): string => (a?.limitations === "yes" ? typedSentences(a.limitationsNote) : "");

// ---------------------------------------------------------------- One section ----------------------------------------

/** One printed paragraph: the original (without photo numbers), the 2nd inspection's update (3rd inspection only) and the bold update. */
export interface ParagraphBlock {
  paragraph: BaselineParagraph;
  original: string;
  /** The end of the original that introduces the items under it ("The most significant items are:"): it prints after the updates. */
  introduces: string;
  /** The 2nd inspection's update, printed in italics ("" unless the original is itself a post-dilapidation report). */
  prior: string;
  answer: ParagraphAnswer | undefined;
  /** The sentence the report uses when the reviewer has not reworded it. */
  generated: string;
  /** What this inspection says about it; "" when there is nothing to say (no answer yet, or a line that is only printed). */
  update: string;
  /** The bold text that prints: the update, or a note that there is no answer. */
  now: string;
  /** Those that repeat an original one, in the originals' order, then the others. */
  newPhotos: string[];
  /** The original photos printed for comparison (only with the "show the original photo" switch on): the ones that were taken again, or all. */
  originalPhotos: BaselinePhoto[];
  /** The new items that print right after this paragraph. */
  newItems: ObservationBlock[];
}

/** A new item. `originalPhotos`: the original photos printed with it for comparison. */
export interface ObservationBlock {
  observation: NewObservation;
  text: string;
  photos: string[];
  originalPhotos: BaselinePhoto[];
}

export interface SectionModel {
  section: BaselineSection;
  /** "Sections were obscured by …", when there is no update it can be part of. */
  obscured: string;
  sectionPhotos: string[];
  paragraphs: ParagraphBlock[];
  /** The new items at the end of the section: those that were not recorded with one of its paragraphs. */
  observations: ObservationBlock[];
  /** Every new photo of the section, in print order: the section's "Please refer to Photographs X to Y." covers them all. */
  allPhotos: string[];
}

/** The new photos that repeat an original one, in the order of the originals; last, those whose original has been taken out of the report since. */
export function afterPhotos(after: Record<string, string[]> | undefined, originals: BaselinePhoto[]): string[] {
  return [...new Set([...originals.map((p) => p.id), ...Object.keys(after ?? {})])].flatMap((id) => after?.[id] ?? []);
}

/** Not visible in the previous photos: a new item is what the report takes it for. */
const isNew = (o: NewObservation) => o.preExisting !== "yes";
const recordedWith = (a: PostDilapAnswers | undefined, p: BaselineParagraph) => (a?.newObservations ?? []).filter((o) => o.paragraphId === p.id);
/** Is the original photo printed with it? At the end of a section unless it is switched off; with a paragraph, that one's own switch shows them. */
export const showsOriginal = (o: NewObservation): boolean => (o.paragraphId ? o.showOriginal === true : o.showOriginal !== false);

/**
 * The items a section's one general "No visible significant change" has to leave out: the new observations, and what the original
 * described and is no longer so (changed, removed). A repaired item is not counted, and neither is one the previous photos already show; a
 * change that is told by new items alone is those items.
 */
function changedItems(section: BaselineSection, a: PostDilapAnswers | undefined): number {
  const noLonger = section.paragraphs.filter((p) => {
    const answer = a?.paragraphs?.[p.id];
    return p.kind === "item" && /^(?:changed|removed)$/.test(answer?.status ?? "") && (commentsOf(answer).length > 0 || !!answer?.wording?.trim() || !recordedWith(a, p).some(isNew));
  });
  return noLonger.length + (a?.newObservations ?? []).filter(isNew).length;
}

/** Where the items under a general paragraph end; the sentence that introduces them may stand between, on its own. */
function lastUnder(paragraphs: BaselineParagraph[], i: number): number {
  let last = i;
  if (paragraphs[i]!.kind === "overview") for (let j = i + 1; paragraphs[j]?.kind === "item" || paragraphs[j]?.kind === "info"; j += 1) if (paragraphs[j]!.kind === "item") last = j;
  return last;
}

/** `third`: the original is itself a post-dilapidation report (that template's example keeps "Please refer to Photographs."). */
export function sectionModel(section: BaselineSection, answers: PostDilapAnswers | undefined, opts: { excluded?: Set<string>; third?: boolean } = {}): SectionModel {
  const keep = (urls: string[] | undefined) => (urls ?? []).filter((u) => !opts.excluded?.has(u.split("?")[0]!));
  const parts = (p: BaselineParagraph) => {
    const text = opts.third ? withoutPhotoNumbers(p.text) : withoutPhotoReferences(p.text);
    return p.kind === "info" || section.id === DESCRIPTION_ID ? { words: text, introduces: "" } : introductionOf(text);
  };
  // Only where one paragraph speaks for all the items: the section's one general paragraph, or the one that introduces them. With several,
  // "except for one item" would not say which of them it is about.
  const general = section.paragraphs.filter((p) => p.kind === "overview");
  const introducing = general.filter((p) => parts(p).introduces);
  const speaks = general.length === 1 ? general[0] : introducing.length === 1 ? introducing[0] : undefined;
  const exceptFor = speaks ? changedItems(section, answers) : 0;
  const asked = section.paragraphs.filter((p) => p.kind !== "info");
  const obscured = obscuredText(answers);
  const block = (o: NewObservation, beside: BaselinePhoto[]): ObservationBlock => ({
    observation: o, text: observationText(o), photos: keep(o.photos), originalPhotos: showsOriginal(o) ? (beside.length ? beside : section.photos).slice(0, 4) : [],
  });
  // A new item stands with what it was recorded with: right after an item, or after the items a general paragraph has under it. (From the end:
  // an item's own come before those of the general paragraph.)
  const newItems = section.paragraphs.map((): ObservationBlock[] => []);
  for (let i = section.paragraphs.length - 1; i >= 0; i -= 1) {
    const p = section.paragraphs[i]!;
    newItems[lastUnder(section.paragraphs, i)]!.push(...recordedWith(answers, p).map((o) => block(o, p.photos)));
  }
  const paragraphs = section.paragraphs.map((p, i): ParagraphBlock => {
    const a = answers?.paragraphs?.[p.id];
    const reworded = a?.wording?.trim();
    const { words, introduces } = parts(p);
    const own = recordedWith(answers, p);
    // A general paragraph speaks for the new items recorded with it, also where it does not speak for the whole section.
    const except = p === speaks ? exceptFor : p.kind === "overview" ? own.filter(isNew).length : 0;
    const generated = p.kind === "info" ? "" : generatedNow(a, except, `${section.title} ${p.text} ${p.priorUpdate ?? ""}`, own.length);
    // The description of the property says nothing when nothing changed; nor does an answer its page no longer asks for (`form`), but for the
    // comment typed with it.
    const said = reworded || (section.id === DESCRIPTION_ID && (a?.status === "no_change" || answers?.form === 2) ? typedSentences(a?.note) : generated);
    const answered = p.kind !== "info" && !!(a?.status || reworded);
    const inTheWay = p === asked[0] && !said.includes(obscured) ? obscured : "";
    const update = join(answered ? said : "", inTheWay);
    // The description is not asked about any more (its page asks for the scope and the limitations): app 1.4.0 did.
    const asks = p.kind !== "info" && !(section.id === DESCRIPTION_ID && answers?.form === 2);
    const repeated = p.photos.filter((photo) => keep(a?.after?.[photo.id]).length > 0);
    return {
      paragraph: p, original: words, introduces, prior: withoutPhotoReferences(p.priorUpdate ?? ""), answer: a, generated, update,
      now: answered || !asks ? update : join(NOT_RECORDED, inTheWay),
      newPhotos: keep([...afterPhotos(a?.after, p.photos), ...(a?.photos ?? [])]),
      originalPhotos: !a?.showOriginal ? [] : repeated.length ? repeated : p.photos,
      newItems: newItems[i]!,
    };
  });
  const observations = (answers?.newObservations ?? []).filter((o) => !section.paragraphs.some((p) => p.id === o.paragraphId)).map((o) => block(o, section.photos));
  const sectionPhotos = keep([...afterPhotos(answers?.after, section.photos), ...(answers?.sectionPhotos ?? [])]);
  const photosOf = (items: ObservationBlock[]) => items.flatMap((o) => o.photos);
  return {
    section,
    obscured: asked.length ? "" : obscured,
    sectionPhotos,
    paragraphs,
    observations,
    allPhotos: [...sectionPhotos, ...paragraphs.flatMap((b) => [...b.newPhotos, ...photosOf(b.newItems)]), ...photosOf(observations)],
  };
}

/** Nothing to answer and no photos: only lines the office set to "Only printed". The phone does not list such a section. */
export const onlyPrinted = (s: BaselineSection): boolean =>
  s.paragraphs.length > 0 && s.photos.length === 0 && s.paragraphs.every((p) => p.kind === "info" && p.photos.length === 0);

/** The previous report's NOTES: an opinion is given on them like on every other section; they print under the one NOTES heading at the end. */
export const isNotes = (s: Pick<BaselineSection, "group">): boolean => /^NOTES?$/i.test(s.group ?? "");

/** Outside or inside: the band a section stands in, also under a heading of its own in it ("OFFICES AND STAFF FACILITIES"). */
export const bandOf = (s: Pick<BaselineSection, "group" | "band">): string => (s.band ?? s.group).toUpperCase();
/** The heading sections are listed under: "INTERNAL · Ground Floor". A floor that stands under its area is not part of it. */
export const groupOf = (s: Pick<BaselineSection, "group" | "level" | "levelBelow">): string => `${s.group}${s.level && !s.levelBelow ? ` \u00b7 ${s.level}` : ""}`;
/** What a section is called there: "Kitchen", "Warehouse (Ground Floor)". */
export const titleOf = (s: Pick<BaselineSection, "title" | "level" | "levelBelow">): string => (s.level && s.levelBelow ? `${s.title} (${s.level})` : s.title);

/** An original section in a list of sections alone: "Kitchen (Ground Floor)", "Warehouse - floors (Ground Floor)". */
export function originalSectionName(s: Pick<BaselineSection, "group" | "band" | "title" | "level">): string {
  if (isNotes(s)) return "Notes of the previous report";
  // "WAREHOUSE AND PRODUCTION AREAS - FLOORS": the same areas stand under "... - WALLS, WINDOWS AND DOORS" as well.
  const of = s.band && s.title.toUpperCase() !== s.group.toUpperCase() ? / - (.+)$/.exec(s.group)?.[1] : undefined;
  return `${s.title}${of ? ` - ${of.toLowerCase()}` : ""}${s.level ? ` (${s.level})` : ""}`;
}

/** Those names by section key: the phone sends "Bathroom" for the one on each floor. Still the same name: with its heading. */
export function originalNames(original: Pick<InspectionOriginal, "sections">): Map<string, string> {
  const all = original.sections.map(originalSectionName);
  return new Map(original.sections.map((s, i) => [`${POST_DILAP_PREFIX}${s.id}`, all.indexOf(all[i]!) === all.lastIndexOf(all[i]!) ? all[i]! : `${all[i]} \u00b7 ${s.group}`]));
}

/** An inspection with its sections under those names. */
export function withOriginalNames<T extends { sections: FormSection[] }>(inspection: T, original: Pick<InspectionOriginal, "sections">): T {
  const names = originalNames(original);
  return { ...inspection, sections: inspection.sections.map((s) => { const name = names.get(s.key ?? s.id); return name ? { ...s, name } : s; }) };
}

/** A section with nothing in it prints nothing, not even its heading. */
export const saysSomething = (m: SectionModel): boolean => m.paragraphs.length + m.observations.length + m.allPhotos.length > 0 || !!m.obscured;

/** The section's report text as plain lines (saved as the section's reportText, so search and "has text" checks work). */
export function sectionReportText(m: SectionModel): string {
  const lines: string[] = [];
  if (m.obscured) lines.push(m.obscured);
  for (const b of m.paragraphs) lines.push(join(b.original, b.prior, b.now, b.introduces), ...b.newItems.map((o) => o.text));
  for (const o of m.observations) lines.push(o.text);
  return lines.filter(Boolean).join("\n\n");
}

/** The original section a `pd_` key answers (the Description is shaped as a one-paragraph section). */
export function originalSectionFor(original: InspectionOriginal, key: string): BaselineSection | undefined {
  const id = baselineIdOf(key);
  if (id === DESCRIPTION_ID) {
    const text = original.meta.descriptionOverview?.trim();
    const prior = original.meta.descriptionPriorUpdate?.trim();
    return { id, group: "DESCRIPTION", title: "Description and Overview", notInspected: false, photos: [], pages: [], paragraphs: text || prior ? [{ id, text: text ?? "", ...(prior ? { priorUpdate: prior } : {}), kind: "overview", photoRefs: [], photos: [] }] : [] };
  }
  return original.sections.find((s) => s.id === id);
}

/** What one section of a post-dilapidation inspection prints, with `answers` in place of its saved ones (the reviewer's edits). */
export function modelFor(original: InspectionOriginal, s: Pick<FormSection, "id" | "key" | "answers" | "excludedPhotoUrls">, answers = (s.answers ?? undefined) as PostDilapAnswers | undefined): SectionModel | null {
  const section = originalSectionFor(original, s.key ?? s.id);
  if (!section) return null;
  return sectionModel(section, answers, { excluded: new Set((s.excludedPhotoUrls ?? []).map((u) => u.split("?")[0]!)), third: !!original.meta.firstReport });
}

const OUTSIDE = /external|outside|garage|carport|car ?park|parking|driveway|yard|garden|shed|fence|pergola/i;
const INSIDE = new RegExp([
  "internal|room|kitchen|bath|bed|laundry|living|toilet|ensuite|hall|office|gym|stair|lounge|dining|study|basement|cellar|attic|pantry|wardrobe",
  "corridor|passage|foyer|reception|lobby|landing|warehouse|production|mezzanine|amenities", // apartment buildings and commercial properties
  String.raw`\b(?:unit|apartment|flat|suite|shop|tenancy|level) \d`,
].join("|"), "i");
/** An area the inspector added that the original did not have (a custom section), by its name: inside ("Unit 5", "Mezzanine") or outside ("Garden shed")? */
export const isInternalArea = (s: Pick<FormSection, "key" | "name">): boolean => {
  const name = `${s.key ?? ""} ${s.name ?? ""}`;
  return INSIDE.test(name) && !OUTSIDE.test(name);
};

/** What the phone asks a comment for with these answers ("Changed" says nothing without what has changed: a comment, or a new defect). */
/** What was recorded in a section, in a few words for the list on the inspector's own page: "1 changed · 2 new defects". */
export function recordedInWords(a: PostDilapAnswers | undefined): string {
  const said = Object.values(a?.paragraphs ?? {}).map((p) => p.status);
  const count = (status: ParagraphStatus) => { const n = said.filter((s) => s === status).length; return n && `${n} ${STATUS_LABEL[status].toLowerCase()}`; };
  const defects = a?.newObservations?.length ?? 0;
  return [
    a?.scope && (a.scope === "same" ? "Same scope" : "Different scope"),
    a?.limitations === "yes" && "limitations",
    ...(["changed", "repaired", "removed", "not_accessible", "inspected_now"] as const).map(count),
    defects > 0 && `${defects} new defect${defects === 1 ? "" : "s"}`,
  ].filter(Boolean).join(" \u00b7 ") || (said.includes("no_change") ? STATUS_LABEL.no_change : "");
}

const COMMENT_ON: Partial<Record<ParagraphStatus, string>> = { changed: "what has changed", removed: "what was removed", inspected_now: "what was seen" };

/**
 * What the inspector left open, for the reviewer's "still to complete" note: the same rules as the phone's "Not finished yet" (its
 * services/postDilap.ts). A paragraph or an item the reviewer has worded needs no words from the inspector. What app 1.4.0 did not ask
 * (`form`) is not missing from its answers.
 */
export function unanswered(section: BaselineSection, a: PostDilapAnswers | undefined): string[] {
  const out: string[] = [];
  const description = section.id === DESCRIPTION_ID;
  if (description && a?.form === 2) {
    if (!a.scope) out.push('"Is the scope the same?" not answered');
    else if (a.scope === "different" && !a.scopeNote?.trim()) out.push("The scope is different, without saying what is different");
    if (!a.limitations) out.push('"Are there any limitations?" not answered');
    else if (a.limitations === "yes" && !a.limitationsNote?.trim()) out.push("There are limitations, without saying which");
    return out;
  }
  section.paragraphs.forEach((p, i) => {
    if (p.kind === "info") return;
    const answer = a?.paragraphs?.[p.id];
    const about = answer?.status && COMMENT_ON[answer.status];
    const told = commentsOf(answer).length > 0 || !!answer?.wording?.trim() || (answer?.status === "changed" && recordedWith(a, p).length > 0);
    if (!answer?.status) out.push(`Paragraph ${i + 1} has no answer`);
    else if (about && !told) out.push(`Paragraph ${i + 1}: "${STATUS_LABEL[answer.status]}" without a comment on ${about}`);
  });
  const names = newItemTitles(section, a?.newObservations ?? []);
  (a?.newObservations ?? []).forEach((o, i) => {
    const worded = !!o.wording?.trim();
    const beside = section.paragraphs.some((p) => p.id === o.paragraphId) ? a?.paragraphs?.[o.paragraphId!] : undefined;
    const shown = !!o.photos?.length || !!beside?.photos?.length || afterPhotos(beside?.after, []).length > 0;
    const needs = [!worded && !o.location?.trim() && "where it is", !worded && !newItemName(o).trim() && "what it is", !shown && "a photo"].filter((x): x is string => !!x);
    if (needs.length) out.push(`${names[i]} still needs ${joinList(needs)}`);
    if (!o.preExisting) out.push(`${names[i]}: "visible in the original photos?" not answered`);
  });
  if (!description && !isNotes(section) && a?.form === 2 && (obscuredAnswer(a).state === "" || (obscuredAnswer(a).state === "yes" && !obscuredWords(a)))) out.push('"Is the area obscured now?" not answered');
  return out;
}

/** What each new item is called, as the phone counts them: "Paragraph 2, new defect 1" with a paragraph, "New observation 1" at the end. */
export function newItemTitles(section: BaselineSection, items: NewObservation[]): string[] {
  const counted = new Map<number, number>();
  return items.map((o) => {
    const at = section.paragraphs.findIndex((p) => p.id === o.paragraphId);
    counted.set(at, (counted.get(at) ?? 0) + 1);
    return at < 0 ? `New observation ${counted.get(at)}` : `Paragraph ${at + 1}, new defect ${counted.get(at)}`;
  });
}

// ---------------------------------------------------------------- Dates ----------------------------------------

/** "Friday, 14 June 2024" → "14 June 2024". */
export const shortDate = (text: string | null | undefined): string => (text ?? "").replace(/^[A-Za-z]+day,?\s+/, "").trim();

const STARTS_WITH_DATE = /^\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+,?\s+\d{4}\b|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/;
/** "14 June 2024. No visible significant change." -- the 3rd-inspection template starts each update with the date of its inspection. */
export function dated(date: string | null | undefined, update: string): string {
  const day = shortDate(date);
  return !day || !update || STARTS_WITH_DATE.test(update) ? update : `${day}. ${update}`;
}

// ---------------------------------------------------------------- Front matter ----------------------------------------

type Original = Pick<InspectionOriginal, "originalJobNo" | "originalDateText"> & { meta: Pick<BaselineMeta, "scope" | "reportDateText" | "firstReport" | "siteImages" | "extras"> };

/** Which of the three office templates the report follows. */
export interface TemplateVariant {
  /** "ACESPECT Post Dilapidation Public Assets_Office Template Nov 2026". */
  publicAssets: boolean;
  /** "ACESPECT Post Dilapidation_Office Template for 3RD inspection_Nov 2026": the original is itself a post-dilapidation report. */
  third: boolean;
}

export const templateVariant = (o: { meta: { firstReport?: unknown } }, propertyType: string | undefined): TemplateVariant => ({
  publicAssets: propertyType === "public_assets",
  third: !!o.meta.firstReport,
});

/** "Post Dilapidation Report" / "Post Dilapidation Report - Public Assets" -- the cover title. */
export const reportTitleFor = (v: TemplateVariant) => (v.publicAssets ? "Post Dilapidation Report - Public Assets" : "Post Dilapidation Report");

const reportName = (jobNo: string | null | undefined) => `Houspect Report${jobNo ? ` ${jobNo}` : ""}`;

/** "Houspect Report V250001 dated 6 August 2024", or "…, inspection date 30 July 2024": which of the two dates it is, is always said. */
function reportAndDate(jobNo: string | null | undefined, of: { report?: string | null; inspection?: string | null }, wanted: "report" | "inspection"): string {
  const report = shortDate(of.report);
  const inspection = shortDate(of.inspection);
  if (report && (wanted === "report" || !inspection)) return `${reportName(jobNo)} dated ${report}`;
  return `${reportName(jobNo)}${inspection ? `, inspection date ${inspection}` : ""}`;
}

/** The report this one is compared with: the template names it by the date of the report. Where only the inspection's is known, it says so. */
export const originalReportPhrase = (o: Original): string => reportAndDate(o.originalJobNo, { report: o.meta.reportDateText, inspection: o.originalDateText }, "report");

/** "(May 2024)", as the Public Assets template dates the earlier report. */
function monthOf(o: Original): string {
  const m = /([A-Za-z]{3,})\s+(\d{4})/.exec(shortDate(o.meta.reportDateText) || shortDate(o.originalDateText));
  return m ? ` (${m[1]} ${m[2]})` : "";
}

/** Where each of the template's scope sentences starts. An address in them holds full stops of its own ("12 Smith Rd."), so the text is not cut at every one. */
const SCOPE_SENTENCE = /([.!?:]["”)]?)\s+(?=(?:The project works|The scope (?:for|of|is)|This is a (?:post|pre)-?|The initial observations|All new photographs|New observations are|This dilapidation report|The dilapidation report methodology|The report highlights|The report findings|Selected photographs|For a full download|Image of|Site (?:Image|image|Map|map)|Inspector mark|Mark up by|North is)\b)/g;
const scopeSentences = (line: string) => line.replace(SCOPE_SENTENCE, "$1\n").split("\n").map((s) => s.trim()).filter(Boolean);
/** The original's scope sentences that only say how THAT report is made: the new report words them afresh. */
const OWN_REPORT = /^(?:Selected photographs|For a full download|All new photographs|New observations are|This dilapidation report is the result|The dilapidation report methodology|The report highlights|The report findings|This is a (?:post|pre)-?|Image of|Site (?:image|map)|(?:Inspector )?mark[\s-]?up|North is)\b|initial observations in Houspect Report|inspection updates in bold/i;

/** A paragraph of the scope: plain, then bold. */
export interface ScopeParagraph {
  text: string;
  bold?: string;
}

/**
 * SCOPE OF INSPECTION AND COMMENTS, as the template words it. The original's own scope supplies the project works and the scope
 * ("The project works are …", "The scope for inspection is …"); then what the office added for this job, and in bold what the inspector found
 * different (`found`). The template's post-dilapidation sentences follow, the updates' part of them in bold.
 */
export function scopeParagraphs(o: Original, photoCount: number, v: TemplateVariant, found = ""): ScopeParagraph[] {
  const lines = (o.meta.scope ?? "").split(/\n+/).map((line) => scopeSentences(line).filter((s) => !OWN_REPORT.test(s)));
  const works = join(...lines.flat().filter((s) => /^The project works/i.test(s)));
  // Line by line: the areas of a public assets survey ("1. Part A: ...") stay a list.
  const rest = lines.map((line) => join(...line.filter((s) => !/^The project works/i.test(s)))).filter(Boolean);
  const latest = `the latest inspection updates in bold. All new photographs have been provided. New observations are included at the relevant ${v.publicAssets || v.third ? "locations" : "sections"} in the report.`;
  const initial: ScopeParagraph = v.third
    ? {
        // The 3rd-inspection template names both reports by the day of their inspection.
        text: `The initial observations in ${reportAndDate(o.meta.firstReport?.jobNo, { report: o.meta.firstReport?.reportDateText, inspection: o.meta.firstReport?.dateText }, "inspection")}, are provided, then the second inspection updates in ${reportAndDate(o.originalJobNo, { report: o.meta.reportDateText, inspection: o.originalDateText }, "inspection")}, in italics`,
        bold: `followed by ${latest}`,
      }
    : v.publicAssets
      ? { text: `The initial observations in ${reportName(o.originalJobNo)}${monthOf(o)} are provided followed by`, bold: latest }
      : { text: `The initial observations in ${originalReportPhrase(o)}, are provided followed by`, bold: latest };
  const added = typedSentences(o.meta.extras?.scopeChanges);
  const changes: ScopeParagraph[] = added || found ? [{ text: added, bold: found }] : [];
  // "... to the following two areas:" points at the parts further down: an addition printed right after the colon would read as those areas.
  if (changes.length && rest.length) rest[rest.length - 1] = rest[rest.length - 1]!.replace(/:$/, ".");
  return [
    { text: works },
    ...(v.publicAssets
      ? [{ text: join(`This is a post-project inspection (refer pre-project Houspect report${o.originalJobNo ? ` ${o.originalJobNo}` : ""}).`, rest[0]) }, ...rest.slice(1).map((text) => ({ text })), ...changes, initial]
      : changes.length ? [{ text: join(...rest) }, ...changes, initial] : [{ ...initial, text: join(...rest, initial.text) }]),
    { text: "This dilapidation report is the result of a visual inspection on the date noted on the report and is compiled by the Inspector noted on the report. The dilapidation report methodology involves a systematic visual review in line with the scope and terms and conditions of the report. The report highlights inspection findings such as damaged areas, cracks, popped nails, and any other matters which the Inspector feels are noteworthy or material to the context of the report. The report findings within body are by exception– that is only items which are noteworthy or significant are reported on and where appropriate photographed and compiled in this report." },
    { text: `Selected photographs are displayed in this report. For a full download${photoCount ? ` of ${photoCount} photographs` : ""} provided by the Houspect survey please go to the link in the Photographs heading on page 2 of the report.` },
  ].filter((p) => p.text.trim() || p.bold);
}

/** The Public Assets template's lines above the picture of the site with the inspector's mark-up. */
export const siteImageLines = (address: string): string[] => [
  `Image of ${address}`,
  "Inspector mark up of public assets inspection with indications of start-finish and directions of surveys.",
  "North is approximately to the top of the image.",
];
