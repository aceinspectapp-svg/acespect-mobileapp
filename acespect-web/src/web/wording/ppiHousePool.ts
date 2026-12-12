// PPI House (Pre-Purchase / Residential House) Pool / Spa. The section is written by the shared house pool sentence alone, which
//   - printed the "It is" answer as a place ("located at the in ground of the property"), and
//   - had nothing for the fencing, the pool safety concerns, the areas of concern or the comments, so those answers never printed.
// This wraps that sentence: the "It is" answer becomes its own sentence after it ("The pool/spa is an in-ground pool."), and the four
// answers print after everything else in the section, each as the line every other PPI House section prints ("Question: answer.").
import type { AnswerTree, TemplateField } from "../templateFields";
import { asString, asStringArray, otherAnswerText, withPeriod } from "../templateFields";
import { isNotPresent, type Composer } from "./shared";

/** "It is ..." -> a sentence about the pool / spa. */
const POSITION: Record<string, string> = {
  above_ground: "an above-ground pool",
  in_ground: "an in-ground pool",
  recessed_into_timber_deck: "recessed into a timber deck",
};
/** The answers that never printed, in the form's order. */
const LINES = ["fencingAdequate", "checks", "areasOfConcern", "comments"];

function positionSentence(itemFields: TemplateField[], raw: string): string {
  if (!raw) return "";
  const typed = otherAnswerText(raw);
  const label = itemFields.find((f) => f.key === "position")?.options?.find((o) => o.value === raw)?.label;
  const what = POSITION[raw] ?? (typed ?? label ?? raw).trim().replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase());
  return what ? `The pool/spa is ${withPeriod(what)}` : "";
}

/** The "Question: answer." line every other PPI House section prints for an answer with no sentence of its own. */
function line(f: TemplateField, inst: AnswerTree): string {
  const label = (raw: string) => otherAnswerText(raw)?.trim() ?? f.options?.find((o) => o.value === raw)?.label ?? raw;
  const value = Array.isArray(inst[f.key]) ? asStringArray(inst[f.key]).map(label).filter(Boolean).join(", ") : label(asString(inst[f.key]).trim());
  return value ? `${f.label}: ${withPeriod(value)}` : "";
}

export function ppiHousePool(base: Composer): Composer {
  return (inst, itemFields, label) => {
    if (isNotPresent(inst)) return base(inst, itemFields, label);
    const position = asString(inst.position);
    const text = base(position ? { ...inst, position: "" } : inst, itemFields, label);
    const paragraphs = text ? text.split("\n\n") : [];
    const where = positionSentence(itemFields, position);
    if (where) {
      if (paragraphs[0]?.startsWith("There is ")) paragraphs[0] = `${paragraphs[0]} ${where}`;
      else paragraphs.unshift(where);
    }
    for (const key of LINES) {
      const f = itemFields.find((x) => x.key === key);
      const l = f ? line(f, inst) : "";
      if (l) paragraphs.push(l);
    }
    return paragraphs.join("\n\n");
  };
}
