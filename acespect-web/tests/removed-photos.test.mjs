// A photo the reviewer takes out of the inspector's answers in Field Data leaves the report, and is kept as a backup that can be
// restored to the same place (src/web/removedPhotos.ts).
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const R = await server.ssrLoadModule("/src/web/removedPhotos.ts");
const G = await server.ssrLoadModule("/src/web/photoToolGroups.ts");
const { withExcludedPhotosRemoved } = await server.ssrLoadModule("/src/web/report.ts");
const snapshot = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const fields = snapshot.find((t) => t.inspectionType === "dilapidation" && t.propertyType === "residential_house" && t.sectionKey === "paving_paths").fields;
const source = (p) => readFileSync(resolve(webRoot, p), "utf8");

const p = (n, q = "") => `/api/v1/media/00000000-0000-4000-8000-${String(n).padStart(12, "0")}${q}`;
const AT = "2026-12-18T05:41:00.000Z";

// Paving & Paths, Right: four "Pics", one defect "near the downpipe" with four photos (the reviewer's screenshot).
const answers = (over = {}) => ({
  areas: {
    right: {
      present: "yes", material: ["concrete"], condition: "fair", photos: [p(1), p(2), p(3), p(4)], hasDefects: "yes",
      damages: [{ location: "near the downpipe", damageType: "cracking", notes: "Cracked", photos: [p(5), p(6), p(7), p(8)] }],
      ...over,
    },
  },
});
const sectionPhotos = [p(1), p(2), p(3), p(4), p(5), p(6), p(7), p(8)];
const withoutPhoto = (tree, path, url) => G.withPhotoRemoved(tree, path, url);
const DEFECT = ["areas", "right", "damages", 0, "photos"];
const PICS = ["areas", "right", "photos"];

function save({ saved = answers(), staged, next, removed = [], restore, excluded = [], leaveOut } = {}) {
  return R.removedAfterSave({
    savedGroups: G.toolGroups(fields, saved, sectionPhotos), saved, staged: staged ?? next, next, removed, restore, at: AT, excluded, leaveOut,
  });
}

describe("removing a photo in Field Data", () => {
  it("keeps it in the backup with the place it was taken from, and leaves it out of the report", () => {
    const next = withoutPhoto(answers(), DEFECT, p(6));
    const r = save({ next });
    assert.deepEqual(r.removed, [
      { url: p(6), from: DEFECT, index: 1, where: "Right › Defect 1 › Photographs", detail: "near the downpipe", at: AT },
    ]);
    assert.deepEqual(r.excluded, [p(6)]);
  });

  it("takes each photo of a deleted defect, named by the place it had", () => {
    const next = answers({ damages: [] });
    const r = save({ next });
    assert.deepEqual(r.removed.map((e) => [e.url, e.where, e.index]), [
      [p(5), "Right › Defect 1 › Photographs", 0], [p(6), "Right › Defect 1 › Photographs", 1],
      [p(7), "Right › Defect 1 › Photographs", 2], [p(8), "Right › Defect 1 › Photographs", 3],
    ]);
  });

  it("is not a removal when the photo is still in another answer of the section", () => {
    const next = withoutPhoto(answers({ photos: [p(1), p(2), p(3), p(4), p(6)] }), DEFECT, p(6));
    assert.equal(save({ saved: answers({ photos: [p(1), p(2), p(3), p(4), p(6)] }), next }), null);
  });

  it("does not count a photo-panel move to the section's own photos as a removal", () => {
    // The panel takes p(2) out of its answer on purpose (it then prints under "Other photos of this section"); no Field Data edits.
    const next = withoutPhoto(answers(), PICS, p(2));
    assert.equal(save({ staged: answers(), next }), null);
  });

  it("still records a Field Data removal that a photo-panel change saves with it", () => {
    const staged = withoutPhoto(answers(), DEFECT, p(6));
    const next = withoutPhoto(staged, PICS, p(2)); // the panel's own move
    const r = save({ staged, next });
    assert.deepEqual(r.removed.map((e) => e.url), [p(6)]);
  });

  it("keeps a photo already left out of the report left out, without listing it twice", () => {
    const r = save({ next: withoutPhoto(answers(), DEFECT, p(6)), excluded: [p(6, "?sig=abc")] });
    assert.equal(r.removed[0].leftOut, true);
    assert.deepEqual(r.excluded, [p(6, "?sig=abc")]);
  });

  it("on an approved section only the backup keeps it out (its left-out photos are locked)", () => {
    const r = save({ next: withoutPhoto(answers(), DEFECT, p(6)), leaveOut: false });
    assert.deepEqual(r.removed.map((e) => e.url), [p(6)]);
    assert.deepEqual(r.excluded, []);
  });

  it("changes nothing when no photo leaves the answers", () => {
    assert.equal(save({ next: answers({ notes: "Edited" }) }), null);
  });
});

