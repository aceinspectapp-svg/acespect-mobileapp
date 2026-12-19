// The reviewer choosing which of several photos print (src/web/photoChoices.ts): the stars on the Description's front photo question
// (the photos that print as the front-of-property photo, up to four, side by side) and "Keep only selected" for every other section.
//
// Run with: npm test
import { after, describe, it } from "node:test";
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
const C = await server.ssrLoadModule("/src/web/photoChoices.ts");
const { ReportDescription } = await server.ssrLoadModule("/src/web/components/ReportDescription.tsx");
const source = (path) => readFileSync(resolve(webRoot, path), "utf8");

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const p = (n, q = "") => `/api/v1/media/${id(n)}${q}`;
const SIGNED = "?e=1797619500&s=abcdefghijklmnop";

/** A Residential House Description: six "Front of property" photos and one street view. */
const description = (over = {}) => ({
  id: "d1",
  key: "description",
  name: "Description & Overview",
  answers: { front_elevation: [p(1), p(2), p(3), p(4), p(5), p(6)], street_view_context: [p(7)] },
  fields: {},
  excludedPhotoUrls: [],
  photos: [p(1), p(2), p(3), p(4), p(5), p(6), p(7)],
  photoMeta: {},
  damages: [],
  reportText: "",
  ...over,
});
const starred = (...urls) => ({ fields: { [C.FRONT_PHOTOS_KEY]: urls } });

describe("the front photo question", () => {
  it("is the first of the Description's front photo questions that holds a photo, for every report type", () => {
    assert.equal(C.frontPhotoField({ front_elevation: [p(1)], street_view_context: [p(2)] }), "front_elevation"); // Residential House
    assert.equal(C.frontPhotoField({ overviewPhotos: [p(1)] }), "overviewPhotos"); // Apartment
    assert.equal(C.frontPhotoField({ siteAssetsOverview: [p(1)], siteSketch: [p(2)] }), "siteAssetsOverview"); // Public Assets
    assert.equal(C.frontPhotoField({ businessSignagePhotos: [p(1)], streetViews: [p(2)] }), "streetViews"); // Commercial, Pre-Purchase House
    assert.equal(C.frontPhotoField({ front_elevation: [], overviewPhotos: [p(3)] }), "overviewPhotos", "an empty question is passed over");
    assert.equal(C.frontPhotoField({ street_view_context: [p(1)] }), null);
    assert.equal(C.frontPhotoField(null), null);
  });

  it("only the Description section has one", () => {
    assert.equal(C.isDescriptionSection({ key: "description" }), true);
    assert.equal(C.isDescriptionSection({ key: "description_2" }), true);
    assert.equal(C.isDescriptionSection({ key: "paving_paths" }), false);
    assert.equal(C.isDescriptionSection(undefined), false);
  });

  it("prints on the General Description page of a Pre-Purchase Apartment or Commercial report, else on the Description page", () => {
    assert.equal(C.frontPhotoPage({ type: "Pre-Purchase", propertyType: "Apartment" }), "General Description");
    assert.equal(C.frontPhotoPage({ type: "pre_purchase", propertyType: "commercial_properties" }), "General Description");
    assert.equal(C.frontPhotoPage({ type: "Pre-Purchase", propertyType: "Residential House" }), "Description");
    assert.equal(C.frontPhotoPage({ type: "Dilapidation", propertyType: "Apartment" }), "Description");
  });
});

