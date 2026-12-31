import type { AnswerTree, AnswerValue, TemplateField } from "../templateFields";
import { asString, asStringArray, isGateSatisfied, otherAnswerText, withPeriod } from "../templateFields";
import { gradeOf, shortConditionLabel } from "../conditionGrades";
import { saysNothing } from "../saysNothing";

/**
 * The building blocks every report type's wording is written from: reading an
 * answer as its label, joining lists, the condition grade, the defect sentences.
 * They say nothing about WHICH report is being written -- each report type's own
 * file under this folder decides the sentences, and uses these to build them.
 */

export type Composer = (inst: AnswerTree, itemFields: TemplateField[], label: string) => string;

export function optionLabel(itemFields: TemplateField[], key: string, raw: string): string {
  const field = itemFields.find((f) => f.key === key);
  const label = field?.options?.find((o) => o.value === raw)?.label;
  if (label !== undefined) return label;
  // A choice this copy of the form does not have (answered on a newer or older version): its stored value as words
  // ("parked_car" -> "parked car"), never the raw value.
  return field?.options && /^[a-z0-9]+(_[a-z0-9]+)+$/.test(raw) ? raw.replace(/_/g, " ") : raw;
}

export function hasAnswer(v: AnswerValue): boolean {
  return Array.isArray(v) ? v.length > 0 : typeof v === "string" && v !== "";
}

/** The first of `keys` the inspector answered, else the first one this template defines, else the first key -- lets one composer serve every template generation's field names. */
export function keyOf(itemFields: TemplateField[], inst: AnswerTree, keys: string[]): string {
  return (
    keys.find((k) => hasAnswer(inst[k])) ?? keys.find((k) => itemFields.some((f) => f.key === k)) ?? keys[0]
  );
}

/**
 * What an answer says in a sentence: the option's display label, or -- for an
 * "Other" -- what the inspector typed. The forms store a typed Other inline as
 * "__other__:<text>"; older templates had an "Other" option plus a separate
 * "<key>Other" box instead. Both print the typed text. An "Other" with nothing
 * typed returns "" (the caller leaves that clause out): the word "other" on
 * its own is not an answer.
 */
export function labelFor(itemFields: TemplateField[], inst: AnswerTree, key: string, raw: string): string {
  const typed = otherAnswerText(raw);
  if (typed !== undefined) return typedCase(typed);
  if (raw === "other") return typedCase(asString(inst[`${key}Other`]).trim());
  return optionLabel(itemFields, key, raw);
}

/** Single-select answer as its display label ("" when unanswered). */
export function one(itemFields: TemplateField[], inst: AnswerTree, keys: string[]): string {
  const key = keyOf(itemFields, inst, keys);
  const raw = asString(inst[key]);
  return raw ? labelFor(itemFields, inst, key, raw) : "";
}

/** Multi-select answer as its display labels -- also accepts a single-select field's one value, since the same sentence slot is a pick-one in some templates ("constructed of concrete") and a tick-any in others. */
export function many(itemFields: TemplateField[], inst: AnswerTree, keys: string[]): string[] {
  const key = keyOf(itemFields, inst, keys);
  const answer = inst[key];
  const raws = typeof answer === "string" ? (answer ? [answer] : []) : asStringArray(answer);
  return raws.filter((raw) => !NOTHING_TO_REPORT.has(raw)).map((raw) => labelFor(itemFields, inst, key, raw)).filter(Boolean);
}

/**
 * Answers that say there is nothing to write (Dec 2026): "Not obscured" on a "Sections obscured by" question, and "Not applicable" on an
 * elevation's cladding / windows / eaves / downpipes question. The sentence for that question is left out of the report.
 */
export const NOTHING_TO_REPORT = new Set(["not_obscured", "not_applicable_item"]);

/**
 * "Timber Paling" -> "timber paling" -- template sentences use the lowercase
 * form mid-sentence. A word with a capital anywhere after its first letter
 * ("uPVC", "PVC", "BBQ") is an acronym or brand spelling the inspector typed
 * deliberately, so it is left as typed instead of being flattened to "upvc".
 */
