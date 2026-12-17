// Previous stage details over three stages, through the app's own printed report (the office's final versions are our Word export,
// edited): Slab Down is printed and exported to Word and PDF exactly as the server does (the report page read in a headless browser by
// reportDocxExtract, written by reportDocx); the backend reads that file back for Frame; Frame's inspector answers the items, Frame is
// printed and read back for Lock-up: what is still open is carried, what was "Checked and okay." stops, Frame's own defects join.
//
// It reads files with the backend's own code, so it needs `npm ci` in acespect-backend too (jszip, sharp, pdf.js, puppeteer and its
// browser, tsx). That is why it is not in `npm test` (the "wording" CI job installs only acespect-web): it runs in the "pdf" job of
// .github/workflows/report-checks.yml, which installs both. Run with: npm run test:with-backend
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const be = resolve(webRoot, "../acespect-backend");
if (!existsSync(resolve(be, "node_modules/jszip")) || !existsSync(resolve(be, "node_modules/puppeteer"))) {
  throw new Error("This test needs the backend's packages: run `npm ci` in acespect-backend first (CI: the report-checks \"pdf\" job).");
}
process.env.DATABASE_URL ||= "postgresql://x:x@localhost:5432/x";
process.env.JWT_ACCESS_SECRET ||= "x".repeat(32);
process.env.JWT_REFRESH_SECRET ||= "y".repeat(32);
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
const { createElement } = await import(pathToFileURL(resolve(webRoot, "node_modules/react/index.js")).href);
const { renderToStaticMarkup } = await import(pathToFileURL(resolve(webRoot, "node_modules/react-dom/server.node.js")).href);
const { buildConstructionReport } = await server.ssrLoadModule("/src/web/construction/reportModel.ts");
const { ConstructionReportBody } = await server.ssrLoadModule("/src/web/construction/ConstructionReport.tsx");
const { flattenSectionToDraft } = await server.ssrLoadModule("/src/web/templateFields.ts");
const L = await server.ssrLoadModule("/src/web/previousStage/logic.ts");
const { extractReport } = await server.ssrLoadModule(`${be}/src/modules/previousStage/extract.ts`);
const { readDocx } = await server.ssrLoadModule(`${be}/src/modules/previousStage/readDocx.ts`);
const { REPORT_EXTRACT_SOURCE } = await server.ssrLoadModule(`${be}/src/lib/reportDocxExtract.ts`);
const { __forTests } = await server.ssrLoadModule(`${be}/src/lib/reportDocx.ts`);
const puppeteer = createRequire(`${be}/package.json`)("puppeteer");

