// Run with: npm test
// Pre-deploy check of c2cef83, finding 3 (item 11): a photo deleted on the website or the phone (the server lists it in the inspection's
// `deletedPhotoIds`) was left out of the report, the zips and the photo panel's counts, but the reviewer's Field Data card still showed
// it as an ordinary photo and counted it ("Additional Photos (4)"). It is now neither shown nor counted there either. The answer saved
// from the card keeps the deleted photo's link where it was, so an admin's Restore still puts it back in place.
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
const { shownPhotoList, withDeletedPhotosKept } = await server.ssrLoadModule("/src/web/report.ts");
const { PhotoUploadContext, SectionFieldEditor } = await server.ssrLoadModule("/src/web/components/SectionFieldEditor.tsx");

const id = (n) => `0000000${n}-0000-4000-8000-00000000000${n}`;
const url = (n) => `/api/v1/media/${id(n)}`;
const [A, B, C, D] = [1, 2, 3, 4].map(url);

describe("the lists", () => {
  it("shown and counted without the deleted photos (a signed link too); none deleted: the list as it is", () => {
    assert.deepEqual(shownPhotoList([A, `${B}?e=1&s=x`, C], [id(2)]), [A, C]);
    assert.deepEqual(shownPhotoList([A, B], [id(2).toUpperCase()]), [A], "an id in capitals");
    const list = [A, B];
    assert.equal(shownPhotoList(list, []), list);
    assert.equal(shownPhotoList(list, undefined), list);
  });

  it("a change to the shown list keeps each deleted photo where it was", () => {
    const list = [A, B, C];
    assert.deepEqual(withDeletedPhotosKept(list, [A, C, D], [id(2)]), [A, B, C, D], "a photo added: at the end, B still after A");
    assert.deepEqual(withDeletedPhotosKept(list, [C], [id(2)]), [C, B], "A taken out: B, which followed it, goes at the end");
    assert.deepEqual(withDeletedPhotosKept([B, A], [A, D], [id(2)]), [B, A, D], "deleted first: stays first");
    assert.deepEqual(withDeletedPhotosKept([A, B, C], [], [id(2)]), [B], "every shown photo taken out: the deleted one stays");
    assert.deepEqual(withDeletedPhotosKept([A, C], [A], [id(2)]), [A], "nothing deleted in this list: the change as it is");
    assert.deepEqual(withDeletedPhotosKept([A, B], [A, D], undefined), [A, D]);
  });
});

describe("the Field Data card", () => {
  const fields = [{ key: "pics", type: "photos", label: "Pics", order: 0 }];
  const render = (deletedPhotoIds, onChange = () => {}) =>
    renderToStaticMarkup(
      createElement(PhotoUploadContext.Provider, { value: { inspectionId: "i", sectionKey: "paving_paths", deletedPhotoIds } },
        createElement(SectionFieldEditor, { fields, scope: { pics: [A, B, C] }, onChange, readOnly: false })),
    );

  it("does not show a deleted photo", () => {
    const html = render([id(2)]);
    assert.ok(html.includes(id(1)) && html.includes(id(3)), "the others are shown");
    assert.ok(!html.includes(id(2)), "the deleted one is not");
    const all = render(undefined);
    assert.ok(all.includes(id(2)), "not deleted: shown as before");
  });

  it("the reviewer's form gives it the deleted photos, and the Additional Photos box leaves them out of its list and count", () => {
    const view = readFileSync(resolve(webRoot, "src/web/pages/reviewer/ReviewerFormView.tsx"), "utf8");
    assert.match(view, /deletedPhotoIds: inspection!\.deletedPhotoIds,/, "Field Data's photo questions");
    assert.match(view, /const additional = shownPhotoList\(selectedSection\.photos\.filter\(\(u\) => !removedKeys\.has\(photoKey\(u\)\)\), inspection\?\.deletedPhotoIds\);/, "Additional Photos (n)");
    assert.match(view, /Additional Photos \(\{additional\.length\}\)/);
    assert.doesNotMatch(view, /inspectionPhotoSources\(inspection!\.sections,/, "\"Photos from this inspection\" does not offer a deleted photo");
  });
});