export function lower(s: string): string {
  return s.replace(/[A-Za-z][A-Za-z']*/g, (word, offset: number, whole: string) => {
    if (/[A-Z]/.test(word.slice(1)) || whole[offset + word.length] === KEEP_CAPITAL) return word;
    const low = word.toLowerCase();
    return BRAND_NAMES.has(low) ? capitalize(low) : low;
  });
}

/** An invisible mark after a word that keeps its capital (a name or a place the inspector typed); `lower` leaves such a word alone and the finished report text has the marks removed. */
export const KEEP_CAPITAL = "\u200d";
export const stripKeepMarks = (s: string): string => s.split(KEEP_CAPITAL).join("");

/** Typed words put inside a sentence: on one line, without the full stop they were ended with. */
export const typedPhrase = (typed: string): string => typed.replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();

/** Words that make a typed phrase a place ("Collins Street", "Highlands Estate"), so its capitals are real. */
const PLACE_WORDS = new Set([
  "street", "st", "road", "rd", "avenue", "ave", "drive", "dr", "court", "ct", "lane", "place", "pl", "crescent", "cres", "highway", "hwy", "boulevard",
  "parade", "terrace", "estate", "park", "creek", "river", "lake", "mount", "mt", "bridge", "station", "square", "reserve", "gardens", "grove", "close", "way",
  "plaza", "circuit", "esplanade", "track", "trail", "freeway", "tunnel", "oval", "village", "heights", "hill", "hills", "beach",
]);

/**
 * Text the inspector typed, put mid-sentence: ordinary words go lower case ("Water Tank" -> "water tank"), but the capitals of a name or a
 * place are kept ("Collins Street", "the shed behind Smith Street"). A capital that is only the start of what was typed, or a Title Case
 * phrase with nothing to say it is a place, is just typing habit.
 */
