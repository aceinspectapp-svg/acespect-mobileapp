import type { TemplateField } from "./templateFields";
import { toSlug, type ReportProfile } from "./wording/profile";
import { REPORT_FIELD_ORDER } from "./reportFieldOrder.data";

/**
 * The report reads a section's questions in the order they had on the form before align-dilap-form-dec2026-2.ts put the form in its
 * standard order (photos -> condition -> defects -> overview -> obscured by -> elements -> notes; rooms first in Dilapidation House
 * Internal Areas). Some report types word a section in the order of its questions, so without this a form-only change would move
 * report text. A question the old order doesn't name (added since) keeps its place after the question it follows on the form now.
 * Any other section comes back as the same array, untouched.
 */
export function inReportOrder(profile: ReportProfile, sectionKey: string | undefined, fields: TemplateField[]): TemplateField[] {
  const plan = sectionKey ? REPORT_FIELD_ORDER[`${toSlug(profile.inspectionType)}|${toSlug(profile.propertyType)}|${sectionKey}`] : undefined;
  return plan ? ordered(fields, "", plan) : fields;
}

function ordered(fields: TemplateField[], path: string, plan: Record<string, string[]>): TemplateField[] {
  let list = fields;
  const target = plan[path];
  if (target) {
    const rank = new Map(target.map((k, i) => [k, i]));
    const form = fields.map((f, i) => ({ f, i })).sort((a, b) => (a.f.order ?? 0) - (b.f.order ?? 0) || a.i - b.i).map((x) => x.f);
    // A question the old order doesn't name sorts just after the nearest one before it on the form that it does name.
    let last = -1;
    let step = 0;
    const keyed = form.map((f) => {
      const r = rank.get(f.key);
      if (r !== undefined) {
        last = r;
        step = 0;
        return { f, at: r };
      }
      step += 1;
      return { f, at: last + step / 1000 };
    });
    list = keyed.sort((a, b) => a.at - b.at).map((x, i) => ({ ...x.f, order: i }));
  }
  const prefix = path ? `${path}.` : "";
  return list.map((f) =>
    f.type === "repeating-group" && f.itemFields && Object.keys(plan).some((p) => p === `${prefix}${f.key}` || p.startsWith(`${prefix}${f.key}.`))
      ? { ...f, itemFields: ordered(f.itemFields, `${prefix}${f.key}`, plan) }
      : f,
  );
}
