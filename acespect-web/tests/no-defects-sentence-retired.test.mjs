// Run with: npm test
// "No defects were observed." is no longer printed in any report, PDF or Word (Dec 2026 client feedback, point 2). Nothing replaces it.
// The wording no longer writes it, and a section text saved before that is printed without it (report.ts withoutNoDefectsSentence,
// applied by the report page, from which the PDF and the Word file are both made).
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { withoutNoDefectsSentence, withoutRetiredSentences } = await server.ssrLoadModule("/src/web/report.ts");
const SENTENCE = "No defects were observed.";

describe("a saved section text is printed without the sentence", () => {
  it("a paragraph of its own goes, with no gap left behind", () => {
    assert.equal(withoutNoDefectsSentence(`The driveway is concrete.\n\n${SENTENCE}\n\nSee photos.`), "The driveway is concrete.\n\nSee photos.");
    assert.equal(withoutNoDefectsSentence(`PART::Front\n\nBrick walls.\n\n${SENTENCE}\n\nPART::Rear\n\nWeatherboards.\n\n${SENTENCE}`), "PART::Front\n\nBrick walls.\n\nPART::Rear\n\nWeatherboards.");
    assert.equal(withoutNoDefectsSentence(SENTENCE), "");
    assert.equal(withoutNoDefectsSentence(`${SENTENCE}\n\nThe fence is timber.`), "The fence is timber.");
  });
  it("inside a paragraph, only the sentence goes", () => {
    assert.equal(withoutNoDefectsSentence(`The paving is in fair condition. ${SENTENCE} Typical wear noted.`), "The paving is in fair condition. Typical wear noted.");
    assert.equal(withoutNoDefectsSentence(`The paving is in fair condition. ${SENTENCE}`), "The paving is in fair condition.");
  });
  it("other wording is left exactly as it is", () => {
    for (const t of [
      "There is no visible significant damage.",
      "No defects were observed to the eaves at the time of inspection.",
      "No defects observed.",
      "The pool fence has gaps.\n\nNotes typed by the inspector.",
      "",
    ]) assert.equal(withoutNoDefectsSentence(t), t);
  });
  it("only the sections that hold it change; the inspection is otherwise the same object", () => {
    const keep = { id: "a", reportText: "The driveway is concrete." };
    const old = { id: "b", reportText: `Brick fence.\n\n${SENTENCE}` };
    const inspection = { id: "i", sections: [keep, old] };
    const printed = withoutRetiredSentences(inspection);
    assert.equal(printed.sections[0], keep);
    assert.equal(printed.sections[1].reportText, "Brick fence.");
    assert.equal(old.reportText, `Brick fence.\n\n${SENTENCE}`, "the saved section is not changed");
    const clean = { id: "j", sections: [keep] };
    assert.equal(withoutRetiredSentences(clean), clean);
  });
  it("the report page (every report type, and the PDF and Word file made from it) prints the inspection that way", () => {
    const view = readFileSync(resolve(webRoot, "src/web/pages/ReportView.tsx"), "utf8");
    // (Item 11: deleted photos are also taken out, inside: withoutRetiredSentences(withoutDeletedPhotos(loaded)).)
    assert.match(view, /const inspection = useMemo\(\(\) => \(loaded \? withoutRetiredSentences\((?:withoutDeletedPhotos\(loaded\)|loaded)\) : loaded\), \[loaded\]\);/);
    const docx = readFileSync(resolve(webRoot, "../acespect-backend/src/lib/reportDocx.ts"), "utf8");
    assert.match(docx, /withReportPage\(/, "the Word file is read from the same report page");
  });
});

describe("nothing writes the sentence any more", () => {
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(n)) files.push(p); } };
  walk(resolve(webRoot, "src/web"));
  it("only report.ts has it in its code (not a comment), to take it out", () => {
    const code = (f) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    const naming = files.filter((f) => code(f).includes(SENTENCE)).map((f) => f.slice(webRoot.length + 1));
    assert.deepEqual(naming, ["src/web/report.ts"]);
  });
  it("and no template carries it as fixed wording", () => {
    const snap = readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8");
    assert.ok(!snap.includes(SENTENCE));
  });
});
