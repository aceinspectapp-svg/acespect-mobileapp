// "Photos from this inspection" on the review page: every photo already taken, by section, and how the section's photo list follows the
// Field Data card's answers so a photo put into an answer prints (photoGallery.ts).
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const G = await server.ssrLoadModule("/src/web/photoGallery.ts");
const { markedPhotos } = await server.ssrLoadModule("/src/web/reportParts.ts");

const P = (n, q = "") => `/api/v1/media/0000000${n}-1111-2222-3333-444444444444${q}`;
const sec = (id, name, { photos = [], damages = [], answers = {} } = {}) => ({ id, name, key: id, photos, damages, answers, reportText: "", fields: {} });

describe("every photo of the inspection, by section", () => {
  const sections = [
    sec("job", "Job Information"),
    sec("drive", "Driveway", { photos: [P(1), P(2)], answers: { driveway_photos: [P(1, "?t=9")] }, damages: [{ id: "d", photos: [P(3)] }] }),
    sec("kitchen", "Kitchen", { answers: { rooms: [{ photos: [P(4)] }, { photos: [P(5), P(4)] }] } }),
  ];
  it("a section's own list, its defects' and its answers' photos, each once; sections without photos left out", () => {
    const g = G.inspectionPhotoSources(sections);
    assert.deepEqual(g.map((x) => x.name), ["Driveway", "Kitchen"]);
    assert.deepEqual(g[0].photos, [P(1), P(2), P(3)]);
    assert.deepEqual(g[1].photos, [P(4), P(5)]);
  });
  it("the section being reviewed comes first", () => {
    assert.deepEqual(G.inspectionPhotoSources(sections, "kitchen").map((x) => x.name), ["Kitchen", "Driveway"]);
  });
});

describe("the section's photo list after a Field Data save", () => {
  const other = sec("kitchen", "Kitchen", { photos: [P(7)] });
  const drive = sec("drive", "Driveway", { photos: [P(1), P(2)], answers: { driveway_photos: [P(1)] } });
  it("unchanged when no answer photo changed", () => {
    assert.equal(G.photosAfterAnswers(drive, { driveway_photos: [P(1)], note: "x" }, [drive, other]), undefined);
  });
  it("a photo picked from another section joins the list, so its item prints it", () => {
    const next = { driveway_photos: [P(1), P(7)] };
    const listed = G.photosAfterAnswers(drive, next, [drive, other]);
    assert.deepEqual(listed, [P(1), P(2), P(7)]);
    assert.deepEqual(markedPhotos({ ...drive, answers: next, photos: listed }, ["driveway_photos"]), [P(1), P(7)]);
    // without it the report would not print the photo
    assert.deepEqual(markedPhotos({ ...drive, answers: next }, ["driveway_photos"]), [P(1)]);
  });
  it("an uploaded photo (in no section's list yet) joins the list too", () => {
    assert.deepEqual(G.photosAfterAnswers(drive, { driveway_photos: [P(1), P(8)] }, [drive, other]), [P(1), P(2), P(8)]);
  });
  it("a picked photo taken out again leaves the list; the section's own photos stay listed", () => {
    const withPick = { ...drive, photos: [P(1), P(2), P(7)], answers: { driveway_photos: [P(1), P(7)] } };
    assert.deepEqual(G.photosAfterAnswers(withPick, { driveway_photos: [P(1)] }, [withPick, other]), [P(1), P(2)]);
    assert.equal(G.photosAfterAnswers(withPick, { driveway_photos: [P(7)] }, [withPick, other]), undefined, "P(1) is the section's own photo");
  });
  it("a re-signed link is the same photo", () => {
    assert.equal(G.photosAfterAnswers(drive, { driveway_photos: [P(1, "?t=2")] }, [drive, other]), undefined);
  });
});
