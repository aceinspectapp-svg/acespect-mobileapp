import type { AnswerTree, TemplateField } from "./templateFields";

/**
 * "Is the property under construction?" (Dilapidation House and Commercial, Description; December 2026,
 * acespect-backend/src/scripts/align-dilap-construction-stage-dec2026.ts) opens "Or under construction at stage" on Yes. The website reads
 * every inspection with the current form, so an inspection filled in before the question existed needs the form as it was: both age
 * questions showing, either one enough, and the new question not required.
 */
export const UNDER_CONSTRUCTION = "underConstruction";
export const CONSTRUCTION_STAGE = "underConstructionStage";

const blank = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && !v.trim());

/**
 * The form for these answers. A stage with the question unanswered can only come from the older form (the question opens the stage).
 * `olderForm`: the caller knows it is older in another way (see startedOnOlderForm), for an inspection with only a year, or neither.
 * Any other form, and an inspection that answered the question, gets the same array back.
 */
export function withConstructionAge(fields: TemplateField[], answers: AnswerTree, olderForm = false): TemplateField[] {
  if (!fields.some((f) => f.key === UNDER_CONSTRUCTION) || !blank(answers[UNDER_CONSTRUCTION])) return fields;
  if (!olderForm && blank(answers[CONSTRUCTION_STAGE])) return fields;
  return fields.map((f) => {
    if (f.key === UNDER_CONSTRUCTION) return { ...f, required: false };
    if (f.key === CONSTRUCTION_STAGE) return { ...f, gate: undefined, requiredInGroup: undefined };
    return f;
  });
}

/** The section was finished on the phone as it is, or the inspection was started before the current form was published. */
export function startedOnOlderForm(
  section: { status?: string },
  inspection: { createdAt?: string },
  template: { publishedAt?: string | null },
): boolean {
  if (section.status === "complete") return true;
  return !!inspection.createdAt && !!template.publishedAt && Date.parse(inspection.createdAt) < Date.parse(template.publishedAt);
}
