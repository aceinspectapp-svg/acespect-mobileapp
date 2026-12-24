// Deleting an inspection's photos from the review page: what is asked first, the "Photos" window with its "Deleted photos", and the Field
// Data edits that are not saved yet (deletedPhotos.ts, InspectionPhotosWindow.tsx, ReviewerPhotoPanel.tsx). The deleting itself is the
// server's, tested there (acespect-backend, modules/web/deletedPhotos*.test.ts).
//
// Run with: npm test
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const { deleteQuestion, mediaId, sectionsWith, withoutPhotos, withPhotosBack } = await server.ssrLoadModule("/src/web/deletedPhotos.ts");
const { deletedGroups, InspectionPhotosWindow, photoGroups } = await server.ssrLoadModule("/src/web/components/InspectionPhotosWindow.tsx");
const { api, resolveMediaUrl } = await server.ssrLoadModule("/src/web/api.ts");
const { labelOf } = await server.ssrLoadModule("/src/web/auditApi.ts");
const source = (path) => readFileSync(resolve(webRoot, path), "utf8").replace(/\r\n/g, "\n");

const ID = (n) => `0000000${n}-1111-4222-8333-444444444444`;
const P = (n, signed = "") => `/api/v1/media/${ID(n)}${signed}`;
const field = (key, over) => ({ key, label: key, type: "short-text", order: 0, required: false, ...over });
const FORM = [
  field("photos", { label: "Wide photos", type: "photos", order: 1 }),
  field("defects", { label: "Defects", type: "damage-list", order: 2, repeat: { mode: "list", itemNoun: "defect" }, itemFields: [field("location", { label: "Location" }), field("photos", { label: "Photographs", type: "photos", order: 1 })] }),
];

describe("the question asked first", () => {
  it("names the sections the photos leave, where they are kept and who can restore them", () => {
    assert.equal(
      deleteQuestion(1, ["Internal Areas"]),
      "Delete this photo? It leaves Internal Areas, the report, the photo downloads and the job's photo folder. It is kept under “Deleted photos” (the Photos button at the top of the page), where you or an admin can restore it. Reports already downloaded still have it.",
    );
    assert.match(deleteQuestion(3, ["Kitchen", "Roof", "Description"]), /^Delete these 3 photos\? They leave Kitchen, Roof and Description, the report, .* They are kept .* restore them\. Reports already downloaded still have them\.$/);
  });
  it("a photo used in two sections leaves both", () => {
    const sources = [{ sectionId: "a", name: "Kitchen", photos: [P(1), P(2)] }, { sectionId: "b", name: "Description", photos: [P(2, "?e=1&s=x")] }, { sectionId: "c", name: "Roof", photos: [P(3)] }];
    assert.deepEqual(sectionsWith(sources, [P(2)]), ["Kitchen", "Description"]);
  });
});

describe("Field Data edits that are not saved yet", () => {
  const edits = () => ({ condition: "good", photos: [P(1), P(2)], defects: [{ location: "Kitchen", photos: [P(3), P(4)] }, { location: "Bath", photos: [P(5)] }] });

  it("lose a deleted photo wherever they have it, and nothing else", () => {
    assert.deepEqual(withoutPhotos(edits(), new Set([ID(2), ID(3)])), { condition: "good", photos: [P(1)], defects: [{ location: "Kitchen", photos: [P(4)] }, { location: "Bath", photos: [P(5)] }] });
    const same = edits();
    assert.equal(withoutPhotos(same, new Set([ID(9)])), same, "untouched edits stay the same object, so the section is not marked as changed");
  });

  it("get a restored photo back where the saved answers have it", () => {
    const saved = { answers: edits(), photos: [1, 2, 3, 4, 5].map((n) => P(n)) };
    const staged = { ...withoutPhotos(edits(), new Set([ID(1), ID(3)])), condition: "poor" };
    assert.deepEqual(withPhotosBack(FORM, staged, saved, new Set([ID(1), ID(3)])), { ...edits(), condition: "poor" });
    assert.deepEqual(withPhotosBack(FORM, edits(), saved, new Set([ID(1)])), edits(), "not twice");
  });

  it("do not get it back under another defect when its own was removed meanwhile", () => {
    const saved = { answers: edits(), photos: [1, 2, 3, 4, 5].map((n) => P(n)) };
    const staged = { ...edits(), defects: [{ location: "Bath", photos: [P(5)] }] };
    assert.deepEqual(withPhotosBack(FORM, staged, saved, new Set([ID(3)])), staged);
  });
});