describe("restoring a removed photo", () => {
  const entry = { url: p(6), from: DEFECT, index: 1, where: "Right › Defect 1 › Photographs", detail: "near the downpipe", at: AT };
  const removedNow = withoutPhoto(answers(), DEFECT, p(6));

  it("finds its place when it is still there", () => {
    const place = R.restorePlace(entry, G.toolGroups(fields, removedNow, sectionPhotos));
    assert.deepEqual(place.path, DEFECT);
    assert.deepEqual(G.photosAt(G.withPhotoAdded(removedNow, place.path, entry.url, entry.index), DEFECT), [p(5), p(6), p(7), p(8)]);
  });

  it("does not put it under a different defect after the list was renumbered", () => {
    const renumbered = answers({ damages: [{ location: "by the gate", damageType: "cracking", notes: "x", photos: [p(9)] }] });
    assert.equal(R.restorePlace(entry, G.toolGroups(fields, renumbered, sectionPhotos)), null);
  });

  it("has no place once its defect is deleted (it goes back into the section's own photos)", () => {
    assert.equal(R.restorePlace(entry, G.toolGroups(fields, answers({ damages: [] }), sectionPhotos)), null);
  });

  it("leaves the backup and is back in the report once saved", () => {
    const r = save({ saved: removedNow, next: answers(), removed: [entry], excluded: [p(6)] });
    assert.deepEqual(r.removed, []);
    assert.deepEqual(r.excluded, []);
  });

  it("stays left out when it was left out before it was removed", () => {
    const r = save({ saved: removedNow, next: answers(), removed: [{ ...entry, leftOut: true }], excluded: [p(6)] });
    assert.deepEqual(r.removed, []);
    assert.deepEqual(r.excluded, [p(6)]);
  });

  it("put back into the section's own photos, it leaves the backup without a change to the answers", () => {
    const r = save({ saved: removedNow, next: removedNow, removed: [entry], restore: [p(6, "?sig=1")], excluded: [p(6)] });
    assert.deepEqual(r, { removed: [], excluded: [] });
  });

  it("picked again from \"Photos from this inspection\" into another place, it is no longer removed", () => {
    const pickedAgain = G.withPhotoAdded(removedNow, PICS, p(6));
    const r = save({ saved: removedNow, next: pickedAgain, removed: [entry], excluded: [p(6)] });
    assert.deepEqual(r.removed, []);
  });
});

describe("the removed photos as the reviewer has them now", () => {
  const entry = { url: p(6), from: DEFECT, index: 1, where: "Right › Defect 1 › Photographs", detail: "near the downpipe", at: AT };
  const saved = withoutPhoto(answers(), DEFECT, p(6));
  const now = (staged, restore, removed = [entry]) =>
    R.removedNow({ savedGroups: G.toolGroups(fields, saved, sectionPhotos), saved, staged, removed, restore });

  it("lists the saved backup, then a removal not saved yet with where it was", () => {
    const staged = withoutPhoto(saved, PICS, p(3));
    assert.deepEqual(now(staged).map((e) => [e.url, e.where, e.saved, e.index]), [
      [p(6), "Right › Defect 1 › Photographs", true, 1],
      [p(3), "Right › Pics", false, 2],
    ]);
  });

  it("drops a photo restored in Field Data (back in the answers, or put back into the section's own photos)", () => {
    assert.deepEqual(now(answers()), []);
    assert.deepEqual(now(saved, [p(6)]), []);
  });

  it("names the restored photos Save Changes puts back into the report, but not one left out before it was removed", () => {
    assert.deepEqual(R.restoredNow({ staged: answers(), removed: [entry] }), [p(6)]);
    assert.deepEqual(R.restoredNow({ staged: saved, removed: [entry], restore: [p(6)] }), [p(6)]);
    assert.deepEqual(R.restoredNow({ staged: saved, removed: [entry] }), []);
    assert.deepEqual(R.restoredNow({ staged: answers(), removed: [{ ...entry, leftOut: true }] }), []);
  });
});

