// The "Photos from this inspection" window: it fills most of whatever screen it is opened on, is dragged to another size by its edges and
// corners, keeps that size, and its photos have a size slider (ResizableSheet.tsx, InspectionPhotoPicker.tsx).
//
// Run with: npm test
import { after, afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { draggedShare, ResizableSheet } = await server.ssrLoadModule("/src/web/components/ResizableSheet.tsx");
const { InspectionPhotoPicker } = await server.ssrLoadModule("/src/web/components/InspectionPhotoPicker.tsx");

const SCREEN = { w: 1600, h: 1000 };
const near = (got, want) => assert.ok(Math.abs(got.w - want.w) < 1e-9 && Math.abs(got.h - want.h) < 1e-9, `${JSON.stringify(got)} is not ${JSON.stringify(want)}`);

describe("dragging", () => {
  const from = { w: 0.5, h: 0.5 };
  it("an edge moves with the pointer: the window is centred, so it grows by twice the drag", () => {
    near(draggedShare(from, "e", 80, 0, SCREEN), { w: 0.6, h: 0.5 });
    near(draggedShare(from, "w", -80, 0, SCREEN), { w: 0.6, h: 0.5 });
    near(draggedShare(from, "s", 0, 50, SCREEN), { w: 0.5, h: 0.6 });
    near(draggedShare(from, "n", 0, 50, SCREEN), { w: 0.5, h: 0.4 });
  });
  it("a corner changes both ways; an edge only its own", () => {
    near(draggedShare(from, "se", 80, 50, SCREEN), { w: 0.6, h: 0.6 });
    near(draggedShare(from, "nw", 80, 50, SCREEN), { w: 0.4, h: 0.4 });
    near(draggedShare(from, "e", 80, 500, SCREEN), { w: 0.6, h: 0.5 });
  });
  it("never past the screen, nor too small to use", () => {
    near(draggedShare(from, "se", 5000, 5000, SCREEN), { w: 1 - 32 / 1600, h: 1 - 32 / 1000 });
    near(draggedShare(from, "se", -5000, -5000, SCREEN), { w: 420 / 1600, h: 320 / 1000 });
  });
  it("starts from what is shown when the kept size is bigger than this screen allows", () => {
    near(draggedShare({ w: 1, h: 1 }, "e", -80, 0, SCREEN), { w: 1 - 32 / 1600 - 0.1, h: 1 });
  });
  it("a screen smaller than the smallest size is filled", () => {
    near(draggedShare({ w: 0.9, h: 0.9 }, "se", 0, 0, { w: 360, h: 300 }), { w: 1 - 32 / 360, h: 1 - 32 / 300 });
  });
});

describe("the window", () => {
  afterEach(() => { delete globalThis.window; });
  const keepIn = (entries) => { const map = new Map(Object.entries(entries)); globalThis.window = { localStorage: { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) } }; };
  const sheet = () => renderToStaticMarkup(createElement(ResizableSheet, { storageKey: "k", initial: { w: 0.92, h: 0.88 } }, "x"));
  const P = (n) => `/api/v1/media/0000000${n}-1111-2222-3333-444444444444`;
  const picker = (over = {}) => renderToStaticMarkup(createElement(InspectionPhotoPicker, { sources: [{ sectionId: "a", name: "Driveway", photos: [P(1), P(2)] }], onAdd: () => undefined, onClose: () => undefined, ...over }));

  it("is a share of the screen, with a handle on every edge and corner", () => {
    keepIn({});
    assert.match(sheet(), /width:92vw;height:88vh/);
    assert.deepEqual([...sheet().matchAll(/data-resize="(\w+)"/g)].map((m) => m[1]).sort(), ["e", "n", "ne", "nw", "s", "se", "sw", "w"]);
  });
  it("opens at the size it was left at; anything unusable is ignored", () => {
    keepIn({ k: JSON.stringify({ w: 0.5, h: 0.6 }) });
    assert.match(sheet(), /width:50vw;height:60vh/);
    for (const bad of ["{", "null", "7", JSON.stringify({ w: 0, h: 0.5 }), JSON.stringify({ w: 40, h: 0.5 }), JSON.stringify({ w: "0.5", h: 0.5 })]) {
      keepIn({ k: bad });
      assert.match(sheet(), /width:92vw;height:88vh/, bad);
    }
  });
  it("keeps the size of the last mouse move, also when the page has not drawn it yet as the button is let go", () => {
    keepIn({});
    Object.assign(globalThis.window, { innerWidth: SCREEN.w, innerHeight: SCREEN.h });
    let tree;
    const Seen = (props) => (tree = ResizableSheet(props)); // nothing is drawn again after this: every handler still has the first size
    renderToStaticMarkup(createElement(Seen, { storageKey: "k", initial: { w: 0.5, h: 0.5 } }));
    const corner = tree.props.children.flat().find((c) => c?.props?.["data-resize"] === "se").props;
    const at = (clientX, clientY) => ({ button: 0, pointerId: 1, clientX, clientY, preventDefault() {}, currentTarget: { setPointerCapture() {} } });
    corner.onPointerDown(at(100, 100));
    corner.onPointerMove(at(140, 125));
    corner.onPointerMove(at(180, 150));
    corner.onPointerUp(at(180, 150));
    near(JSON.parse(window.localStorage.getItem("k")), { w: 0.6, h: 0.6 });
    corner.onPointerMove(at(900, 900)); // let go: moving on changes nothing
    corner.onLostPointerCapture(at(900, 900));
    near(JSON.parse(window.localStorage.getItem("k")), { w: 0.6, h: 0.6 });
    corner.onDoubleClick();
    assert.equal(window.localStorage.getItem("k"), null);
  });
  it("the photos are sized to the screen too, or as the slider was left", () => {
    keepIn({});
    assert.match(picker(), /max\(90px, 11vw\)/);
    assert.match(picker(), /data-action="picker-photo-size"/);
    keepIn({ "acespect.photoPicker.photoSize": "24", "acespect.photoPicker.size": JSON.stringify({ w: 0.7, h: 0.7 }) });
    assert.match(picker(), /max\(90px, 24vw\)/);
    assert.match(picker(), /width:70vw;height:70vh/);
  });
  it("still offers only the photos not already there", () => {
    keepIn({});
    assert.equal(picker().match(/data-picker-photo/g).length, 2);
    assert.equal(picker({ exclude: [P(1)] }).match(/data-picker-photo/g).length, 1);
  });
});
