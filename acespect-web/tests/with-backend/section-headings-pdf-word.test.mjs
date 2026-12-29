// Item 13: an edited heading is printed in the PDF and in the Word file, both made from the report page (the PDF printed from it, the
// Word file read from it by the backend's own extraction, lib/reportDocxExtract.ts), in place of the template's; reset, as before.
//
// Needs the backend's packages (puppeteer, jszip) and poppler (pdftotext), like the other tests here: it runs in the "pdf" job of
// .github/workflows/report-checks.yml. Run with: npm run test:with-backend
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { reportPageRenderer, walkingAnswers } from "../fixtures/render-report-page.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const be = resolve(webRoot, "../acespect-backend");
if (!existsSync(resolve(be, "node_modules/puppeteer"))) throw new Error("This test needs the backend's packages: run `npm ci` in acespect-backend first.");
process.env.DATABASE_URL ||= "postgresql://x:x@localhost:5432/x";
process.env.JWT_ACCESS_SECRET ||= "x".repeat(32);
process.env.JWT_REFRESH_SECRET ||= "y".repeat(32);
const requireBe = createRequire(`${be}/package.json`);
const puppeteer = requireBe("puppeteer");
const JSZip = requireBe("jszip");
const r = await reportPageRenderer(webRoot); // the Vite server: tests/fixtures/vite-test-server.mjs
const { REPORT_EXTRACT_SOURCE } = await r.server.ssrLoadModule(`${be}/src/lib/reportDocxExtract.ts`);
const { __forTests } = await r.server.ssrLoadModule(`${be}/src/lib/reportDocx.ts`);

let browser;
before(async () => { browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"], executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined }); });
after(async () => { await browser?.close(); await r.close(); });

/** The PDF's text and the Word file's text, both made from this report page. */
async function printed(html) {
  const page = await browser.newPage();
  const dir = mkdtempSync(join(tmpdir(), "headings-"));
  try {
    await page.setViewport({ width: 718, height: 1000 });
    await page.emulateMediaType("print");
    await page.setContent(`<!doctype html><html><body style="margin:0"><div class="report-page" style="width:718px">${html}</div></body></html>`, { waitUntil: "load" });
    writeFileSync(join(dir, "r.pdf"), Buffer.from(await page.pdf({ format: "A4", printBackground: true })));
    const pdf = execFileSync("pdftotext", ["-layout", join(dir, "r.pdf"), "-"], { encoding: "utf8" });
    const read = await page.evaluate(REPORT_EXTRACT_SOURCE);
    assert.ok(!read.error, read.error);
    const docx = await __forTests.write(read.blocks, new Map());
    const xml = await (await JSZip.loadAsync(docx)).file("word/document.xml").async("string");
    const word = [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(" ").replace(/&amp;/g, "&");
    return { pdf, word };
  } finally { await page.close(); rmSync(dir, { recursive: true, force: true }); }
}
const count = (text, s) => text.split(s).length - 1;

describe("item 13: an edited heading in the PDF and the Word file", () => {
  const P = { inspectionType: "dilapidation", propertyType: "residential_house" };
  const answers = Object.fromEntries([...r.formsOf(P.inspectionType, P.propertyType)].map(([k, t]) => [k, walkingAnswers(t.fields, 0)]));
  it("printed in place of the template's; reset: as before", async () => {
    const before = await printed(r.render(P, answers));
    const template = "Garage / Carport / Sheds";
    assert.ok(count(before.pdf, template) > 0 && count(before.word, template) > 0);
    const edited = await printed(r.render(P, answers, {}, { sectionHeadings: { garage_carport_sheds: "Garage and Carport (rear)" } }));
    for (const kind of ["pdf", "word"]) {
      assert.equal(count(edited[kind], "Garage and Carport (rear)"), count(before[kind], template), `${kind}: the new heading wherever the template's was`);
      assert.equal(count(edited[kind], template), 0, `${kind}: the template's heading is gone`);
    }
    assert.deepEqual(await printed(r.render(P, answers, {}, { sectionHeadings: {} })), before, "reset: the same PDF text and Word file text");
  });
});