describe("what prints as the front photo", () => {
  it("with nothing starred: the question's first photo, as before", () => {
    assert.deepEqual(C.frontPhotosToPrint(description()), [p(1)]);
  });

  it("a left-out photo never prints there: the next one does, and none when every one is left out", () => {
    assert.deepEqual(C.frontPhotosToPrint(description({ excludedPhotoUrls: [p(1, SIGNED)] })), [p(2)]);
    const all = [1, 2, 3, 4, 5, 6].map((n) => p(n));
    assert.deepEqual(C.frontPhotosToPrint(description({ excludedPhotoUrls: all })), []);
  });

  it("the starred photos print instead, in the question's order (not the order they were starred)", () => {
    assert.deepEqual(C.frontPhotosToPrint(description(starred(p(4), p(2)))), [p(2), p(4)]);
  });

  it("a star matches the photo however its link is signed", () => {
    const answers = { front_elevation: [p(1, SIGNED), p(2, SIGNED), p(3, SIGNED)] };
    assert.deepEqual(C.frontPhotosToPrint(description({ answers, ...starred(p(3)) })), [p(3, SIGNED)]);
  });

  it("at most four print; a fifth star is passed over", () => {
    assert.deepEqual(C.frontPhotosToPrint(description(starred(p(6), p(5), p(4), p(3), p(2)))), [p(2), p(3), p(4), p(5)]);
  });

  it("a starred photo that is left out drops out; the other starred ones still print", () => {
    assert.deepEqual(C.frontPhotosToPrint(description({ ...starred(p(2), p(4)), excludedPhotoUrls: [p(4)] })), [p(2)]);
  });

  it("with every starred photo gone (left out, or moved to another question), the first photo prints again", () => {
    assert.deepEqual(C.frontPhotosToPrint(description({ ...starred(p(2)), excludedPhotoUrls: [p(2)] })), [p(1)]);
    assert.deepEqual(C.frontPhotosToPrint(description(starred(p(7)))), [p(1)], "a street view is not the front photo question");
  });

  it("a photo removed in Field Data never prints there, even from a report's own pick that lists it (Pre-Purchase: the section's photos)", () => {
    const removed = { removedPhotos: [{ url: p(1), from: ["front_elevation"], index: 0, where: "Front of property", at: "2026-12-19T01:00:00.000Z" }] };
    const section = description({ answers: { street_view_context: [p(7)] }, fields: removed });
    assert.deepEqual(C.frontPhotosToPrint(section, section.photos), [p(2)]);
  });

  it("a report's own pick is used when nothing is starred; the starred photos still come from the front photo question", () => {
    const section = description();
    assert.deepEqual(C.frontPhotosToPrint(section, [p(7), p(1)]), [p(7)]);
    assert.deepEqual(C.frontPhotosToPrint({ ...section, ...starred(p(3)) }, [p(7), p(1)]), [p(3)]);
  });

  it("nothing for no section, or a section with no photo", () => {
    assert.deepEqual(C.frontPhotosToPrint(undefined), []);
    assert.deepEqual(C.frontPhotosToPrint(description({ answers: {}, photos: [] })), []);
  });
});

describe("starring a photo", () => {
  const section = description();

  it("adds it, and unstarring takes it away", () => {
    assert.deepEqual(C.withFrontPick(section, section.answers, p(3), true), { picks: [p(3)] });
    const one = description(starred(p(3)));
    assert.deepEqual(C.withFrontPick(one, one.answers, p(3), false), { picks: [] });
    assert.deepEqual(C.withFrontPick(one, one.answers, p(3, SIGNED), true), { picks: [p(3)] }, "already starred: not twice");
  });

  it("refuses a fifth printing photo, naming the page", () => {
    const four = description(starred(p(1), p(2), p(3), p(4)));
    const got = C.withFrontPick(four, four.answers, p(5), true, "General Description");
    assert.ok("error" in got);
    assert.match(got.error, /Up to 4 photos print on the General Description page/);
  });

  it("a starred photo that no longer prints (left out, or moved away) does not count towards the four", () => {
    const leftOut = description({ ...starred(p(1), p(2), p(3), p(4)), excludedPhotoUrls: [p(4)] });
    assert.deepEqual(C.withFrontPick(leftOut, leftOut.answers, p(5), true), { picks: [p(1), p(2), p(3), p(4), p(5)] });
    const moved = description(starred(p(1), p(2), p(3), p(7)));
    assert.deepEqual(C.withFrontPick(moved, moved.answers, p(5), true), { picks: [p(1), p(2), p(3), p(7), p(5)] });
  });
});

describe("keep only selected", () => {
  const groups = [
    { id: "areas.right.photos", photos: [p(1), p(2), p(3), p(4), p(5)] },
    { id: "areas.right.damages.0.photos", photos: [p(6), p(7), p(8)] },
  ];

  it("leaves out the other photos of the group the selected ones are in; other groups are not touched", () => {
    const got = C.keptOnly(groups, [{ url: p(2), groupId: groups[0].id }, { url: p(4), groupId: groups[0].id }], []);
    assert.deepEqual(got.leftOut, [p(1), p(3), p(5)]);
    assert.deepEqual(got.putBack, []);
    assert.deepEqual(got.excluded, [p(1), p(3), p(5)]);
  });

  it("puts a selected photo back when it was left out, and does not list an already left-out photo twice", () => {
    const got = C.keptOnly(groups, [{ url: p(2, SIGNED), groupId: groups[0].id }], [p(2), p(3), p(8)]);
    assert.deepEqual(got.putBack, [p(2)]);
    assert.deepEqual(got.leftOut, [p(1), p(4), p(5)]);
    assert.deepEqual(got.excluded, [p(3), p(8), p(1), p(4), p(5)]);
  });

  it("works across several groups at once", () => {
    const got = C.keptOnly(groups, [{ url: p(1), groupId: groups[0].id }, { url: p(8), groupId: groups[1].id }], []);
    assert.deepEqual(got.leftOut, [p(2), p(3), p(4), p(5), p(6), p(7)]);
  });

  it("never leaves out a photo that is selected in another group (a photo is left out of the whole section)", () => {
    const shared = [{ id: "a", photos: [p(1), p(2)] }, { id: "b", photos: [p(2), p(3)] }];
    const got = C.keptOnly(shared, [{ url: p(2), groupId: "a" }, { url: p(3), groupId: "b" }], []);
    assert.deepEqual(got.leftOut, [p(1)]);
  });

  it("changes nothing when the others are already left out", () => {
    const got = C.keptOnly(groups, [{ url: p(6), groupId: groups[1].id }], [p(7), p(8)]);
    assert.deepEqual(got.leftOut, []);
    assert.deepEqual(got.putBack, []);
    assert.deepEqual(got.excluded, [p(7), p(8)]);
  });
});

