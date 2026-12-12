// Run with: npm test
// Post-dilapidation report wording (src/web/postdilap/wording.ts), as the office template "ACESPECT Post Dilapidation_Office Template
// Nov 2026" sets it out: the original's observations with their photo numbers removed, then the update in bold with new photo numbers.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true, fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{}}' }, logLevel: "error" });
after(() => server.close());
const w = await server.ssrLoadModule("/src/web/postdilap/wording.ts");

const section = {
  id: "s1", group: "EXTERNAL", title: "Fences", notInspected: false, pages: [3],
  photos: [{ id: "o0", url: "/o0", page: 3 }],
  paragraphs: [
    { id: "p1", kind: "item", photoRefs: ["0353"], photos: [{ id: "o1", url: "/o1", page: 3 }], text: "The left-hand fence is constructed of metal sheets and is in satisfactory condition. Please refer to Photographs 0353, 0355 and 0356." },
    { id: "p2", kind: "item", photoRefs: ["0432"], photos: [], text: "At the second panel, there is a crack approximately 1 millimetre wide. Please refer to Photograph 0432." },
    { id: "p3", kind: "not_inspected", photoRefs: [], photos: [], text: "The rear fence could not be inspected." },
  ],
};

describe("post-dilapidation wording", () => {
  it("removes the original photo numbers, keeping the reference itself", () => {
    assert.equal(w.withoutPhotoNumbers("In poor condition. Please refer to Photographs 0354 to 0391, 0471 and 0534 to 0537."), "In poor condition. Please refer to Photographs.");
    assert.equal(w.withoutPhotoNumbers("A crack. Please refer to Photograph 0432."), "A crack. Please refer to Photograph.");
    assert.equal(w.withoutPhotoNumbers("No reference here."), "No reference here.");
  });

  it("uses the template's update wording", () => {
    assert.equal(w.generatedNow({ status: "no_change" }), "No visible significant change.");
    assert.equal(w.generatedNow({ status: "no_change", note: "sections were obscured by stored goods" }), "No visible significant change. Sections were obscured by stored goods.");
    assert.equal(w.generatedNow({ status: "changed", note: "the crack has widened to 2 millimetres" }), "The crack has widened to 2 millimetres.");
    assert.equal(w.generatedNow({ status: "inspected_now", note: "the rear fence is in fair condition" }), "The rear fence is in fair condition.");
    assert.equal(w.generatedNow(undefined), "Not recorded at this inspection.");
    assert.equal(w.exceptForItems(1), "No visible significant change except for one item.");
    assert.equal(w.exceptForItems(2), "No visible significant change except for two items.");
    assert.equal(w.exceptForItems(10), "No visible significant change except for 10 items.");
  });

  it("lets the reviewer's wording replace the generated update", () => {
    assert.equal(w.nowText({ status: "no_change", wording: "No visible significant change except for one item." }), "No visible significant change except for one item.");
  });

  it("builds a section: original text, bold update, photos in print order", () => {
    const m = w.sectionModel(section, {
      baselineSectionId: "s1",
      obscuredBy: "stored goods",
      sectionPhotos: ["/n0"],
      paragraphs: { p1: { status: "no_change" }, p2: { status: "changed", note: "now 2 millimetres wide", photos: ["/n1", "/n2"], showOriginal: true }, p3: { status: "inspected_now", note: "in fair condition" } },
      newObservations: [{ id: "x", location: "Rear fence", defectType: "Crack", widthMm: 1.5, preExisting: "no", photos: ["/n3"], showOriginal: false }],
    });
    assert.equal(m.intro, "Sections were obscured by stored goods.");
    assert.deepEqual(m.allPhotos, ["/n0", "/n1", "/n2", "/n3"]);
    assert.equal(m.paragraphs[0].original, "The left-hand fence is constructed of metal sheets and is in satisfactory condition. Please refer to Photographs.");
    assert.equal(m.paragraphs[1].now, "Now 2 millimetres wide.");
    assert.equal(m.paragraphs[1].originalPhotos.length, 0, "p2 has no original photo to show");
    assert.equal(m.paragraphs[0].originalPhotos.length, 0, "switch off: no original photo");
    assert.match(m.observations[0].text, /^New observation: at rear fence, there is a crack approximately 1\.5 millimetres wide\. This was not visible in the photographs of the previous report\.$/);
    assert.deepEqual(m.observations[0].originalPhotos, []);
  });

  it("leaves out photos the reviewer excluded", () => {
    const m = w.sectionModel(section, { baselineSectionId: "s1", paragraphs: { p1: { status: "changed", note: "x", photos: ["/n1?sig=1", "/n2"] } } }, { excluded: new Set(["/n1"]) });
    assert.deepEqual(m.paragraphs[0].newPhotos, ["/n2"]);
  });

  it("writes the scope as the template does, from the original's own scope", () => {
    const original = { originalJobNo: "V240848", originalDateText: "Tuesday, 30 July 2024", meta: { scope: "The project works are the Warragul NE Branch Sewer Project, which is at the right - approximately east - of the site of this inspection. The scope for inspection is external and internal to all structures. Selected photographs are displayed in this report. For a full download of 528 photographs provided by the Houspect survey please go to the link in the Photographs heading on page 2 of the report." } };
    const p = w.scopeParagraphs(original, 120, { publicAssets: false, third: false });
    assert.equal(p[0], "The project works are the Warragul NE Branch Sewer Project, which is at the right - approximately east - of the site of this inspection.");
    assert.equal(p[1], "The scope for inspection is external and internal to all structures.");
    assert.equal(p[2], "The initial observations in Houspect Report V240848, dated 30 July 2024, are provided followed by the latest inspection updates in bold. All new photographs have been provided. New observations are included at the relevant sections in the report.");
    assert.match(p[p.length - 1], /For a full download of 120 photographs/);
    const pa = w.scopeParagraphs(original, 5, { publicAssets: true, third: false });
    assert.match(pa[0], /^This is a post-project inspection \(refer pre-project Houspect Report V240848, dated 30 July 2024\)\./);
    assert.match(pa[1], /relevant locations in the report\.$/);
  });

  it("3rd inspection: the 2nd inspection's update sits between the initial wording and the new one", () => {
    const third = { ...section, paragraphs: [{ ...section.paragraphs[0], priorUpdate: "No visible significant change. Please refer to Photographs 2772 to 2775." }] };
    const m = w.sectionModel(third, { baselineSectionId: "s1", paragraphs: { p1: { status: "no_change" } } });
    assert.equal(m.paragraphs[0].prior, "No visible significant change. Please refer to Photographs.");
    assert.match(w.sectionReportText(m), /satisfactory condition\. Please refer to Photographs\. No visible significant change\. Please refer to Photographs\. No visible significant change\.$/);
  });

  it("3rd inspection: the scope names both earlier reports, and drops the original's own update sentences", () => {
    const original = {
      originalJobNo: "V240630", originalDateText: "Friday, 14 June 2024",
      meta: {
        firstReport: { jobNo: "V230412", dateText: "27 March 2023" },
        scope: "The project works are the North East Link, which is at the rear of the site of this inspection. The scope for inspection is external only to all areas. The initial observations in Houspect Report V230412 dated 27 March 2023, are provided followed by the latest inspection updates in bold. All new photographs have been provided.",
      },
    };
    const v = w.templateVariant(original, "residential_house");
    assert.deepEqual(v, { publicAssets: false, third: true });
    const p = w.scopeParagraphs(original, 40, v);
    assert.deepEqual(p.slice(0, 3), [
      "The project works are the North East Link, which is at the rear of the site of this inspection.",
      "The scope for inspection is external only to all areas.",
      "The initial observations in Houspect Report V230412, inspection date 27 March 2023, are provided, followed by the second inspection updates in Houspect Report V240630, inspection date 14 June 2024, in italics, followed by the latest inspection updates in bold. All new photographs have been provided. New observations are included at the relevant locations in the report.",
    ]);
    assert.equal(w.reportTitleFor(v), "Post Dilapidation Report");
    assert.equal(w.reportTitleFor({ publicAssets: true, third: false }), "Post Dilapidation Report - Public Assets");
  });
});
