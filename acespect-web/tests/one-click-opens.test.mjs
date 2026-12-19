// One click (or tap) opens what was clicked.
//   - Website, inspector: opening a job shows its Job Information at once; a section's row only ever opens it; the Job Details card and the
//     note box stay on the page with a section open.
//   - Website, reviewer dashboard: the whole row opens the inspection, as on the Inspections page; its buttons do only their own job.
//   - Both apps: no scrolling list swallows the first tap to put the keyboard away. React Native does that in any list without
//     keyboardShouldPersistTaps, and a list inside another one does not take the setting from the outer one.
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// With LF line ends, as git stores the files: a Windows checkout has CRLF (core.autocrlf), and the page is split at "\n".
const src = (p) => readFileSync(resolve(webRoot, p), "utf8").replace(/\r\n/g, "\n");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const { openingSectionKey } = await server.ssrLoadModule("/src/web/pages/inspector/InspectorFormEditor.tsx");

describe("website: the inspector opens a job", () => {
  const sections = [{ id: "1", key: "description" }, { id: "2", key: "job-info" }, { id: "3", key: "driveway" }];
  it("Job Information is open straight away, wherever it is in the list", () => assert.equal(openingSectionKey(sections, null), "job-info"));
  it("an older inspection without section keys is found by id", () => assert.equal(openingSectionKey([{ id: "job-info-7" }], null), "job-info-7"));
  it("the Notes button opens on the note box", () => assert.equal(openingSectionKey(sections, "notes"), null));
  it("no Job Information: nothing is selected", () => {
    assert.equal(openingSectionKey([{ id: "3", key: "driveway" }], null), null);
    assert.equal(openingSectionKey([], null), null);
  });

  const page = src("src/web/pages/inspector/InspectorFormEditor.tsx");
  it("clicking a section opens it and never closes it", () => {
    assert.match(page, /onClick=\{\(\) => setSelectedSectionKey\(sKey\)\}/);
    assert.doesNotMatch(page, /isActive \? null : sKey/);
  });
  it("Job Details and the note box are shown with a section open too", () => {
    const afterPanel = page.slice(page.indexOf("/* Default right panel */")).split("</>\n            )}\n")[1];
    assert.match(afterPanel, /\{selectedSection && noteCard\}/);
    assert.match(afterPanel, />Job Details</);
  });
});

describe("website: the reviewer dashboard", () => {
  const row = src("src/web/pages/reviewer/ReviewerDashboard.tsx").split("function InspectionRow(")[1];
  it("the whole row opens the inspection, approved ones included", () => assert.match(row, /<tr\s[^<]*onClick=\{onReview\}/));
  it("its buttons and lists do not also open it", () => assert.match(row, /<td [^\n]*onClick=\{e => e\.stopPropagation\(\)\}>\s*\{!isApproved/));
});

/** Each <ScrollView>, <FlatList> or <SectionList> opening tag in a file, with its line. */
function scrollers(text) {
  const out = [];
  for (const m of text.matchAll(/(?<!useRef)<(?:ScrollView|FlatList|SectionList)(?=[\s>])/g)) {
    let i = m.index + m[0].length;
    for (let depth = 0; ; i++) {
      if (text[i] === "{") depth++;
      else if (text[i] === "}") depth--;
      else if (text[i] === ">" && depth === 0 && text[i - 1] !== "=") break;
    }
    out.push({ line: text.slice(0, m.index).split("\n").length, tag: text.slice(m.index, i) });
  }
  return out;
}

for (const app of ["acespect-mobile", "acespect-ios"]) {
  describe(`${app}: the first tap is never swallowed`, () => {
    it("every list lets a tap through while the keyboard is up", () => {
      const dir = resolve(webRoot, `../${app}/src`);
      const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".tsx"));
      const all = files.flatMap((f) => scrollers(readFileSync(resolve(dir, f), "utf8")).map((s) => ({ ...s, f })));
      assert.ok(all.length > 25, `only ${all.length} lists found`);
      assert.deepEqual(all.filter((s) => !/keyboardShouldPersistTaps="(handled|always)"/.test(s.tag)).map((s) => `${s.f}:${s.line}`), []);
    });
  });
}