describe("the backup's saved form", () => {
  it("reads only well-formed entries, each photo once", () => {
    const list = R.removedPhotosOf({
      fields: {
        removedPhotos: [
          { url: p(1), from: ["areas", "right", "photos"], index: 2, where: "Right › Pics", at: AT },
          { url: p(1, "?again"), from: [], index: 0, where: "", at: "" },
          { from: ["x"] },
          "junk",
          { url: p(2), from: "not a path", index: -3, where: 7, detail: "", at: 5, leftOut: "yes" },
        ],
      },
    });
    assert.deepEqual(list, [
      { url: p(1), from: ["areas", "right", "photos"], index: 2, where: "Right › Pics", at: AT },
      { url: p(2), from: null, index: 0, where: "", at: "" },
    ]);
    assert.deepEqual(R.removedPhotosOf({ fields: {} }), []);
    assert.deepEqual(R.removedPhotosOf(null), []);
  });
});

describe("the report", () => {
  const removedEntry = { url: p(6), from: DEFECT, index: 1, where: "Right › Defect 1 › Photographs", at: AT };
  const section = (over = {}) => ({
    id: "s1", key: "paving_paths", name: "Paving & Paths", photos: sectionPhotos, excludedPhotoUrls: [],
    fields: { removedPhotos: [removedEntry] }, answers: withoutPhoto(answers(), DEFECT, p(6)),
    // The Field Data save merges a defect's photos on the server, so the defect may still list a photo taken out of its answer.
    damages: [{ id: "d1", type: "Cracking", location: "near the downpipe", photos: [p(5), p(6, "?sig=x"), p(7), p(8)], excludedPhotoUrls: [] }],
    ...over,
  });

  it("leaves a removed photo out of the section's photos and its defect's", () => {
    const s = withExcludedPhotosRemoved(section());
    assert.equal(s.photos.some((u) => u.startsWith(p(6))), false);
    assert.deepEqual(s.damages[0].photos, [p(5), p(7), p(8)]);
  });

  it("prints it again once it is back in the answers", () => {
    const s = withExcludedPhotosRemoved(section({ answers: answers() }));
    assert.equal(s.photos.includes(p(6)), true);
    assert.equal(s.damages[0].photos.length, 4);
  });
});

describe("the review page", () => {
  const view = source("src/web/pages/reviewer/ReviewerFormView.tsx");
  const panel = source("src/web/components/ReviewerPhotoPanel.tsx");

  it("hides removed photos from both report photo panels, and shows a restored one as in the report before it is saved", () => {
    assert.equal(view.match(/removed=\{removedPhotosNow\(selectedSection\)\.map\(\(p\) => p\.url\)\}/g)?.length, 2);
    assert.equal(view.match(/restoring=\{restoredPhotosNow\(selectedSection\)\}/g)?.length, 2);
    assert.match(panel, /section\.photos\.filter\(\(u\) => !out\.has\(photoKey\(u\)\)\)/);
    assert.match(panel, /const isOut = \(url: string\) => excluded\.some\(\(u\) => photoKey\(u\) === photoKey\(url\)\) && !\(restoring \?\? \[\]\)/);
  });

  it("does not list a removed photo under Additional Photos either", () => {
    // ... nor a deleted one (field-data-deleted-photos.test.mjs).
    assert.match(view, /const additional = shownPhotoList\(selectedSection\.photos\.filter\(\(u\) => !removedKeys\.has\(photoKey\(u\)\)\), inspection\?\.deletedPhotoIds\);/);
    assert.match(view, /<PhotosGrid photos=\{additional\} excluded=\{leftOut\}/);
  });

  it("shows the Removed photos box in Field Data, and keeps the backup out of the plain field list", () => {
    assert.match(view, /<RemovedPhotosBox photos=\{removedHere\}/);
    // (other stored keys may be hidden too, e.g. the Description's starred front photos)
    assert.match(view, /filter\(\(\[key\]\) => key !== REMOVED_PHOTOS_KEY(?: && key !== \w+)*\)/);
  });

  it("lets Save Changes keep a restore into the section's own photos", () => {
    assert.match(view, /const dirty = selectedSection\.id in answerEdits \|\| \(restoreEdits\[selectedSection\.id\]\?\.length \?\? 0\) > 0;/);
  });
});
