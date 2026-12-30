// Investigations (House, Commercial, Apartment) -- what these reports say that the stand-in wording (provisional.ts) has no sentence for.
//
// The office has not supplied a wording document for Investigations. Until it does, these reports are written in the older Dilapidation
// House sentences, which know nothing of some of the questions the Investigations forms ask: a safety hazard at the driveway, a fence's
// material beside its type, a retaining wall's type, notable damage to either, an elevation's general damage, how much of the roof could be
// inspected, whether the property is used as a business, whether this is a post or a pre project inspection, and an elevation or a roof that
// was not available for inspection. Each of those answers is said here in one plain sentence of the same style, so that none is lost. They
// are stand-in sentences too: the wording document, when it arrives, replaces them.
import type { AnswerTree, TemplateField } from "../templateFields";
import { asString, asStringArray, otherAnswerText, withPeriod } from "../templateFields";
import { elevationNotInspected, amp } from "./dilapidation.residential_house";
import { provisionalWording } from "./provisional";
import type { Composer } from "./shared";
import { article, lower, observedSentence, one, yesNo } from "./shared";
import type { ReportWording } from "./types";

/** A sentence added to an item's own paragraph: after its description, before its defects and notes. */
function withSentence(text: string, sentence: string): string {
  if (!sentence) return text;
  const blocks = text ? text.split("\n\n") : [];
  const at = blocks.findIndex((b) => !/^(?:ROOMHEAD|COND)::/.test(b));
  if (at < 0) return [...blocks, sentence].join("\n\n");
  if (/^DEFECT::/.test(blocks[at]!)) blocks.splice(at, 0, sentence);
  else blocks[at] = `${blocks[at]} ${sentence}`.trim();
  return blocks.join("\n\n");
}

const said = (itemFields: TemplateField[], inst: AnswerTree, key: string): string => amp(lower(one(itemFields, inst, [key])));
const notableDamage = (inst: AnswerTree): string => (yesNo(inst, "notableDamage") ? observedSentence("Notable damage") : "");

/** "General Damage": None says nothing; "Minor damage observed." / "Multiple areas of damage observed." / "Structural damage observed." */
function generalDamage(itemFields: TemplateField[], inst: AnswerTree): string {
  const answer = one(itemFields, inst, ["generalDamage"]).trim();
  if (!answer || /^(?:no|none|nil)\b/i.test(answer)) return "";
  return observedSentence(/\bdamage/i.test(answer) ? answer : /^multiple$/i.test(answer) ? "Multiple areas of damage" : `${answer} damage`);
}

/** "Accessibility": how much of the roof could be inspected. What was typed under "Other" is said as typed. */
function roofAccess(inst: AnswerTree, roof: string): string {
  return asStringArray(inst.accessibility)
    .map((raw) => {
      const typed = otherAnswerText(raw)?.trim();
      if (typed) return `Access to ${roof}: ${withPeriod(typed)}`;
      if (raw === "fully_inspected") return `${roof.replace(/^the/, "The")} was fully inspected.`;
      if (raw === "inspected_partly_from") return `${roof.replace(/^the/, "The")} was only partly inspected.`;
      if (raw === "not_accessible") return `${roof.replace(/^the/, "The")} was not accessible.`;
      return "";
    })
    .filter(Boolean)
    .join(" ");
}

export function investigationsWording(propertyType: string): ReportWording {
  const base = provisionalWording({ inspectionType: "investigations", propertyType });
  const house = base.composers;

  const driveway: Composer = (inst, itemFields, label) =>
    withSentence(house.driveway!(inst, itemFields, label), yesNo(inst, "safetyHazard") ? observedSentence("Safety hazard") : "");

  /** "The front colorbond fence is constructed of metal and is in fair condition." -- the type alone when its words already say the material. */
  const fences: Composer = (inst, itemFields, label) => {
    const type = said(itemFields, inst, "structureType").replace(/\s+fenc(?:e|ing)$/, "");
    const material = said(itemFields, inst, "material");
    const text =
      type && material && !type.includes(material)
        ? house.fences!({ ...inst, structureType: "" }, itemFields, label).replace(/^The (.*?)fence\b/m, (_all, where: string) => `The ${where}${type} fence`)
        : house.fences!(inst, itemFields, label);
    return withSentence(text, notableDamage(inst));
  };

  /** "There is a besser block retaining wall to the left." / "There is a concrete retaining wall to the rear, constructed of brick." */
  const retainingWalls: Composer = (inst, itemFields, label) => {
    const type = said(itemFields, inst, "structureType").replace(/\s+(?:retaining\s+)?walls?$/, "");
    const material = said(itemFields, inst, "material");
    const text = house.retaining_walls!(type && type.includes(material) ? { ...inst, material: "" } : inst, itemFields, label);
    return withSentence(type ? text.replace(/^There is a retaining wall\b/m, () => `There is ${article(type)} ${type} retaining wall`) : text, notableDamage(inst));
  };

  const elevations: Composer = (inst, itemFields, label) => withSentence(house.elevations!(inst, itemFields, label), generalDamage(itemFields, inst));

  const roofChimneys: Composer = (inst, itemFields, label) =>
    withSentence(house.roof_chimneys!(inst, itemFields, label), roofAccess(inst, /lower/i.test(label) ? "the lower roof" : "the roof"));

  return {
    ...base,
    composers: { ...house, driveway, fences, retaining_walls: retainingWalls, elevations, roof_chimneys: roofChimneys },
    // "Available for Inspection? No": the elevation or the roof is there, and could not be inspected.
    notInspected: (sectionKey, inst, _itemFields, label) => {
      if (asString(inst.available) !== "no") return undefined;
      if (sectionKey === "elevations") return elevationNotInspected(label, "was not available for inspection");
      if (sectionKey === "roof_chimneys") return `The ${/lower/i.test(label) ? "lower " : ""}roof covering was not available for inspection.`;
      return undefined;
    },
    // "Post Project or Pre Project?" opens the Notes, as in the Commercial report.
    notesLeadIn: {
      sectionKey: "notes",
      keys: new Set(["postProject"]),
      compose: (scope) => ({ yes: "This is a post-project inspection.", no: "This is a pre-project inspection." })[asString(scope.postProject)] ?? "",
    },
    descriptionPhotosOnly: true,
    propertyNote: (jobInfo) => (jobInfo.usedAsBusiness === "yes" ? "The property is currently being used as a business." : ""),
  };
}
