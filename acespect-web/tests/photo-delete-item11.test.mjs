// Item 11: a deleted photo the inspection still links to (the server lists it in `deletedPhotoIds`: deleted on the phone, whose save of
// that section has not arrived; every other deleted photo is out of the inspection already) is not printed, numbered or counted anywhere in the report page -- the PDF and the Word file are made from it -- and the photos after it close up,
// so its number is free. "Exclude from report" is unchanged (not printed; still the inspection's photo, still in the zip: the backend's
// photoDeletion tests). The reviewer's panel says which is which.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { reportPageRenderer, walkingAnswers } from "./fixtures/render-report-page.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const r = await reportPageRenderer(webRoot);
after(() => r.close());
const { withoutDeletedPhotos, isDeletedPhoto } = await r.server.ssrLoadModule("/src/web/report.ts");

/** Every section answered, each photo at a real photo address (a uuid), each section's photos uploaded. */
function inspectionOf(P) {
  // Each section's photos their own (the walking answers name a photo by its question, the same in several sections).
  const answers = Object.fromEntries([...r.formsOf(P.inspectionType, P.propertyType)].map(([k, t]) => {
    const ids = new Map();
    return [k, JSON.parse(JSON.stringify(walkingAnswers(t.fields, 0)).replace(/\/api\/v1\/media\/([^"]+)/g, (_m, name) => { if (!ids.has(name)) ids.set(name, randomUUID()); return `/api/v1/media/${ids.get(name)}`; }))];
  }));
  const photos = Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, [...new Set(JSON.stringify(a).match(/\/api\/v1\/media\/[0-9a-f-]{36}/g) ?? [])]]));
  return { answers, photos };
}
/** The report's "Photo N" captions, each with the photo printed just before it. */
function captions(html) {
  const out = [];
  let last = null;
  for (const m of html.matchAll(/<img[^>]*src="([^"]+)"|>Photo (\d+)</g)) {
    if (m[1]) last = /\/media\/([0-9a-f-]{36})/.exec(m[1])?.[1] ?? null;
    else out.push({ n: Number(m[2]), id: last });
  }
  return out;
}

for (const P of [{ inspectionType: "dilapidation", propertyType: "residential_house" }, { inspectionType: "pre_purchase", propertyType: "residential_house" }]) {
  describe(`item 11, ${P.inspectionType} / ${P.propertyType}: a deleted photo is left out of the report page`, () => {
    const { answers, photos } = inspectionOf(P);
    const before = r.render(P, answers, photos);
    const numbered = captions(before);
    const gone = numbered[2].id; // the report's "Photo 3"
    const afterHtml = r.render(P, answers, photos, { deletedPhotoIds: [gone] });
    const now = captions(afterHtml);
    it("is nowhere on the page", () => {
      assert.ok(before.includes(gone));
      assert.ok(!afterHtml.includes(gone));
    });
    it("the photos after it close up: its number goes to the next photo, with no gap", () => {
      assert.equal(numbered.filter((c) => c.id === gone).length, 1, "printed once");
      assert.equal(now.length, numbered.length - 1);
      assert.deepEqual(now.map((c) => c.n), now.map((_, i) => i + 1));
      assert.deepEqual(now.map((c) => c.id), numbered.filter((c) => c.id !== gone).map((c) => c.id));
    });
    it("nothing else changes when no photo is deleted", () => {
      assert.equal(r.render(P, answers, photos, { deletedPhotoIds: [] }), before);
    });
  });
}

describe("item 11: withoutDeletedPhotos", () => {
  const a = `/api/v1/media/${randomUUID()}`;
  const b = `/api/v1/media/${randomUUID()}?e=1&s=sig`;
  const inspection = { deletedPhotoIds: [b.slice(14, 50).toUpperCase()], sections: [{ photos: [a, b], answers: { rows: [{ photos: [b, a] }] }, damages: [{ photos: [b] }], reportText: "text", fields: { frontPhotoPicks: [b] } }] };
  it("takes a deleted photo out of every list of every section (signed or not, any case); nothing else", () => {
    const [s] = withoutDeletedPhotos(inspection).sections;
    assert.deepEqual(s.photos, [a]);
    assert.deepEqual(s.answers.rows[0].photos, [a]);
    assert.deepEqual(s.damages[0].photos, []);
    assert.deepEqual(s.fields.frontPhotoPicks, []);
    assert.equal(s.reportText, "text");
    assert.equal(isDeletedPhoto(inspection, b), true);
    assert.equal(isDeletedPhoto(inspection, a), false);
  });
  it("is the same inspection when nothing is deleted", () => {
    const none = { sections: inspection.sections };
    assert.equal(withoutDeletedPhotos(none), none);
  });
});

describe("item 11: the reviewer's panel tells Exclude and Delete apart", () => {
  const src = readFileSync(resolve(webRoot, "src/web/components/ReviewerPhotoPanel.tsx"), "utf8");
  it("labels", () => {
    assert.ok(src.includes("Exclude from report (still downloadable)"));
    assert.ok(src.includes("Delete (removed from report and download)"));
  });
  it("Delete asks first, says what it does, and takes a reason", () => {
    assert.match(src, /deleteQuestion\(urls\.length, sectionsWith/); // what it says: deleted-photos.test.mjs
    assert.match(src, /not print \$\{.*?\}, use “Exclude from report” instead\./);
    assert.ok(src.includes("await onDelete(urls, reason)"));
    const dialog = readFileSync(resolve(webRoot, "src/web/components/PhotoDialog.tsx"), "utf8");
    assert.ok(dialog.includes("data-delete-reason"));
    // The "Photos" window asks for one too.
    assert.match(readFileSync(resolve(webRoot, "src/web/components/InspectionPhotosWindow.tsx"), "utf8"), /askReason onAnswer=/);
  });
  it("the report page and the reviewer's view leave deleted photos out", () => {
    assert.ok(readFileSync(resolve(webRoot, "src/web/pages/ReportView.tsx"), "utf8").includes("withoutRetiredSentences(withoutDeletedPhotos(loaded))"));
    const view = readFileSync(resolve(webRoot, "src/web/pages/reviewer/ReviewerFormView.tsx"), "utf8");
    assert.ok(view.includes("withoutDeletedPhotos({ deletedPhotoIds: inspection.deletedPhotoIds, sections: [shownSection] })"));
  });
});
