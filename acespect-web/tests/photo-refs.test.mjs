// The reviewer's own wording of a photo reference ("Please refer to Photographs 9 to 12:"): kept without numbers, printed with the
// group's numbers put back, left out when emptied, and the standard line when there is no wording of the reviewer's (photoRefs.ts).
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const R = await server.ssrLoadModule("/src/web/photoRefs.ts");
const { createElement: h } = await import(pathToFileURL(resolve(webRoot, "node_modules/react/index.js")).href);
const { renderToStaticMarkup } = await import(pathToFileURL(resolve(webRoot, "node_modules/react-dom/server.node.js")).href);
const { ReportSection } = await server.ssrLoadModule("/src/web/components/ReportSection.tsx");
const { PhotoNumberProvider, ReportWordingStyleContext } = await server.ssrLoadModule("/src/web/components/reportKit.tsx");
const { ReportEditContext } = await server.ssrLoadModule("/src/web/components/EditableText.tsx");

describe("photo numbers put back into the reviewer's words", () => {
  it("after the last Photograph(s), singular or plural as the count needs", () => {
    assert.equal(R.photoRefText("Please refer to Photographs:", 9, 4), "Please refer to Photographs 9 to 12:");
    assert.equal(R.photoRefText("Please refer to Photographs:", 9, 1), "Please refer to Photograph 9:");
    assert.equal(R.photoRefText("See the photograph below.", 3, 1), "See the photograph 3 below.");
    assert.equal(R.photoRefText("General photographs — refer to Photographs.", 10, 9), "General photographs — refer to Photographs 10 to 18.");
    assert.equal(R.photoRefText("**Refer to Photographs** showing the crack:", 5, 2), "**Refer to Photographs 5 to 6** showing the crack:");
  });
  it("left as written without numbers, without a Photograph word, or when numbers are already there", () => {
    assert.equal(R.photoRefText("Please refer to Photographs:", undefined, 4), "Please refer to Photographs:");
    assert.equal(R.photoRefText("See below:", 9, 4), "See below:");
    assert.equal(R.photoRefText("See Photographs 3 and 4:", 9, 2), "See Photographs 3 and 4:");
    assert.equal(R.photoRefText("", 9, 2), "");
  });
  it("the group's own numbers are taken out again before the words are kept", () => {
    assert.equal(R.photoRefWords("Please refer to Photographs 9 to 12:", 9, 4), "Please refer to Photographs:");
    assert.equal(R.photoRefWords("Please refer to Photograph 9:", 9, 1), "Please refer to Photographs:");
    assert.equal(R.photoRefWords("Refer to Photographs 3 and 4:", 9, 2), "Refer to Photographs 3 and 4:");
    assert.equal(R.photoRefWords("Please refer to Photographs:", undefined, 4), "Please refer to Photographs:");
  });
  it("keys: one per group, short enough for the server (40 characters), the same for the same photos", () => {
    const a = R.photoRefOfItem(["/api/v1/media/aaaaaaaa-1111-2222-3333-444444444444?t=1", "/api/v1/media/bbbbbbbb-1111-2222-3333-444444444444"]);
    const b = R.photoRefOfItem(["/api/v1/media/aaaaaaaa-1111-2222-3333-444444444444?t=2", "/api/v1/media/bbbbbbbb-1111-2222-3333-444444444444"]);
    const c = R.photoRefOfItem(["/api/v1/media/bbbbbbbb-1111-2222-3333-444444444444"]);
    assert.equal(a, b, "a re-signed link is the same photo");
    assert.notEqual(a, c);
    for (const k of [a, R.photoRefOfDefect(123), R.PHOTO_REF_GENERAL]) {
      assert.ok(k.length <= 40, k);
      assert.ok(R.isPhotoRefKey(k), k);
    }
  });
});

const P = (n) => `/api/v1/media/0000000${n}-1111-2222-3333-444444444444`;
const section = (blocks) => ({
  id: "s1", key: "driveway", name: "Driveway", status: "complete", reviewStatus: "pending", reviewComment: "",
  reportText: ["The driveway is concrete.", `PHOTOS::${P(1)},${P(2)}`, "DEFECT::0::There is a crack.", "No other defects."].join("\n\n"),
  photos: [P(1), P(2), P(3), P(4), P(5)],
  damages: [{ id: "d1", type: "Crack", location: "Front", direction: "", widthMm: 0, lengthMm: 0, notes: "", photos: [P(3), P(4)] }],
  fields: {}, answers: {}, ...(blocks ? { textEdits: { blocks } } : {}),
});
const print = (s) => renderToStaticMarkup(h(PhotoNumberProvider, null, h(ReportSection, { section: s, compact: false })));
const text = (html) => html.replace(/<[^>]+>/g, "\n").split("\n").map((t) => t.trim()).filter(Boolean);