describe("the Description page", () => {
  const inspection = (section) => ({ id: "i1", type: "Dilapidation", propertyType: "Residential House", address: "1 Test Street", suburb: "Galle", sections: [section] });
  const printed = (section) => {
    const html = renderToStaticMarkup(createElement(ReportDescription, { inspection: inspection(section), reportText: "A single storey house." }));
    return [...html.matchAll(/<img[^>]*src="([^"]*)"/g)].map((m) => m[1]);
  };
  const shows = (srcs, ...ns) => assert.deepEqual(srcs.map((s) => ns.find((n) => s.includes(id(n)))), ns);

  it("prints the first front photo when nothing is starred", () => {
    shows(printed(description()), 1);
  });

  it("prints every starred photo, in the question's order", () => {
    shows(printed(description(starred(p(5), p(2), p(3)))), 2, 3, 5);
  });

  it("prints the placeholder when every front photo is left out", () => {
    const srcs = printed(description({ excludedPhotoUrls: [1, 2, 3, 4, 5, 6].map((n) => p(n)) }));
    assert.deepEqual(srcs, []);
  });
});

describe("where the reviewer chooses", () => {
  it("the Description page and the Pre-Purchase General Description page print what photoChoices.ts picks", () => {
    const desc = source("src/web/components/ReportDescription.tsx");
    assert.match(desc, /const frontPhotos = frontPhotosToPrint\(description\);/);
    assert.match(desc, /<PhotoGrid photos=\{frontPhotos\}/);
    const ppi = source("src/web/prepurchase/PrePurchaseReport.tsx");
    assert.match(ppi, /frontPhotosToPrint\(description, front \?\? description\?\.photos \?\? \[\]\)/);
    assert.equal((ppi.match(/<PhotoGrid photos=\{front\} compact=\{false\} maxHeight=\{7\.5\} \/>/g) ?? []).length, 2, "House-style and Commercial both");
    assert.doesNotMatch(ppi, /photos=\{\[front\]\}/);
  });

  it("the photo panel stars the front photo question's photos, notes how they print, and has both selection buttons", () => {
    const panel = source("src/web/components/ReviewerPhotoPanel.tsx");
    assert.match(panel, /data-action="toggle-front-photo"/);
    assert.match(panel, /star=\{isFrontGroup\(g\) \?/);
    assert.match(panel, /data-front-photo-note=""/);
    assert.match(panel, /data-front-photo-prints=""/);
    assert.match(panel, /data-action="bulk-print-front"/);
    assert.match(panel, /data-action="bulk-keep-only"/);
    assert.match(panel, /onToggleStar=\{frontField \? \(url\) => toggleStar\(url\) : undefined\}/);
    // starring a left-out photo puts it back in the report in the same save
    assert.match(panel, /fields: \{ \[FRONT_PHOTOS_KEY\]: next \}, \.\.\.\(wasOut \? \{ excludedPhotoUrls:/);
  });

  it("the large viewer has the star, on the S key", () => {
    const box = source("src/web/components/PhotoLightbox.tsx");
    assert.match(box, /data-action="lightbox-front-photo"/);
    assert.match(box, /k === "s" && canStar/);
  });

  it("the stars are not listed as a recorded answer in Field Data", () => {
    assert.match(source("src/web/pages/reviewer/ReviewerFormView.tsx"), /key !== REMOVED_PHOTOS_KEY && key !== FRONT_PHOTOS_KEY/);
  });
});
