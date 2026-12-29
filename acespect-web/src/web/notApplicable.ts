/**
 * "Not applicable (N/A)": the inspector's answer to a presence question ("Is there a pool or spa?", "Is there a fence to this side?",
 * "Was this elevation inspected?" ...) when that item is outside the scope of this inspection. It differs from "No" (the item is not
 * there, and the report says so): an N/A item is left out of the section text, and the report lists every N/A item together in one
 * sentence in the Scope of Inspection.
 *
 * The answer value is shared with the form script that adds the option (acespect-backend/src/scripts/align-not-applicable.ts). It is
 * deliberately not `n_a` / `na` / `not_applicable`, which other questions already use with other meanings.
 */
import type { FormSection } from "./mockData";

export const NA_VALUE = "not_applicable_scope";

type Tree = Record<string, unknown>;
const isTree = (v: unknown): v is Tree => !!v && typeof v === "object" && !Array.isArray(v);

/** An item answered N/A on one of its own questions (not on a question inside one of its sub-items). */
export function isNotApplicable(scope: unknown): boolean {
  return isTree(scope) && Object.values(scope).some((v) => v === NA_VALUE);
}

/**
 * An item left out of the section text: answered N/A, or a tab the inspector said was not inspected on the tab question the form
 * script adds (`inScope` = "no"), which has nothing else to say once its questions are hidden.
 */
export function isOutOfScope(scope: unknown): boolean {
  return isNotApplicable(scope) || (isTree(scope) && scope.inScope === "no");
}

const TITLE_KEYS = ["roomName", "name", "partName", "structureName", "title", "elevationName", "fenceName", "areaName"];

/** The tabs whose key does not read as a name by itself (the forms call them "WC Male / Female", "Stairs / stairwell / Landing" ...). */
const TAB_NAMES: Record<string, string> = {
  entry_hallway: "Entry and hallway", front_entry_hallway: "Front entry and hallway", reception_foyer: "Reception and foyer", stairwell_landing: "Stairwell and landing",
  stairs_landing: "Stairs and landing", balcony_terrace: "Balcony and terrace", bedroom_4_study: "Bedroom 4 and study", staff_rooms_kitchens: "Staff rooms and kitchens",
  wc_male_female: "Male and female WC", other: "Other area",
};

/**
 * The tabs in the order the forms have them (the rooms: as most forms do). The answers come back from the database with the tabs in an order
 * of its own ("left", "rear", "front", "right").
 */
const TAB_ORDER = [
  "front", "left", "rear", "right", "upper", "lower",
  "garage", "carport", "loading_bay", "shed", "sheds", "loading_dock", "granny_flat",
  "front_entry_hallway", "entry_hallway", "living_room", "dining_area", "dining", "kitchen", "bedroom", "bedroom_1", "bedroom_2", "bedroom_3", "bedroom_4_study", "study",
  "bathroom", "ensuite", "toilet", "laundry",
  "reception_foyer", "offices", "board_room", "meeting_room_1", "meeting_room_2", "staff_rooms_kitchens", "wc_male_female", "stairs_landing", "storerooms",
  "stairwell", "stairwell_landing", "balcony_terrace", "foyer", "lift_area", "meeting_room", "gymnasium", "roof_terrace", "other_area", "other",
];
const placeOf = (key: string): number => (TAB_ORDER.includes(key) ? TAB_ORDER.indexOf(key) : TAB_ORDER.length);