let browser;
before(async () => { browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"], executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined }); });
after(async () => { await browser?.close(); await server.close(); });

const latest = new Map();
for (const t of JSON.parse(readFileSync(resolve(be, "prisma/templates-snapshot.json"), "utf8"))) {
  const k = `${t.inspectionType}|${t.propertyType}|${t.sectionKey}`;
  if (!latest.has(k) || latest.get(k).version < t.version) latest.set(k, t);
}
const INSP = { id: "i", jobNo: "R", address: "", suburb: "", client: "C", inspectorId: "u", reviewerId: null, date: "", submittedAt: null, type: "Construction Stage", propertyType: "x", status: "submitted", overallProgress: 0, sections: [], notes: "", photoArchiveUrl: null };
const header = (ref, date) => ({ reportDate: date, clientName: "J Citizen", yourReference: "", ourReference: ref, property: "1 Test St, Testville", inspectionDate: date, weather: "Fine", inspector: "I", inspectorRegistration: "", purpose: "" });

function html(stage, own, ref, date) {
  const prop = "residential_house";
  const keys = [...latest.keys()].filter((k) => k.startsWith(`construction_stage|${prop}|${stage}_`)).map((k) => k.split("|")[2]);
  const sections = keys.map((key) => {
    const f = latest.get(`construction_stage|${prop}|${key}`).fields;
    const a = own[key] ?? {};
    const d = flattenSectionToDraft(f, a, key, { inspectionType: "construction_stage", propertyType: prop });
    return { key, name: latest.get(`construction_stage|${prop}|${key}`).name, fields: f, answers: a, approved: true, reportText: d.reportText, damages: d.damages };
  });
  const model = buildConstructionReport(sections, null, { apartment: false });
  return `<!doctype html><html><body style="margin:0"><div class="report-page" style="width:718px">${renderToStaticMarkup(createElement(ConstructionReportBody, { inspection: { ...INSP, jobNo: ref }, model, header: header(ref, date) }))}</div></body></html>`;
}

/** The report as the office gets it: our Word export (and PDF), read back by the backend. */
async function readBack(page, kind) {
  const p = await browser.newPage();
  try {
    await p.setViewport({ width: 718, height: 1000 });
    await p.emulateMediaType("print");
    await p.setContent(page, { waitUntil: "load" });
    if (kind === "pdf") {
      const pdf = Buffer.from(await p.pdf({ format: "A4", printBackground: true, margin: { top: "30mm", bottom: "34mm", left: "22mm", right: "22mm" } }));
      return readPdfInBackend(pdf);
    }
    const read = await p.evaluate(REPORT_EXTRACT_SOURCE);
    assert.ok(!read.error, read.error);
    const docx = await __forTests.write(read.blocks, new Map());
    const r = await readDocx(docx);
    return extractReport(r.blocks, r.footer, async () => null);
  } finally {
    await p.close();
  }
}

/** The backend reads a PDF in its own folder (where pdf.js is installed), as the server does. */
function readPdfInBackend(pdf) {
  const dir = mkdtempSync(resolve(tmpdir(), "prev-stage-"));
  try {
    const file = resolve(dir, "r.pdf");
    writeFileSync(file, pdf);
    // The backend is CommonJS: imported from this ES module, some Node versions (22 on the CI runner) give its exports only as `default`
    // (the module.exports object), others also as named exports (24). Take them either way.
    const code = `const pick = async (file, name) => { const m = await import(file); const f = m[name] ?? m.default?.[name] ?? m["module.exports"]?.[name]; if (typeof f !== "function") throw new Error(name + " not exported by " + file + ": " + Object.keys(m).join(",")); return f; };`
      + `const readPdf = await pick(${JSON.stringify(`${be}/src/modules/previousStage/readPdf.ts`)}, "readPdf"); const extractReport = await pick(${JSON.stringify(`${be}/src/modules/previousStage/extract.ts`)}, "extractReport");`
      + `const r = await readPdf((await import("node:fs")).readFileSync(${JSON.stringify(file)})); process.stdout.write(JSON.stringify(await extractReport(r.blocks, r.footer, async () => null)));`;
    return JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { cwd: be, env: process.env, maxBuffer: 64 << 20 }).toString());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const defects = (...list) => ({ hasDefects: "yes", defects: list.map(([location, description]) => ({ location, description, photos: [] })) });
const asReport = (x, version = 1) => ({ id: `r${version}`, version, target: "x", source: x.source, defects: x.defects, notes: x.notes, clientIssues: [] });

for (const kind of ["docx", "pdf"]) {
  describe(`Three stages through our own ${kind === "docx" ? "Word export" : "PDF"}`, () => {
    let slab, frame;
    it("Slab Down: its own defects are read back, word for word", async () => {
      slab = await readBack(html("sd", { sd_defects: defects(["Garage", "Slab edge set down at the garage door is not to plan. Builder to check."], ["Rear", "Termite collar not fitted to the waste pipe."], ["Alfresco", "Edge rebate not formed to the alfresco."]) }, "SD-100", "19 October 2026"), kind);
      const texts = slab.defects.map((d) => d.text);
      assert.equal(texts.length, 3, JSON.stringify(slab.defects, null, 1));
      assert.ok(/Slab edge set down at the garage door is not to plan\. Builder to check\./.test(texts[0]), texts[0]);
      assert.ok(/Termite collar not fitted to the waste pipe/.test(texts[1]));
      assert.ok(/Edge rebate not formed to the alfresco/.test(texts[2]));
      assert.ok(slab.defects.every((d) => d.from === "report"));
    });
    it("Frame: answered (Yes, No, a note) and printed, then read back: open items carried, closed ones stop, Frame's own defects join", async () => {
      let a = L.withReport("fr_previous_defects", {}, asReport(slab)).answers;
      const [d1, d2, d3] = slab.defects;
      a = { ...a, [`prev_${d1.id}_still`]: "yes", [`prev_${d2.id}_still`]: "no", [`prev_${d3.id}_still`]: "yes", [`prev_${d3.id}_note`]: "To be reassessed at lock-up." };
      const page = html("fr", { fr_previous_defects: a, fr_defects: defects(["Kitchen", "Frame out of plumb by 12 mm at the kitchen wall."]) }, "FR-200", "16 November 2026");
      assert.ok(page.includes("Items identified at previous inspection"));
      frame = await readBack(page, kind);
      const own = frame.defects.filter((d) => d.from === "report").map((d) => d.text);
      const carried = frame.defects.filter((d) => d.from === "carried");
      assert.ok(own.some((t) => /Frame out of plumb by 12 mm/.test(t)), JSON.stringify(frame.defects, null, 1));
      assert.equal(carried.length, 2, JSON.stringify(carried, null, 1));
      assert.ok(/Slab edge set down at the garage door/.test(carried[0].text) && carried[0].priorUpdate === "No change.", JSON.stringify(carried[0]));
      assert.ok(/Edge rebate not formed/.test(carried[1].text) && /To be reassessed at lock-up\./.test(carried[1].priorUpdate ?? ""), JSON.stringify(carried[1]));
      assert.ok(!carried.some((d) => /Termite collar/.test(d.text)), "Checked and okay: not carried");
      assert.equal(frame.closedCarried, 1);
      // The carried wording comes back without the update that followed it.
      assert.ok(!carried[0].text.includes("No change"));
    });
    it("Lock-up: loads Frame's own defect and the two still-open Slab items, and prints them", () => {
      const a = L.withReport("lu_previous_defects", {}, asReport(frame, 2)).answers;
      const fields = L.fieldsFor("lu_previous_defects", a);
      const items = fields.filter((f) => f.reference?.kind === "item").map((f) => f.reference.text);
      assert.equal(items.length, 3, items.join(" | "));
      assert.ok(items.some((t) => /Frame out of plumb/.test(t)) && items.some((t) => /Slab edge set down/.test(t)) && items.some((t) => /Edge rebate/.test(t)));
      assert.equal(L.unanswered("lu_previous_defects", a).length, 3);
    });
  });
}
