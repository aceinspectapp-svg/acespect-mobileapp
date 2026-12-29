// Item 13: the report's headings can be edited per inspection (Inspection.sectionHeadings; components/SectionHeading.tsx). An edited
// heading is printed in its place in the report page (the PDF and the Word file are made from it) -- a section's own heading, or one of
// the template's part headings -- and nothing else changes. Reset (no entry) prints exactly the report as before. The reviewer's preview
// lets a heading be clicked and edited; anywhere else it is plain text.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { reportPageRenderer, walkingAnswers } from "./fixtures/render-report-page.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const r = await reportPageRenderer(webRoot);
after(() => r.close());
const { flattenSectionToDraft } = await r.server.ssrLoadModule("/src/web/templateFields.ts");
const { HeadingText, ReportHeadingsContext, headingText } = await r.server.ssrLoadModule("/src/web/components/SectionHeading.tsx");
const { ReportEditContext } = await r.server.ssrLoadModule("/src/web/components/EditableText.tsx");

/** The page's visible text, one line per block, so a change shows as the lines it changed. */
const lines = (html) => html.replace(/<(p|div|h\d|li|tr|td|section)\b[^>]*>/g, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").split("\n").map((l) => l.trim()).filter(Boolean);
/** The lines that differ between two pages (same length expected: a heading is replaced, not added). */
function changed(before, after) {
  const a = lines(before), b = lines(after);
  assert.equal(b.length, a.length, "no line added or removed");
  return a.flatMap((l, i) => (l === b[i] ? [] : [[l, b[i]]]));
}
const answersOf = (P) => Object.fromEntries([...r.formsOf(P.inspectionType, P.propertyType)].map(([k, t]) => [k, walkingAnswers(t.fields, 0)]));
/** The template's part headings (PART:: marks) in the composed sections' text. */
function partTitles(P, answers) {
  const out = new Set();
  for (const [k, t] of r.formsOf(P.inspectionType, P.propertyType)) {
    if (k === "job-info") continue;
    for (const m of flattenSectionToDraft(t.fields, answers[k] ?? {}, k, P).reportText.matchAll(/^PART::(.+)$/gm)) out.add(m[1].trim());
  }
  return [...out];
}

describe("item 13: a section's own heading, edited, is printed in its place; nothing else changes", () => {
  for (const [P, key, template] of [
    [{ inspectionType: "dilapidation", propertyType: "residential_house" }, "garage_carport_sheds", null],
    [{ inspectionType: "pre_purchase", propertyType: "residential_house" }, "roof_chimneys", "Roof"],
    // (Pre-Purchase Apartment prints its headings the same way as Pre-Purchase House: PrePurchaseReport.tsx.)
    [{ inspectionType: "dilapidation", propertyType: "apartment" }, "driveway", null],
  ]) {
    it(`${P.inspectionType} / ${P.propertyType}: ${key}`, () => {
      const answers = answersOf(P);
      const before = r.render(P, answers);
      const name = template ?? r.formsOf(P.inspectionType, P.propertyType).get(key).name;
      const edited = r.render(P, answers, {}, { sectionHeadings: { [key]: "Our own heading" } });
      const diff = changed(before, edited);
      assert.ok(diff.length >= 1, "the heading changed");
      for (const [from, to] of diff) {
        // The heading itself, or a line naming it (the Condition Summary's list, a page title).
        assert.ok(to === "Our own heading" || from.replace(name, "Our own heading") === to, `only the heading: "${from}" -> "${to}"`);
      }
      assert.ok(diff.some(([, to]) => to === "Our own heading"), "the heading is printed");
      assert.equal(r.render(P, answers, {}, { sectionHeadings: {} }), before, "reset: the report exactly as before");
      assert.equal(r.render(P, answers, {}, { sectionHeadings: { [key]: "   " } }), before, "an empty heading is never printed");
    });
  }
});

describe("item 13: one of the template's part headings, edited, is printed in its place", () => {
  for (const P of [{ inspectionType: "dilapidation", propertyType: "commercial_properties" }, { inspectionType: "dilapidation", propertyType: "apartment" }]) {
    it(`${P.inspectionType} / ${P.propertyType}`, () => {
      const answers = answersOf(P);
      const titles = partTitles(P, answers);
      assert.ok(titles.length > 0, "has part headings");
      const before = r.render(P, answers);
      // A part heading the same as its section's own is printed once, as the section's heading (and edited as that): one that is not.
      const title = titles.find((t) => lines(before).includes(t) && r.render(P, answers, {}, { sectionHeadings: { [`PART::${t}`]: "Our own part heading" } }) !== before);
      assert.ok(title, `a part heading printed on its own line (${titles.join(", ")})`);
      const edited = r.render(P, answers, {}, { sectionHeadings: { [`PART::${title}`]: "Our own part heading" } });
      const diff = changed(before, edited);
      assert.ok(diff.length >= 1);
      for (const [from, to] of diff) assert.equal(from.replace(title, "Our own part heading"), to);
      assert.equal(r.render(P, answers, {}, { sectionHeadings: {} }), before);
    });
  }
});

describe("item 13: the heading in the reviewer's preview", () => {
  const html = (edit, headings = {}) => renderToStaticMarkup(createElement(ReportEditContext.Provider, { value: edit },
    createElement(ReportHeadingsContext.Provider, { value: headings }, createElement(HeadingText, { slot: "garage", template: "Garage" }))));
  it("can be clicked to edit only in the preview (saveHeading); locked when the section is; plain in the report", () => {
    assert.equal(html(null), "Garage");
    assert.match(html({ editable: true, saveHeading: async () => {} }), /data-heading-slot="garage"[^>]*>Garage</);
    assert.match(html({ editable: false, saveHeading: async () => {} }), /data-heading-locked/);
    assert.match(html({ editable: true, saveHeading: async () => {} }, { garage: "Garage and Carport" }), /data-heading-edited[^>]*>Garage and Carport</);
    assert.equal(headingText({ garage: "  " }, "garage", "Garage"), "Garage");
  });
  it("Save, Cancel and Reset to the template's heading; never empty", () => {
    const src = readFileSync(resolve(webRoot, "src/web/components/SectionHeading.tsx"), "utf8");
    for (const s of ['data-action="heading-save"', 'data-action="heading-cancel"', 'data-action="heading-reset"', "A heading cannot be empty.", "disabled={busy || !draft.trim()}"]) assert.ok(src.includes(s), s);
    const view = readFileSync(resolve(webRoot, "src/web/pages/reviewer/ReviewerFormView.tsx"), "utf8");
    assert.ok(view.includes("saveHeading: (slot, template, text) => setSectionHeading(inspection!.id, slot, template, text)"));
    assert.ok(view.includes("<ReportHeadingsContext.Provider value={inspection.sectionHeadings ?? {}}>"));
  });
});