/** "left" -> "Left", "living_room" -> "Living room"; an inspector's own name for the item wins. */
function itemLabel(key: string, scope: Tree): string {
  for (const k of TITLE_KEYS) {
    const v = scope[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  if (TAB_NAMES[key]) return TAB_NAMES[key];
  const words = key.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

/** The N/A items inside one answer tree, as labels ("Left", "Home office"; an unnamed one of a list: "item 2"). */
function itemsIn(tree: Tree): string[] {
  const out: string[] = [];
  for (const value of Object.values(tree)) {
    if (Array.isArray(value)) {
      value.forEach((inst, i) => {
        if (isNotApplicable(inst)) out.push(itemLabel("", inst as Tree) || `item ${i + 1}`);
        else if (isTree(inst)) out.push(...itemsIn(inst));
      });
    } else if (isTree(value)) {
      // A fixed set of tabs / rooms ({ front: {...}, left: {...} }) or a single nested item.
      const entries = Object.entries(value).filter(([, v]) => isTree(v)).sort(([a], [b]) => placeOf(a) - placeOf(b));
      if (entries.length) {
        for (const [k, inst] of entries) {
          if (isNotApplicable(inst)) out.push(itemLabel(k, inst as Tree));
          else out.push(...itemsIn(inst as Tree));
        }
      }
    }
  }
  return out;
}

/** "a, b and c". */
function joinAnd(parts: string[]): string {
  return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** Every N/A item in the inspection, by section: "Pool / Spa", "Elevations (Left and Rear)". */
export function notApplicableItems(sections: Pick<FormSection, "name" | "answers">[]): string[] {
  const out: string[] = [];
  for (const s of sections) {
    const answers = s.answers;
    if (!isTree(answers)) continue;
    if (isNotApplicable(answers)) {
      out.push(s.name);
      continue;
    }
    // Every item of the section's own list N/A ("Pool / Spa" with one item, answered N/A): the section itself is.
    const lists = Object.values(answers).filter((v): v is unknown[] => Array.isArray(v) && v.some(isTree));
    if (lists.length === 1 && lists[0]!.every(isNotApplicable) && !Object.values(answers).some((v) => isTree(v) && hasNotApplicable(v))) {
      out.push(s.name);
      continue;
    }
    const items = [...new Set(itemsIn(answers))];
    if (items.length) out.push(`${s.name} (${joinAnd(items)})`);
  }
  return out;
}

/** The Scope of Inspection sentence listing the N/A items, or "" when there are none. */
export function notApplicableSentence(sections: Pick<FormSection, "name" | "answers">[]): string {
  const items = notApplicableItems(sections);
  if (!items.length) return "";
  // "Pool / Spa was", "Elevations (Left) were", "Paving & Paths were": by the section's name, not by how many of its items are N/A.
  const were = /(?:[^s]s|\s(?:&|and)\s.*)$/i.test(items[0]!.replace(/\s+\(.*$/, ""));
  return items.length === 1
    ? `${items[0]} ${were ? "were" : "was"} not applicable to this inspection due to the inspection limitations.`
    : `The following were not applicable to this inspection due to the inspection limitations: ${joinAnd(items)}.`;
}

/**
 * The answers with every N/A (or not-inspected) item emptied: a list loses those items, a fixed set of tabs / rooms keeps the tab with
 * no answers, which every report type already prints nothing for. For report types that write a whole section from its answers.
 */
export function withoutOutOfScope<T>(tree: T): T {
  if (!isTree(tree)) return tree;
  const out: Tree = {};
  for (const [k, v] of Object.entries(tree)) {
    if (Array.isArray(v)) out[k] = v.filter((inst) => !isOutOfScope(inst)).map((inst) => withoutOutOfScope(inst));
    else if (isTree(v) && Object.values(v).some(isTree)) {
      const inner: Tree = {};
      for (const [ik, iv] of Object.entries(v)) inner[ik] = isTree(iv) ? (isOutOfScope(iv) ? {} : withoutOutOfScope(iv)) : iv;
      out[k] = inner;
    } else out[k] = v;
  }
  return out as T;
}

/** True when any answer anywhere in the section is "Not applicable (N/A)". */
export function hasNotApplicable(tree: unknown): boolean {
  if (tree === NA_VALUE) return true;
  if (Array.isArray(tree)) return tree.some(hasNotApplicable);
  return isTree(tree) && Object.values(tree).some(hasNotApplicable);
}