describe("the Photos window", () => {
  before(() => { globalThis.window = { localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } }; });
  after(() => { delete globalThis.window; });
  const section = (id, name, photos, over = {}) => ({ id, key: id, name, photos, damages: [], answers: {}, reviewStatus: "pending", ...over });
  const SECTIONS = [
    section("desc", "Description", [P(1), P(2)], { reviewStatus: "approved" }),
    section("kitchen", "Kitchen", [P(2, "?e=1&s=x"), P(3)], { damages: [{ photos: [P(4)] }] }),
    section("frame", "Frame", [], { answers: { columns: [{ photos: [P(5)] }] } }),
    section("roof", "Roof", []),
  ];
  const html = (over = {}) => renderToStaticMarkup(createElement(InspectionPhotosWindow, { inspectionId: "i", sections: SECTIONS, firstId: "kitchen", canEdit: true, onDelete: async () => ({}), onRestore: async () => ({}), onClose: () => undefined, ...over }));

  it("has every photo by section, the one being reviewed first, with the photos kept only in the answers or a defect", () => {
    assert.deepEqual(photoGroups(SECTIONS, "kitchen").map((g) => [g.name, g.photos.map((p) => mediaId(p.url))]), [["Kitchen", [ID(2), ID(3), ID(4)]], ["Description", [ID(1), ID(2)]], ["Frame", [ID(5)]]]);
    assert.match(html(), /Photos \(5\)/, "a photo in two sections counts once");
  });
  it("a photo an approved section uses cannot be ticked, in any section, and says why", () => {
    const locked = photoGroups(SECTIONS, "kitchen").flatMap((g) => g.photos.filter((p) => p.locked).map((p) => [g.name, mediaId(p.url), p.locked]));
    assert.deepEqual(locked, [["Kitchen", ID(2), "Description is approved. Reopen it to delete this photo."], ["Description", ID(1), "Description is approved. Reopen it to delete this photo."], ["Description", ID(2), "Description is approved. Reopen it to delete this photo."]]);
    assert.equal(html().match(/data-locked=""/g).length, 3);
    assert.equal(html().match(/aria-pressed="false"/g).length, 3);
    assert.match(html(), /Approved\. Reopen it to delete its photos\./);
  });
  it("only shows the photos to someone who may not edit the inspection", () => {
    const page = html({ canEdit: false });
    assert.equal(page.match(/data-picker-photo=""/g).length, 6);
    assert.doesNotMatch(page, /photos-delete|Deleted photos|aria-pressed/);
    assert.match(page, /Click a photo to see it large\./);
  });
  it("Deleted photos: a group for each time, the latest first, with the sections they came from", () => {
    const photo = (n, at, sections, by = "Rita Reviewer") => ({ id: ID(n), url: `/api/v1/media/deleted/${ID(n)}?e=1&s=x`, sections, at, by });
    const groups = deletedGroups([photo(1, "2026-12-24T04:02:00.000Z", ["Kitchen", "Roof"]), photo(2, "2026-12-24T04:02:00.000Z", ["Roof"]), photo(3, "2026-12-23T04:02:00.000Z", ["Roof"], null)]);
    assert.deepEqual(groups.map((g) => [g.name.replace(/\s/g, " "), g.photos.map((p) => p.caption)]), [["Deleted 24 Dec 2026, 3:02 pm by Rita Reviewer", ["Kitchen and Roof", "Roof"]], ["Deleted 23 Dec 2026, 3:02 pm", ["Roof"]]]);
    assert.equal(mediaId(groups[0].photos[0].url), ID(1));
    assert.match(resolveMediaUrl(groups[0].photos[0].url), /^https?:\/\/.*\/api\/v1\/media\/deleted\/.*\?e=1&s=x$/);
  });
});

describe("the review page", () => {
  const panel = source("src/web/components/ReviewerPhotoPanel.tsx");
  const view = source("src/web/pages/reviewer/ReviewerFormView.tsx");

  it("offers Delete on every photo and on every selection, not only on photos a reviewer added", () => {
    assert.match(panel, /\n\s+<ToolIcon label="🗑"[^\n]+action="delete" onClick=\{onDelete\}/);
    assert.match(panel, /\n\s+<button type="button" data-action="bulk-delete"/);
    assert.doesNotMatch(panel, /addedByReviewer &&[^\n]+(bulk-delete|action="delete")/);
  });
  it("has the Photos button outside the part that is read-only, and both photo panels delete through the page", () => {
    assert.ok(view.indexOf("data-photos-open") > 0 && view.indexOf("data-photos-open") < view.indexOf("{...(canEdit ? {} : readOnlyGuards)}"));
    assert.equal(view.match(/onDelete=\{removePhotos\}\n\s+onRestore=\{putPhotosBack\}/g).length, 3);
  });
  it("asks the server for the whole inspection, not one section", async () => {
    const calls = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => { calls.push([init?.method ?? "GET", String(url).replace(/^.*\/api\/v1/, ""), init?.body]); return new Response(JSON.stringify({ photos: [] }), { headers: { "content-type": "application/json" } }); };
    try {
      await api.deletePhotos("i1", [P(1)]);
      await api.restorePhotos("i1", [ID(1)]);
      assert.deepEqual(await api.deletedPhotos("i1"), []);
    } finally { globalThis.fetch = realFetch; }
    assert.deepEqual(calls, [
      ["POST", "/web/inspections/i1/photos/delete", JSON.stringify({ urls: [P(1)] })],
      ["POST", "/web/inspections/i1/photos/restore", JSON.stringify({ ids: [ID(1)] })],
      ["GET", "/web/inspections/i1/photos/deleted", undefined],
    ]);
  });
  it("the inspection's history names both", () => {
    assert.deepEqual(["photo.delete", "photo.restore"].map((action) => labelOf({ action })), ["Photos deleted", "Photos restored"]);
  });
});
