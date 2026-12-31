import type { Inspection } from "./mockData";
import { scopeOfInspectionSentences } from "./descriptionScope";
import { notApplicableSentence } from "./notApplicable";
import type { TextEdits } from "./textEdits";
import { reportProfileOf } from "./wording/profile";
import { wordingFor } from "./wording/registry";

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * The words of the Description page, worked out from the inspection: the description's paragraphs and the page's own sentences about the
 * property, the project works and the scope, with the wording the reviewer gave them. Used by the page (components/ReportDescription.tsx),
 * and by a post-dilapidation that takes the inspection as its prior report (postdilap/fromApp.ts). Kept free of React.
 */
export function descriptionWords(inspection: Inspection, reportText: string) {
  const lines = reportText
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const keyOf = (s: Inspection["sections"][number]) => s.key ?? s.id;
  const description = inspection.sections.find((s) => keyOf(s).startsWith("description"));
  const wording = wordingFor(reportProfileOf(inspection.type, inspection.propertyType));
  // What Job Information adds to the description's first sentence (Commercial: the business name / signage).
  const jobInfo = (inspection.sections.find((s) => keyOf(s).startsWith("job-info"))?.answers as Record<string, unknown> | null | undefined) ?? {};
  const paras = wording.descriptionLead && lines.length ? [wording.descriptionLead(lines[0]!, jobInfo), ...lines.slice(1)] : lines;

  // Scope, Safety and Limitations fields (projectSiteAddress, siteSide, siteDirection, scopeForInspection, ...) live in this section's
  // own `fields` -- populated by the generic per-field fallback in templateFields.ts since they're deliberately excluded from the composed
  // property-description paragraph. Reading them here lets the scope block show the reference report's actual filled-in sentence instead of
  // an unfilled "[direction] / [compass point]" placeholder whenever the inspector has answered them.
  const fields = (description?.fields as Record<string, unknown> | null | undefined) ?? {};
  // A report type can word the works and scope sentences itself (Public Assets does); the others keep the standard ones (descriptionScope.ts).
  const surveyParts = (inspection.sections.find((s) => keyOf(s) === "elevations")?.answers as { parts?: unknown } | null | undefined)?.parts;
  // Each survey part by its name, with its road or lane when the name does not already say it ("Part B - Laneway beside no. 24 (Gwynne Lane)").
  const areaNames = (Array.isArray(surveyParts) ? (surveyParts as Record<string, unknown>[]) : []).map((p, i) => {
    const name = str(p?.partName) || `Part ${String.fromCharCode(65 + i)}`;
    const road = str(p?.roadName);
    return road && !name.toLowerCase().includes(road.toLowerCase()) ? `${name} (${road})` : name;
  });
  const { works, scope, areas } = scopeOfInspectionSentences(wording, fields, Array.isArray(surveyParts) ? surveyParts.length : 0, areaNames);
  /** The page's own sentences the reviewer retyped ("" = left out of the report). */
  const overrides = ((description?.textEdits as TextEdits | null | undefined)?.blocks ?? {}) as Record<string, string>;

  return {
    description, wording, paras, fields, works, scope, areas, overrides,
    propertyNote: wording.propertyNote?.(jobInfo) ?? "",
    /** Every item the inspector answered "Not applicable (N/A)", in one sentence; "" when there is none. */
    notApplicable: notApplicableSentence(inspection.sections ?? []),
    /** One of the page's own sentences as it prints: the reviewer's wording, else the standard one. */
    printed: (key: string, standard: string | undefined): string => (key in overrides ? overrides[key]! : (standard ?? "")),
  };
}