export function typedCase(text: string): string {
  const parts = text.split(/(\s+)/);
  const words = parts.filter((p) => /^[A-Za-z]/.test(p));
  const place = words.some((w) => PLACE_WORDS.has(w.toLowerCase().replace(/[^a-z]/g, "")));
  const capitalised = (w: string) => /^[A-Z][a-z']*$/.test(w);
  const titleCase = words.length >= 2 && words.every((w) => capitalised(w) || !/^[A-Za-z]/.test(w));
  let index = 0;
  return parts
    .map((p) => {
      if (!/^[A-Za-z]/.test(p)) return p;
      const i = index++;
      if (!capitalised(p)) return p; // already lower case, or an acronym / brand spelt on purpose (lower() leaves those)
      // A place in the phrase makes its capitals real -- except a first word that only starts the phrase ("Shed behind Smith Street").
      const nextIsCapitalised = capitalised(words[i + 1] ?? "");
      const keep = place ? i > 0 || nextIsCapitalised : titleCase ? false : i > 0;
      return keep ? `${p}${KEEP_CAPITAL}` : p.toLowerCase();
    })
    .join("");
}

/**
 * Product names that keep their capital mid-sentence ("a covering of Zincalume"), as the Houspect reports write them. Colorbond is not
 * one of them: the office asked (Dec 18 2026) for it in lower case like any other material ("a covering of colorbond").
 */
const BRAND_NAMES = new Set(["zincalume", "kliplock", "hebel", "scyon", "linea"]);

/** "paint flaking" -> "Paint flaking" -- for an already-lowercased (mid-sentence-style) phrase that's actually being used to START a new sentence, so it needs its own capital letter back. */
export function capitalize(s: string): string {
  return s.length ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** "a" or "an", picked from `word`'s first letter -- a plain first-letter check (not true vowel-sound detection), which is fine here since every word it sees comes from this app's own template option labels. */
export function article(word: string): string {
  return /^[aeiou]/i.test(word) ? "an" : "a";
}

/** "a, b, c" with a trailing "and" before the last item, matching the template's list style. */
export function joinList(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Stitches already-worded clause fragments with a trailing "and" and no comma -- e.g. ["with a pitched roof", "a covering of concrete tiles"] -> "with a pitched roof and a covering of concrete tiles", matching how the reference template's sentences run several prepositional clauses together. */
/**
 * "The property is a warehouse signed as Galle Logistics, facing north ..." -- the business name / signage is asked in Job
 * Information, so the Description page adds it to the description's first sentence. A paragraph that already says what the building is
 * signed as (a reviewer retyped it with the name in it) is left as it is.
 */
export function signedAsLead(paragraph: string, jobInfo: Record<string, unknown>): string {
  const business = typeof jobInfo.businessName === "string" ? jobInfo.businessName.trim() : "";
  const first = paragraph.split(/(?<=\.)\s/)[0]!;
  if (!business || saysNothing(business) || /\bsigned as\b/i.test(first) || first.includes(business)) return paragraph;
  return paragraph.replace(/^(The property is (?:an?|the) [^,.]+?)(?=,|\.)/, (said) => `${said} signed as ${business}`);
}

/** "garage", "garage or shed", "garage, carport or shed" -- a list after "There is no". */
export function joinOr(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

export function joinClauses(clauses: string[]): string {
  if (clauses.length === 0) return "";
  if (clauses.length === 1) return clauses[0];
  return `${clauses.slice(0, -1).join(" ")} and ${clauses[clauses.length - 1]}`;
}

export function yesNo(inst: AnswerTree, key: string): boolean | undefined {
  const raw = asString(inst[key]);
  if (!raw) return undefined;
  return raw === "yes";
}

/** An instance the inspector marked as not existing ("Is there a driveway? No", "Available: No") -- composers print nothing (or the absence sentence) for it instead of a sentence full of blanks. */
export function isNotPresent(inst: AnswerTree): boolean {
  return asString(inst.present) === "no" || asString(inst.available) === "no";
}

/**
 * The condition grade for an item -- its lower-case word for the sentence
 * ("fair") and the colour-coded tag paragraph (`COND::#hex::Label`, see
 * ReportSection.tsx). The grade can live under `condition`, `generalCondition`
 * (Roof, Internal Areas) or `wallsCondition` (Garage), whichever this template
 * uses. "Satisfactory with typical wear and tear" reads as just "satisfactory"
 * since every template sentence adds the wear-and-tear wording itself.
 */
export function conditionOf(
  itemFields: TemplateField[],
  inst: AnswerTree,
  keys: string[] = ["condition", "generalCondition", "wallsCondition"],
): { word: string; tag?: string } {
  const key = keyOf(itemFields, inst, keys);
  const raw = asString(inst[key]);
  if (!raw) return { word: "" };
  // A grade typed as "Other" is the inspector's own word for the condition; a bare "Other" says nothing.
  const typed = otherAnswerText(raw);
  if (typed !== undefined) return { word: lower(typed) };
  const option = itemFields.find((f) => f.key === key)?.options?.find((o) => o.value === raw);
  if (raw === "other" && !option) return { word: "" };
  const grade = gradeOf(option);
  if (grade) return { word: grade.word, tag: `COND::${grade.color}::${grade.label}` };
  return { word: lower(shortConditionLabel(option?.label ?? raw)) };
}

/** "Several minor cracks" -> "Several minor cracks observed." / "Numerous cracking throughout" -> "Numerous cracks observed throughout." */
export function observedSentence(label: string): string {
  // "Numerous cracking" is not English: the form's choice is said "numerous cracks".
  const l = lower(label).trim().replace(/^numerous cracking\b/, "numerous cracks");
  if (l.endsWith(" throughout")) return `${capitalize(l.slice(0, -" throughout".length))} observed throughout.`;
  return `${capitalize(l)} observed.`;
}

/** The yes/no (`hasDamage`) or three-way (`damageSummary`) "is there notable damage" answer, as its sentence. */
export function damageOverviewSentence(itemFields: TemplateField[], inst: AnswerTree): string {
  if (itemFields.some((f) => f.key === "hasDamage")) {
    return `There ${yesNo(inst, "hasDamage") ? "were" : "were no"} signs of notable damage.`;
  }
  const summary = one(itemFields, inst, ["damageSummary"]);
  if (!summary) return "";
  if (/^no visible/i.test(summary)) return "There were no signs of notable damage.";
  return observedSentence(summary);
}

/** A typed location starting with its own preposition ("above the front window", "near the meter box") used to get a second one stacked in front of it ("At the above the front window..."); this detects that case so the lead-in can drop "At the" and just capitalise the typed text instead ("Above the front window, there is..."), while a plain noun-phrase location ("centre of the driveway") still gets "At the" as before. */
/** "the rear corner" for "rear corner", and "the rear corner" left alone -- for a template sentence that supplies the "the" itself ("running to the ...") when the inspector may have typed it already. */
export function withThe(text: string): string {
  const t = text.trim();
  return /^(the|a|an|this|that|these|those|its|their|his|her|our|your|my)\s/i.test(t) ? t : `the ${t}`;
}

export const LOCATION_STARTS_WITH_PREPOSITION_RE =
  /^(above|below|near|beside|under|over|behind|within|along|across|adjacent to|between|next to|around|at|in|on|outside|inside|opposite|beyond)\b/i;

/** "at the centre of the driveway" / "above the front window" -- a location phrase that reads right after a noun ("Cracking at ..."), for the one-line Executive Summary notes. */
export function atLocation(location: string): string {
  return LOCATION_STARTS_WITH_PREPOSITION_RE.test(location) ? location : `at ${location}`;
}

/** "At the centre of the driveway, there is" / "Above the front window, there is" / "There is" (no location typed). */
export function damageLeadIn(location: string, plural: boolean): string {
  const be = plural ? "there are" : "there is";
  if (!location) return capitalize(be);
  if (LOCATION_STARTS_WITH_PREPOSITION_RE.test(location)) return `${capitalize(location)}, ${be}`;
  // "the loading apron" already has its article: "At the loading apron", not "At the the loading apron".
  if (/^the\s/i.test(location)) return `At ${location}, ${be}`;
  return `At the ${location}, ${be}`;
}

export const DAMAGE_TYPE_PHRASES: Record<string, { noun: string; plural?: boolean }> = {
  surface_damage: { noun: "surface damage" },
  material_deterioration: { noun: "material deterioration" },
  movement_displacement: { noun: "movement or displacement" },
  moisture_evidence: { noun: "moisture-related evidence" },
  operational_defects: { noun: "operational defects", plural: true },
  previous_repairs: { noun: "previous repairs", plural: true },
  safety_issues: { noun: "safety issues", plural: true },
};

export const DIRECTION_ADVERBS: Record<string, string> = {
  vertical: "vertically",
  horizontal: "horizontally",
  diagonal: "diagonally",
};

/** What only a crack records on the form: its severity, and where it starts and ends. */
const CRACK_ANSWERS = ["sub_cracking", "crackStartLocation", "crackEndLocation"];

/**
 * A defect saved with no type chosen, in a list that asks for one ("Defect Type"): the report says "a defect" -- not "a crack", which
 * nobody recorded. A list that never asks for a type holds cracks only, and a record that still holds a crack's own answers is one.
 */
export function isUntypedDefect(defect: AnswerTree, damageTypeField: TemplateField | undefined): boolean {
  return !!damageTypeField && !asString(defect.damageType) && !CRACK_ANSWERS.some((k) => asString(defect[k]).trim());
}

/** How one recorded defect reads in a sentence -- `phrase` for "there is ___", `noun` for the follow-up "The ___ is approximately 5mm wide". */
export function damageWording(rawType: string, typeLabel: string, subLabel: string): { phrase: string; noun: string; plural: boolean } {
  // The original seed's four types: "leaning" and "other" don't read naturally as bare nouns ("there is a leaning", "there is an other"), so they get a noun to sit on.
  if (rawType === "leaning") return { phrase: "a leaning defect", noun: "leaning defect", plural: false };
  if (rawType === "other") return { phrase: "a defect", noun: "defect", plural: false };
  // A defect type the inspector typed themselves ("Other"): their own words are the noun.
  if (rawType === "__custom__") return { phrase: `${article(typeLabel)} ${typeLabel}`, noun: typeLabel, plural: false };
  // A typed crack severity that already says "crack" ("stress crack") must not become "a stress crack crack".
  if (rawType === "cracking" && /\bcrack(s|ing)?$/i.test(subLabel)) return { phrase: `${article(subLabel)} ${subLabel}`, noun: "crack", plural: false };
  // The published templates' AS 4349.1 types: "Cracking" -> "a (severity) crack", the rest read as a description with the specific sub-type in brackets.
  const typed = DAMAGE_TYPE_PHRASES[rawType];
  if (typed) {
    return { phrase: subLabel ? `${typed.noun} (${subLabel})` : typed.noun, noun: typed.noun, plural: !!typed.plural };
  }
  const base = rawType === "cracking" || !rawType ? "crack" : typeLabel;
  const severity = rawType === "cracking" ? subLabel : "";
  return { phrase: `${article(severity || base)} ${severity ? `${severity} ` : ""}${base}`, noun: base, plural: false };
}

/**
 * One paragraph per damage/crack record, each tagged `DEFECT::<n>::` where n is
 * the record's position in the instance's damage list (templateFields.ts turns
 * it into the section-wide position). The report uses that tag to print the
 * defect's own photos directly under its sentence (ReportSection.tsx).
 * Sections whose damage-list has a
 * `damageType` field describe each record as whatever type was actually
 * recorded ("a defect" when none was chosen); sections whose damage-list has
 * no `damageType` at all (Paving & Paths, Fences, Retaining Walls in the
 * original seed -- those only ever track cracks) keep "crack" as a fixed default.
 */
export function damageSentences(
  inst: AnswerTree,
  itemFields: TemplateField[],
  // A report type whose section holds several defect lists names the one to write, and where its defects start in the
  // instance's combined list (the order the lists come in the template) so each sentence finds its own photos.
  options: { key?: string; indexOffset?: number } = {},
): string {
  const damageKey = options.key ?? keyOf(itemFields, inst, ["damages", "cracks"]);
  const damageField = itemFields.find((f) => f.key === damageKey);
  const list = Array.isArray(inst[damageKey]) ? (inst[damageKey] as AnswerTree[]) : [];
  if (!damageField || list.length === 0) return "";
  const subFields = damageField.itemFields ?? [];
  const damageTypeField = subFields.find((f) => f.key === "damageType");
  return list
    .map((d, defectIndex) => {
      const location = asString(d.location);
      const element = asString(d.element).trim();
      const width = Number(d.widthMm) || 0;
      const length = Number(d.lengthMm) || 0;
      const notes = asString(d.notes);
      const rawType = asString(d.damageType);
      // An "Other" type is stored as "__other__:<text>" -- use what was typed ("" typed means nothing was said: a plain "defect").
      const typedType = otherAnswerText(rawType);
      const wordingType = isUntypedDefect(d, damageTypeField) ? "other" : typedType === undefined ? rawType : typedType ? "__custom__" : "other";
      const typeLabel = typedType
        ? lower(typedCase(typedType))
        : damageTypeField && rawType
          ? lower(damageTypeField.options?.find((o) => o.value === rawType)?.label ?? rawType)
          : "crack";
      const subField = subFields.find((f) => f.gate?.fieldKey === "damageType" && f.gate.equals === rawType);
      const subRaw = subField ? asString(d[subField.key]) : "";
      // "Hairline (≤0.1mm -- Damage Category 0)" -> "hairline": the bracketed category is report-internal detail, not sentence wording.
      const subTyped = otherAnswerText(subRaw);
      const subLabel =
        subTyped !== undefined
          ? lower(typedCase(subTyped))
          : subRaw
            ? lower((subField?.options?.find((o) => o.value === subRaw)?.label ?? subRaw).split(" (")[0])
            : "";
      const wording = damageWording(wordingType, typeLabel, subLabel);

      const extras: string[] = [];
      if (wording.noun === "crack") {
        const start = asString(d.crackStartLocation).trim();
        const directionRaw = asString(d.direction);
        const directionTyped = otherAnswerText(directionRaw);
        const direction = directionTyped !== undefined ? lower(typedCase(directionTyped)) : DIRECTION_ADVERBS[directionRaw];
        if (start) extras.push(`starting from ${start}`);
        if (direction) extras.push(`running ${direction}`);
      }
      const parts: string[] = [];
      parts.push(
        `${damageLeadIn(location, wording.plural)} ${wording.phrase}${element ? ` to ${withThe(element)}` : ""}${
          extras.length ? `, ${extras.join(" and ")}` : ""
        }.`,
      );
      if (width > 0 || length > 0) {
        const bits: string[] = [];
        if (width > 0) bits.push(`approximately ${width}mm wide`);
        if (length > 0) bits.push(`approximately ${length}mm long`);
        parts.push(`The ${wording.noun} is ${bits.join(" and ")}.`);
      }
      // A newline inside the notes would split this sentence from its marker.
      if (notes) parts.push(withPeriod(notes.replace(/\s*\n+\s*/g, " ").trim()));
      return `DEFECT::${(options.indexOffset ?? 0) + defectIndex}::${parts.join(" ")}`;
    })
    .join("\n\n");
}

/** What was in the way, as a sentence says it: "stored goods", "a parked car", "a trailer". */
export function obstructionPhrase(label: string): string {
  const l = lower(label);
  // The old combined choice ("Parked cars / trailer / caravan") does not say which one it was: "a parked vehicle", as the template words it.
  if (/^parked cars \/ trailer \/ caravan$|^parked[_ ]cars[_ ]trailer[_ ]caravan$|^parked vehicle$/.test(l)) return "a parked vehicle";
  // "Parked car/s" is one parked car in the report's words ("A parked car obscured part of the hardstand").
  if (/^parked car(\/s)?$/.test(l)) return "a parked car";
  // "obscured by a trailer", not "by trailer"
  return /^(trailer|caravan|bench|boat)$/.test(l) ? `a ${l}` : l;
}

export function obstructionsSentence(itemFields: TemplateField[], inst: AnswerTree, noun: string): string {
  const labels = many(itemFields, inst, ["obstructions", "obscuredBy", "obstruction"]).map(obstructionPhrase);
  if (labels.length === 0) return "";
  return ` Sections ${noun ? `of the ${noun} ` : ""}were obscured by ${joinList(labels)}.`;
}

/** "Satisfactory and in typical condition." for the one grade the reference wording covers; any other grade keeps the plain "It is in {grade} condition." */
export function typicalCondition(word: string): string {
  if (!word) return "";
  return word === "satisfactory" ? "Satisfactory and in typical condition." : `It is in ${word} condition.`;
}

/** A fixed Front / Left / Rear / Right tab as the report says it: "left-hand", "right-hand", "front", "rear". */
export function handedSide(label: string): string {
  const l = lower(label).trim();
  return l === "left" ? "left-hand" : l === "right" ? "right-hand" : l;
}

/** The sentence for each cladding / windows and doors / eaves / downpipes choice the published templates offer. */
const OBSERVATION_SENTENCES: Record<string, Record<string, string>> = {
  cladding: {
    "no visible significant damage": "There is no visible significant damage to the cladding.",
    "paint is weathered": "The paint to the cladding is weathered.",
    "paint is flaking from sections": "Paint is flaking from sections of the cladding.",
    "timber is cracked": "The timber cladding is cracked.",
    "decay to some boards": "There is decay to some boards.",
    "there is decay to some boards": "There is decay to some boards.",
  },
  "windows and doors": {
    "no visible significant damage": "There is no visible significant damage to the windows and doors.",
    "paint flaking from timber": "Paint is flaking from the timber to the windows and doors.",
    "gaps at windows & cladding": "There are gaps at the windows and cladding.",
    "gaps at windows and cladding": "There are gaps at the windows and cladding.",
    "broken glazing": "There is broken glazing.",
    "decay to some frames or sashes": "There is decay to some frames or sashes.",
    "door delaminating": "A door is delaminating.",
  },
  eaves: {
    "no visible significant damage": "There is no visible significant damage to the eaves.",
    "water stains": "There are water stains to the eaves.",
    "dark mould": "There is dark mould to the eaves.",
    "gaps at sheet joins": "There are gaps at the sheet joins of the eaves.",
    "gaps at quads": "There are gaps at the quads of the eaves.",
    "broken or cracked eave linings": "There are broken or cracked eave linings.",
    cracked: "The eaves are cracked.",
  },
  "downpipes and gutters": {
    "no visible significant damage": "There is no visible significant damage to the downpipes and gutters.",
    rusted: "The downpipes and gutters are rusted.",
    rust: "There is rust to the downpipes and gutters.",
    "sagging or loose": "The downpipes and gutters are sagging or loose.",
    "not connected to stormwater system": "A downpipe is not connected to the stormwater system.",
  },
};

/**
 * What was ticked for cladding, windows and doors, eaves or downpipes and gutters, as full sentences:
 * "Paint is flaking from sections of the cladding. There is broken glazing." (`heading` says which of the four it is.)
 * Something the inspector typed as Other is said as "{Text} to the {part}."
 */
export function observationLine(itemFields: TemplateField[], inst: AnswerTree, keys: string[], heading: string): string {
  const kind = lower(heading);
  const table = OBSERVATION_SENTENCES[kind] ?? {};
  const sentences = many(itemFields, inst, keys).map((label) => table[lower(label).replace(/[.\s]+$/, "")] ?? `${capitalize(label.replace(/[.\s]+$/, ""))} to the ${kind}.`);
  return sentences.length ? ` ${sentences.join(" ")}` : "";
}

/**
 * Paving & Paths' own `defects` field (trip hazard / surface wear /
 * settlement) used to be run through `obstructionsSentence`, producing
 * nonsense like "Sections of the paving were obscured by surface wear" --
 * surface wear is a defect, not a physical object blocking a view of the
 * paving. This states it as what it is instead.
 */
export function defectsSentence(itemFields: TemplateField[], inst: AnswerTree): string {
  const labels = many(itemFields, inst, ["defects"]).map(lower);
  if (labels.length === 0) return "";
  return ` ${capitalize(joinList(labels))} noted.`;
}

export function tail(parts: string[], itemFields: TemplateField[], inst: AnswerTree): string {
  const damages = damageSentences(inst, itemFields);
  if (damages) parts.push(damages);
  const notes = asString(inst.notes);
  if (notes) parts.push(withPeriod(notes));
  return parts.join("\n\n");
}

/**
 * Where each defect list's sentences start in the Part's combined defect list -- the walk collects them in
 * template order, only for lists the inspector actually reached (their gate is satisfied).
 */
export function defectOffsets(itemFields: TemplateField[], inst: AnswerTree): Record<string, number> {
  const offsets: Record<string, number> = {};
  let next = 0;
  for (const field of itemFields) {
    if (field.type !== "damage-list" || !isGateSatisfied(field, inst)) continue;
    offsets[field.key] = next;
    const list = inst[field.key];
    next += Array.isArray(list) ? list.length : 0;
  }
  return offsets;
}

/**
 * What the inspector recorded about the scope and about safety on the Description form, as sentences -- scope changes,
 * limitations to the scope, safety issues (and, for Public Assets, whether safety and access were assessed). Nothing
 * is said for an answer of "No" with nothing to add.
 */
const NO_CHANGE = /^(no|nope|none|nil|n\/?a|not applicable|no changes?(\s+(to|in)\s+(the\s+)?scope)?)[.!]?$/i;

export function scopeAndSafetyParagraphs(inst: AnswerTree): string[] {
  const out: string[] = [];
  const changes = asString(inst.scopeChanges).trim();
  // "Changes to scope?" must be answered on the phone, so "No" / "None" / "N/A" there means nothing changed.
  if (changes && !NO_CHANGE.test(changes)) out.push(`The scope of the inspection was changed. ${capitalize(withPeriod(changes.replace(/\s*\n+\s*/g, " ")))}`);
  if (yesNo(inst, "scopeLimitations")) {
    const notes = asString(inst.scopeLimitationsNotes).trim();
    out.push(`There were limitations to the scope of the inspection.${notes ? ` ${capitalize(withPeriod(notes.replace(/\s*\n+\s*/g, " ")))}` : ""}`);
  }
  if (inst.safetyAssessed !== undefined && asString(inst.safetyAssessed) !== "") {
    const notes = asString(inst.safetyAssessedNotes).trim();
    const said = yesNo(inst, "safetyAssessed") ? "All safety and access matters were assessed on site." : "Safety and access matters were not assessed on site.";
    out.push(notes ? `${said} ${withPeriod(notes.replace(/\s*\n+\s*/g, " "))}` : said);
  }
  if (yesNo(inst, "safetyIssues")) {
    const notes = (asString(inst.safetyIssuesNotes) || asString(inst.safetyIssuesDescribe)).trim(); // (Pre-Purchase: "Describe safety issues")
    out.push(`There were safety issues at the property.${notes ? ` ${capitalize(withPeriod(notes.replace(/\s*\n+\s*/g, " ")))}` : ""}`);
  }
  return out;
}

/** "The proposed works are to the development site." -- the form's "The proposed works are to" answer. */
export function proposedWorksParagraph(itemFields: TemplateField[], inst: AnswerTree): string {
  const type = lower(one(itemFields, inst, ["proposedWorksType"]));
  return type ? `The proposed works are to the ${type}.` : "";
}


/**
 * Internal Areas' four movement questions (Dilapidation House and Commercial, December 2026): one sentence each, in this order, as one
 * paragraph -- or "" when none was answered. Each answer is Yes (with where), No, No access, Not in scope or Other (typed).
 * `prefix` is the keys' prefix ("" for House, "gen_" for Commercial).
 */
export const MOVEMENT_CHECKS = [
  { key: "bouncyFloors", name: "Bouncy floors", noun: "floors", check: "bounce" },
  { key: "slopingFloors", name: "Sloping floors", noun: "floors", check: "slope" },
  { key: "bindingDoors", name: "Binding doors", noun: "doors", check: "binding" },
  { key: "bindingWindows", name: "Binding windows", noun: "windows", check: "binding" },
] as const;

export function movementChecksAnswered(scope: AnswerTree, prefix: string): boolean {
  return MOVEMENT_CHECKS.some((c) => asString(scope[`${prefix}${c.key}`]).trim() !== "");
}

/** What a movement question answered No is said as ("No bouncy floors were observed."). */
export const nothingObserved = (name: string): string => `No ${lower(name)} were observed.`;

/** `findingsOnly`: a No says nothing (Dilapidation House, Dec 24 2026); every other answer is said as always. */
export function movementChecks(scope: AnswerTree, prefix: string, findingsOnly = false): string {
  // A typed place reads mid-sentence: "at the rear bedroom", not "at The rear bedroom".
  const tidy = (typed: string) => typed.trim().replace(/^(The|A|An|All|Some|This|That|These|Those|Both)\b/, (w) => w.toLowerCase()).replace(/[.\s]+$/, "");
  const sentences = MOVEMENT_CHECKS.map(({ key, name, noun, check }) => {
    const raw = asString(scope[`${prefix}${key}`]).trim();
    const where = tidy(asString(scope[`${prefix}${key}Where`]));
    const other = otherAnswerText(raw);
    if (other !== undefined) return other ? `${name}: ${tidy(other)}.` : "";
    switch (raw) {
      case "yes":
        return `${name} were observed${where ? ` at ${where}` : ""}.`;
      case "no":
        return findingsOnly ? "" : nothingObserved(name);
      case "no_access":
        return `The ${noun} could not be checked for ${check} as there was no access.`;
      case "not_in_scope":
        return `Checking the ${noun} for ${check} was not within the scope of this inspection.`;
      default:
        return "";
    }
  }).filter(Boolean);
  return sentences.join(" ");
}
