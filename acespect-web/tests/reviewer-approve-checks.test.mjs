// Run with: npm test
// Pre-deploy check of c2cef83, finding 2: on the reviewer's form, Approve approved what was saved while Field Data edits were still
// unsaved (the reviewer thought their edits were in), and a defect with no description or no photo could be saved and approved; the
// form did not say which. Now:
//  - Approve (the section's own, the Section Decision one and Approve All) is refused while the section has edits not saved yet;
//  - Approve is refused while a recorded defect has no description or photo (its list's `repeat.requiredInEach`), and Save Changes is
//    refused when the edits leave one so; the missing answers are named and outlined in red.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { incompleteDefects } = await server.ssrLoadModule("/src/web/templateFields.ts");
const { SectionFieldEditor } = await server.ssrLoadModule("/src/web/components/SectionFieldEditor.tsx");

const snap = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const form = (inspectionType, propertyType, sectionKey) =>
  snap.filter((t) => t.inspectionType === inspectionType && t.propertyType === propertyType && t.sectionKey === sectionKey).sort((a, b) => b.version - a.version)[0].fields;

const driveway = form("dilapidation", "apartment", "driveway");
const PHOTO = "/api/v1/media/00000001-0000-4000-8000-000000000001";
const defect = (more) => ({ location: "driveway", damageType: "Surface Damage", sub_surface: "Spalling", ...more });

describe("a defect's description and photo", () => {
  it("the form asks each defect for them, and Photographs is not marked required on its own (so it was never outlined)", () => {
    const list = driveway.find((f) => f.key === "damages");
    assert.deepEqual(list.repeat.requiredInEach, ["notes", "photos"]);
    assert.equal(list.itemFields.find((f) => f.key === "photos").required, false);
  });

  it("a defect without them is named; one with both is not; no defects recorded: nothing", () => {
    const gaps = incompleteDefects(driveway, { present: "yes", hasDefects: "yes", damages: [defect({ notes: "", photos: [] }), defect({ notes: "Spalling to the slab", photos: [PHOTO] }), defect({ notes: "Chipped edge" })] });
    assert.equal(gaps.length, 3, gaps.join(" | "));
    assert.ok(gaps.some((g) => /Defect 1\b.*Description/.test(g)), gaps.join(" | "));
    assert.ok(gaps.some((g) => /Defect 1\b.*Photo/.test(g)), gaps.join(" | "));
    assert.ok(gaps.some((g) => /Defect 3\b.*Photo/.test(g)), gaps.join(" | "));
    assert.ok(!gaps.some((g) => /Defect 2\b/.test(g)), "the complete defect is not named");
    assert.deepEqual(incompleteDefects(driveway, { present: "yes", hasDefects: "no" }), []);
    assert.deepEqual(incompleteDefects(driveway, {}), []);
  });

  it("other gaps (a question not answered) are not a defect's: Approve is not refused over them", () => {
    assert.deepEqual(incompleteDefects(driveway, { present: "yes", hasDefects: "yes", damages: [defect({ notes: "Spalling", photos: [PHOTO], location: "" })] }), []);
  });

  it("Construction: a defect in its list needs its location, description and photo", () => {
    const fields = form("construction_stage", "residential_house", "fr_defects");
    const list = fields.find((f) => f.key === "defects");
    const answers = { [list.key]: [{ location: "Kitchen", description: "", photos: [] }] };
    if (list.gate) answers[list.gate.fieldKey] = list.gate.equals;
    const gaps = incompleteDefects(fields, answers);
    assert.equal(gaps.length, 2, gaps.join(" | "));
  });

  it("the missing ones are outlined when the form shows what is missing", () => {
    const render = (showMissing) =>
      renderToStaticMarkup(createElement(SectionFieldEditor, { fields: driveway, scope: { present: "yes", hasDefects: "yes", damages: [defect({ notes: "", photos: [] })] }, onChange: () => {}, readOnly: false, showMissing }));
    const outlined = (html) => (html.match(/border:1\.5px solid #dc2626/g) ?? []).length;
    const on = render(true);
    assert.ok(outlined(on) >= 2, `outlined: ${outlined(on)}`);
    // The Photographs box is outlined: the outline wraps its label.
    assert.match(on, /border:1\.5px solid #dc2626[^>]*>(?:(?!<\/div>).)*Photographs/s);
    assert.equal(outlined(render(false)), 0);
  });
});

describe("the reviewer's form", () => {
  const view = readFileSync(resolve(webRoot, "src/web/pages/reviewer/ReviewerFormView.tsx"), "utf8");
  const approveSection = view.slice(view.indexOf("async function approveSection"), view.indexOf("async function approveSection") + 800);
  const approveAll = view.slice(view.indexOf("async function approveAll"), view.indexOf("async function approveAll") + 900);

  it("unsaved edits: Field Data answers, restored photos or the Job Information form", () => {
    assert.match(view, /function hasUnsavedEdits\(section: FormSection\): boolean \{\n\s+return section\.id in answerEdits \|\| \(restoreEdits\[section\.id\]\?\.length \?\? 0\) > 0 \|\| jobInfoDirty === section\.id;/);
    assert.match(view, /onDirtyChange=\{\(d\) => setJobInfoDirty\(d \? selectedSection\.id : null\)\}/);
  });

  it("Approve refuses unsaved edits, then incomplete defects (outlining them), before approving", () => {
    const unsaved = approveSection.indexOf("hasUnsavedEdits(section)");
    const gaps = approveSection.indexOf("defectGapsFor(section)");
    const outline = approveSection.indexOf("setCheckDefects");
    const approve = approveSection.indexOf('setReviewStatus(section.id, "approved")');
    assert.ok(unsaved > 0 && gaps > unsaved && outline > gaps && approve > outline, approveSection);
    assert.ok(approveAll.indexOf("hasUnsavedEdits") > 0 && approveAll.indexOf("defectGapsFor") > 0 && approveAll.indexOf("approveSection") < 0);
    assert.ok(approveAll.indexOf("defectGapsFor") < approveAll.indexOf("api.approveAllSections"), "Approve All checks first");
  });

  it("every Approve goes through the checks; none approves directly", () => {
    assert.doesNotMatch(view, /setReviewStatus\(selectedSection\.id, "approved"\)/);
    assert.equal((view.match(/approveSection\(selectedSection\)/g) ?? []).length, 2);
    assert.equal((view.match(/disabled=\{[^}]*hasUnsavedEdits\(selectedSection\)/g) ?? []).length, 2, "both buttons greyed out while unsaved");
  });

  it("Save Changes refuses a defect the edits leave incomplete; the form outlines it", () => {
    const save = view.slice(view.indexOf("async function saveSectionAnswers"), view.indexOf("async function saveSectionAnswers") + 1600);
    assert.match(save, /const added = defectGapsFor\(section, answers\)\.filter\(\(g\) => !before\.includes\(g\)\);/);
    assert.match(save, /throw new Error\(defectsMessage\(added\)\)/);
    assert.equal((view.match(/showMissing=\{pendingItemsFor\(selectedSection\)\.length > 0 \|\| !!checkDefects\[selectedSection\.id\]\}/g) ?? []).length, 2);
  });
});
