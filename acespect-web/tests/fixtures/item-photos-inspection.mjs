// A test inspection for every report type, built from the published templates (acespect-backend/prisma/templates-snapshot.json):
// every question answered, every repeated item (side, fence, room, paving area, wall, roof section, structure, survey part, ...) present
// with photos of its own, every element photo question (cladding, windows, eaves, downpipes, wide views, ...) and every defect with
// photos too. Deterministic, so a report composed from it can be compared before and after a change (tests/report-item-photos.test.mjs).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const preForms = (file) => JSON.parse(readFileSync(resolve(here, file), "utf8")).sections;
const PRE_DEC2026_2 = { ...preForms("dilap-forms-pre-defect-question.json"), ...preForms("templates-pre-dec2026-2.json"), ...preForms("description-pre-construction-stage.json") };
/**
 * Pre-Purchase House, Commercial and Apartment as their forms were before align-ppi-source-dec2026.ts (fixtures/ppi-forms-pre-source-dec2026.json):
 * an inspection started on them keeps them, and its report must print as before. The new forms' wording: tests/report-ppi-source-dec2026.test.mjs.
 */
export function withPrePurchaseAsBefore(rows) {
  const before = JSON.parse(readFileSync(resolve(here, "ppi-forms-pre-source-dec2026.json"), "utf8")).rows;
  const replaced = new Set(before.map((t) => `${t.inspectionType}|${t.propertyType}`));
  return [...rows.filter((t) => !replaced.has(`${t.inspectionType}|${t.propertyType}`)), ...before];
}
export const SNAPSHOT = withPrePurchaseAsBefore(JSON.parse(readFileSync(resolve(here, "../../../acespect-backend/prisma/templates-snapshot.json"), "utf8")));

export const PROFILES = [
  ["pre_purchase", "residential_house"], ["pre_purchase", "apartment"], ["pre_purchase", "commercial_properties"],
  ["dilapidation", "residential_house"], ["dilapidation", "apartment"], ["dilapidation", "commercial_properties"], ["dilapidation", "public_assets"],
  ["investigations", "residential_house"], ["investigations", "apartment"], ["investigations", "commercial_properties"],
  ["construction_stage", "residential_house"], ["construction_stage", "apartment"],
].map(([inspectionType, propertyType]) => ({ inspectionType, propertyType }));

/** The published sections of a report type, latest version of each, in the snapshot's order. */
export function sectionsOf(profile) {
  const latest = new Map();
  for (const t of SNAPSHOT) {
    if (t.inspectionType !== profile.inspectionType || t.propertyType !== profile.propertyType) continue;
    if (t.status && t.status !== "PUBLISHED") continue;
    const had = latest.get(t.sectionKey);
    if (!had || (t.version ?? 0) > (had.version ?? 0)) latest.set(t.sectionKey, t);
  }
  return [...latest.values()];
}

// An answer that would make the item or section absent / not applicable is never chosen (nor "Not obscured", Dec 2026: it says nothing).
const AVOID = /not_applicable|^n\/?a$|^no$|^none|not_inspected|not_present|no_access|^nil$|^not_obscured$/i;
const usable = (opts) => (opts ?? []).filter((o) => !AVOID.test(String(o.value)) && !AVOID.test(String(o.label)));

/** Answers for one section's fields. `next()` hands out photo addresses, each new. */
export function answersFor(fields, next, depth = 0) {
  const out = {};
  for (const f of fields) {
    const opts = usable(f.options);
    switch (f.type) {
      case "pill-select":
      case "color-select": {
        const yes = (f.options ?? []).find((o) => o.value === "yes");
        const pick = yes ?? (f.type === "color-select" ? opts[1] ?? opts[0] : opts[0]);
        if (pick) out[f.key] = pick.value;
        break;
      }
      case "chip-multiselect":
      case "tile-multiselect":
      case "select-tiles":
        // A Public Assets part's "what is present" ticks every category, so every category is described (and has its photos).
        if (opts.length) out[f.key] = (f.key === "itemsPresent" ? opts : opts.slice(0, 2)).map((o) => o.value);
        break;
      case "yesno": out[f.key] = "yes"; break;
      case "text": out[f.key] = `Sample ${f.key}`; break;
      case "textarea": out[f.key] = `Sample ${f.key} note`; break;
      case "numeric": out[f.key] = 3; break;
      case "date": out[f.key] = "2026-11-20"; break;
      case "photos": out[f.key] = [next(), next()]; break;
      case "damage-list":
        out[f.key] = depth > 2 ? [] : [answersFor(f.itemFields ?? [], next, depth + 1)];
        break;
      case "repeating-group": {
        if (depth > 2) break;
        const fixed = f.repeat?.fixedInstances ?? [];
        const one = () => answersFor(f.itemFields ?? [], next, depth + 1);
        out[f.key] = fixed.length && f.repeat?.presentation !== "strip"
          ? Object.fromEntries(fixed.slice(0, 3).map((x) => [x.key, one()]))
          : [one(), one()];
        break;
      }
      default: break;
    }
  }
  return out;
}

/** Every section of a report type answered, with photo addresses /media/<profile>-<n> (each one different). */
export function inspectionFor(profile) {
  let n = 0;
  const next = () => `/api/v1/media/${profile.inspectionType}-${profile.propertyType}-${++n}`;
  // Answers are made from the form as it was before align-dilap-form-dec2026-2.ts (fixtures/templates-pre-dec2026-2.json) and before
  // align-dilap-construction-stage-dec2026.ts (fixtures/description-pre-construction-stage.json): what old
  // inspections hold. The section is composed with the current form.
  return sectionsOf(profile).map((t) => ({
    key: t.sectionKey,
    name: t.name,
    fields: t.fields,
    answers: answersFor(PRE_DEC2026_2[`${profile.inspectionType}|${profile.propertyType}|${t.sectionKey}`]?.fields ?? t.fields, next),
  }));
}