describe("the printed report", () => {
  it("prints the standard references when the reviewer wrote none", () => {
    const t = text(print(section()));
    assert.ok(t.includes("Please refer to Photographs 1 to 2:"), t.join(" | "));
    assert.ok(t.includes("Please refer to Photographs 3 to 4:"), t.join(" | "));
    assert.ok(t.includes("General photographs — please refer to Photograph 5:"), t.join(" | "));
  });
  it("prints the reviewer's words, with the numbers put back", () => {
    const blocks = {
      [R.photoRefOfItem([P(1), P(2)])]: "Driveway photographs, see Photographs:",
      [R.photoRefOfDefect(0)]: "The crack is shown in Photographs:",
      [R.PHOTO_REF_GENERAL]: "Other photographs of the driveway, see Photographs.",
    };
    const t = text(print(section(blocks)));
    assert.ok(t.includes("Driveway photographs, see Photographs 1 to 2:"), t.join(" | "));
    assert.ok(t.includes("The crack is shown in Photographs 3 to 4:"), t.join(" | "));
    assert.ok(t.includes("Other photographs of the driveway, see Photograph 5."), t.join(" | "));
    assert.ok(!t.some((l) => l.startsWith("Please refer to")), t.join(" | "));
  });
  it("leaves a reference out when the reviewer emptied it, and keeps the photos", () => {
    const html = print(section({ [R.photoRefOfDefect(0)]: "" }));
    const t = text(html);
    assert.ok(!t.includes("Please refer to Photographs 3 to 4:"), t.join(" | "));
    assert.ok(t.includes("Please refer to Photographs 1 to 2:"), t.join(" | "));
    assert.ok(html.includes(P(3)) && html.includes(P(4)), "the defect's photos still print");
  });
  it("has no click-to-edit outside the reviewer's preview", () => {
    const html = print(section());
    assert.ok(!html.includes("data-editable-text"), "no click-to-edit outside the reviewer's preview");
  });
});

describe("the reviewer's preview", () => {
  const preview = (s, api) => renderToStaticMarkup(h(ReportEditContext.Provider, { value: api }, h(ReportSection, { section: s, compact: true })));
  const api = { editable: true, saveLine: async () => {}, saveBlock: async () => {} };
  it("every photo reference can be clicked to edit (with the sentences)", () => {
    const html = preview(section(), api);
    const editable = (html.match(/data-editable-text=""/g) ?? []).length;
    // 3 sentences + 3 photo references
    assert.equal(editable, 6, html);
  });
  it("an emptied reference stays clickable in the preview, so it can be written again", () => {
    const html = preview(section({ [R.photoRefOfDefect(0)]: "" }), api);
    assert.ok(html.includes("No photo reference (click to write one)"), html);
  });
  it("locked once the final report is uploaded, saying why", () => {
    const reason = "A final report has been uploaded for this inspection, so its report text can no longer be edited.";
    const html = preview(section(), { ...api, editable: false, lockedReason: reason });
    assert.ok(!html.includes('data-editable-text=""'), html);
    assert.ok(html.includes(`title="${reason}"`), html);
  });

  // The preview reads the references as the report prints them (the review page passes the report's own style).
  const styled = (style, s) => renderToStaticMarkup(h(ReportWordingStyleContext.Provider, { value: style }, h(ReportEditContext.Provider, { value: api }, h(ReportSection, { section: s, compact: true }))));
  const deepestParagraph = (html) => {
    let depth = 0, most = 0;
    for (const m of html.matchAll(/<(\/?)p[\s>]/g)) {
      depth += m[1] ? -1 : 1;
      most = Math.max(most, depth);
    }
    return most;
  };
  it("the Nov 2026 reports' style: the reference ends with a full stop, as printed", () => {
    const t = text(styled({ nov2026: true }, section()));
    assert.ok(t.includes("Please refer to Photographs."), t.join(" | "));
    assert.ok(!t.includes("Please refer to Photographs:"), t.join(" | "));
  });
  it("references inside the sentence (Dilapidation Commercial): the sentence and its reference can each be edited, in one paragraph", () => {
    const html = styled({ nov2026: true, inlineRefs: true }, section());
    assert.equal((html.match(/data-editable-text=""/g) ?? []).length, 6, html);
    assert.equal(deepestParagraph(html), 1, "no paragraph inside another");
    const lead = /<p[^>]*>(?:(?!<\/p>).)*The driveway is concrete\.(?:(?!<\/p>).)*<\/p>/s.exec(html)?.[0] ?? "";
    assert.ok(lead.includes("Please refer to Photographs."), lead || html);
    assert.equal((lead.match(/data-editable-text=""/g) ?? []).length, 2, lead);
  });
});
