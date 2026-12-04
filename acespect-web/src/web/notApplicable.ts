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

const TITLE_KEYS = ["roomName", "name", "partName", "structureName", "title"];

/** "left" -> "Left", "kitchen_family_living" -> "Kitchen family living"; an inspector's own name for the item wins. */
function itemLabel(key: string, scope: Tree): string {
  for (const k of TITLE_KEYS) {
    const v = scope[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  const words = key.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

/** The N/A items inside one answer tree, as labels ("Left", "Pool / Spa 2"); a whole N/A tree gives "". */
function itemsIn(tree: Tree, groupName: string): string[] {
  const out: string[] = [];
  for (const value of Object.values(tree)) {
    if (Array.isArray(value)) {
      value.forEach((inst, i) => {
        if (isNotApplicable(inst)) out.push(itemLabel("", inst as Tree) || `${groupName} ${i + 1}`);
        else if (isTree(inst)) out.push(...itemsIn(inst, groupName));
      });
    } else if (isTree(value)) {
      // A fixed set of tabs / rooms ({ front: {...}, left: {...} }) or a single nested item.
      const entries = Object.entries(value).filter(([, v]) => isTree(v));
      if (entries.length) {
        for (const [k, inst] of entries) {
          if (isNotApplicable(inst)) out.push(itemLabel(k, inst as Tree));
          else out.push(...itemsIn(inst as Tree, groupName));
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
    const items = [...new Set(itemsIn(answers, s.name))];
    if (items.length) out.push(`${s.name} (${joinAnd(items)})`);
  }
  return out;
}

/** The Scope of Inspection sentence listing the N/A items, or "" when there are none. */
export function notApplicableSentence(sections: Pick<FormSection, "name" | "answers">[]): string {
  const items = notApplicableItems(sections);
  if (!items.length) return "";
  return items.length === 1
    ? `${items[0]} was not applicable to this inspection due to the inspection limitations.`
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
