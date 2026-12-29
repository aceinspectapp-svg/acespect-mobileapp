import type { Inspection } from "./mockData";
import type { AnswerTree } from "./templateFields";
import { saysNothing } from "./saysNothing";
import { reportProfileOf } from "./wording/profile";

/**
 * The cover's "Property" line: the inspection's address, with what Job Information asks about the property beside its address in front:
 * an apartment's unit number and building name ("Unit 706, Skyline Tower, 12 Smith Street, Carlton"), and the business name of a Public
 * Assets property ("Smith Dental, 12 Smith Street, Carlton"). Nothing the address already says is said twice, and an address a reviewer
 * typed in Job Information is printed as typed (report.ts). A house's or a commercial property's business name is in its description
 * ("signed as ...") instead.
 */
export function propertyLine(inspection: Pick<Inspection, "type" | "propertyType" | "address" | "suburb" | "sections">): string {
  const address = [inspection.address, inspection.suburb].map((s) => (s ?? "").trim()).filter(Boolean).join(", ");
  const answers = (inspection.sections.find((s) => (s.key ?? s.id).startsWith("job-info"))?.answers ?? {}) as AnswerTree;
  const typed = (key: string): string => {
    const raw = answers[key];
    const text = typeof raw === "string" ? raw.trim().replace(/[,;\s]+$/, "") : "";
    return saysNothing(text) ? "" : text;
  };
  const profile = reportProfileOf(inspection.type, inspection.propertyType);
  const names = [typed("buildingName"), profile.inspectionType === "dilapidation" && profile.propertyType === "public_assets" ? typed("businessName") : ""];
  const unit = unitWords(typed("unitNumber"));
  return [unit && !saysUnit(address, unit) ? unit : "", ...names.filter((name) => name && !address.toLowerCase().includes(name.toLowerCase())), address].filter(Boolean).join(", ");
}

/** "706" -> "Unit 706", "4 & 5" -> "Units 4 & 5"; what already says what it is ("Apt 7", "Penthouse") stays as typed. */
function unitWords(typed: string): string {
  if (/^[a-z]{0,2}\d+[a-z]?\s*(?:-|to|and|&|,|\/)\s*[a-z]{0,2}\d/i.test(typed)) return `Units ${typed}`;
  return /^[a-z]{0,2}\d+[a-z]?$/i.test(typed) ? `Unit ${typed}` : typed;
}

/** The address already has the unit: "706/12 Smith Street", "Unit 706, 12 Smith Street", "Penthouse, 12 Smith Street". */
function saysUnit(address: string, unit: string): boolean {
  const at = address.toLowerCase();
  if (at.includes(unit.toLowerCase())) return true;
  const number = unit.replace(/^(?:units?|apartments?|apts?|flats?|suites?|shops?|no\.?|u)\s*/i, "").toLowerCase();
  if (!/\d/.test(number)) return false;
  const escaped = number.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])(?:${escaped}\\s*/|(?:units?|apartments?|apts?|flats?|suites?|shops?|u)\\.?\\s*${escaped}(?![a-z0-9]))`).test(at);
}
