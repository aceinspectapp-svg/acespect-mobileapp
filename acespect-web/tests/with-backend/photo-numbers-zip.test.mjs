// The "download all original photos" zip uses the numbers the report printed ("Photo 12" in the report is "Photo 012 - <section>.jpg"
// in the zip). The server reads those numbers from the report page just before it prints it (acespect-backend lib/reportPhotoNumbers.ts,
// READ_CELLS) and the zip is laid out by them (modules/inspections/photosZip.ts).
//
// 1. Every kind of report (Dilapidation, Construction stages house and apartment, Investigations, Pre-Purchase House: the reports of
//    tests/fixtures/render-other-reports.mjs) prints its numbers so that the server reads exactly the numbers shown, each with its own
//    photograph. Pre-Purchase Apartment / Commercial and post-dilapidation print through the same photo grid (checked in their source).
// 2. A multi-section report printed to a PDF, each photograph a colour of its own: in the zip, every number holds the photograph printed
//    above that number in the PDF; the inspection's photos left out of the report (or deleted from it) are in "Not in report".
//
// Needs the backend's packages (puppeteer, sharp, jszip, tsx) and poppler (pdftotext, pdfimages), like the other tests here: it runs in the
// "pdf" job of .github/workflows/report-checks.yml. Run with: npm run test:with-backend
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer as createHttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import { createServer } from "vite";
import { renderOtherReports } from "../fixtures/render-other-reports.mjs";
import { reportPageRenderer, walkingAnswers } from "../fixtures/render-report-page.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const be = resolve(webRoot, "../acespect-backend");
if (!existsSync(resolve(be, "node_modules/puppeteer")) || !existsSync(resolve(be, "node_modules/sharp"))) {
  throw new Error("This test needs the backend's packages: run `npm ci` in acespect-backend first (CI: the report-checks \"pdf\" job).");
}
process.env.DATABASE_URL ||= "postgresql://x:x@localhost:5432/x";
process.env.JWT_ACCESS_SECRET ||= "x".repeat(32);
process.env.JWT_REFRESH_SECRET ||= "y".repeat(32);
const requireBe = createRequire(`${be}/package.json`);
const puppeteer = requireBe("puppeteer");
const sharp = requireBe("sharp");
const JSZip = requireBe("jszip");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
const { READ_CELLS, numbersFromCells } = await server.ssrLoadModule(`${be}/src/lib/reportPhotoNumbers.ts`);
const { makeOriginalPhotosZip } = await server.ssrLoadModule(`${be}/src/modules/inspections/photosZip.ts`);
const reports = await renderOtherReports(webRoot, server);

// Each photograph its own colour, served as a PNG at /api/v1/media/<id> (the server reads the id off that address).
const colourOf = (i) => ({ r: (i * 53) % 256, g: (i * 97 + 40) % 256, b: (i * 151 + 80) % 256 });
const colours = new Map(); // id -> colour
const png = new Map();
const photoServer = createHttpServer(async (req, res) => {
  const id = /\/media\/([0-9a-f-]{36})/.exec(req.url ?? "")?.[1];
  if (!id || !colours.has(id)) { res.writeHead(404).end(); return; }
  if (!png.has(id)) png.set(id, await sharp({ create: { width: 160, height: 120, channels: 3, background: colours.get(id) } }).png().toBuffer());
  res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" }).end(png.get(id));
});
await new Promise((ok) => photoServer.listen(0, "127.0.0.1", ok));
const MEDIA = `http://127.0.0.1:${photoServer.address().port}/api/v1/media/`;
const newPhoto = () => { const id = randomUUID(); colours.set(id, colourOf(colours.size)); return id; };

/** The report with each of its photographs at an address of its own (the fixtures' made-up names become photo ids). */
function withPhotoIds(html) {
  const ids = new Map();
  const out = html.replace(/http:\/\/localhost:4000\/api\/v1\/media\/([^"?&\s]+)/g, (_, name) => {
    if (!ids.has(name)) ids.set(name, newPhoto());
    return MEDIA + ids.get(name);
  });
  return { html: `<!doctype html><html><body style="margin:0"><div class="report-page" style="width:718px">${out}</div></body></html>`, ids: [...ids.values()], idOf: (name) => ids.get(name) };
}

/** What the report shows: each "Photo N" caption with the photograph just before it (read from the HTML itself, not the page). */
function captionsIn(html) {
  const out = [];
  let last = null;
  for (const m of html.matchAll(/<img src="([^"]+)"|>Photo (\d+)</g)) {
    if (m[1]) last = /\/media\/([0-9a-f-]{36})/.exec(m[1])?.[1] ?? null;
    else out.push({ n: Number(m[2]), id: last });
  }
  return out;
}

let browser;
before(async () => { browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"], executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined }); });
after(async () => { await browser?.close(); await server.close(); photoServer.close(); });

async function open(html) {
  const page = await browser.newPage();
  await page.setViewport({ width: 718, height: 1000 });
  await page.emulateMediaType("print");
  await page.setContent(html, { waitUntil: "networkidle0" });
  return page;
}

describe("the zip's photo numbers are the report's", () => {
  it("every kind of report: the server reads exactly the numbers printed, each with its own photograph", async () => {
    const kinds = new Set();
    for (const [key, raw] of Object.entries(reports)) {
      const { html } = withPhotoIds(raw);
      const shown = captionsIn(html);
      if (shown.length === 0) continue;
      kinds.add(key.split("|").slice(0, 2).join("|"));
      const page = await open(html);
      try {
        const cells = (await page.evaluate(READ_CELLS)).filter((c) => c.caption);
        assert.deepEqual(
          cells.map((c) => ({ n: Number(c.caption.trim().slice(6)), id: /\/media\/([0-9a-f-]{36})/.exec(c.src ?? "")?.[1] ?? null })),
          shown,
          key,
        );
      } finally { await page.close(); }
    }
    for (const k of ["dilapidation|residential_house", "dilapidation|apartment", "dilapidation|commercial_properties", "dilapidation|public_assets",
      "construction_stage|residential_house", "construction_stage|apartment", "investigations|residential_house", "pre_purchase|residential_house"]) {
      assert.ok(kinds.has(k), `${k} prints photo numbers`);
    }
  });

  it("Pre-Purchase Apartment / Commercial and post-dilapidation number their photographs through the same photo grid", () => {
    for (const f of ["src/web/prepurchase/PrePurchaseReport.tsx", "src/web/postdilap/PostDilapReport.tsx", "src/web/pages/ReportView.tsx", "src/web/construction/ConstructionReport.tsx"]) {
      assert.match(readFileSync(resolve(webRoot, f), "utf8"), /<PhotoNumberProvider>/, f);
    }
    // The grid is the only place a report prints "Photo N" under a photograph (the lightbox is the review page's viewer, not the report).
    const printers = [];
    const walk = (d) => readdirSync(d, { withFileTypes: true }).forEach((e) => e.isDirectory() ? walk(join(d, e.name)) : /\.tsx$/.test(e.name) && /\bPhoto \{/.test(readFileSync(join(d, e.name), "utf8")) && printers.push(e.name));
    walk(resolve(webRoot, "src/web"));
    assert.deepEqual(printers.sort(), ["PhotoLightbox.tsx", "reportKit.tsx"]);
  });

  it("printed to a PDF: in the zip, every number holds the photograph printed above it; the rest are in \"Not in report\"", async () => {
    // The construction report with the most numbered photographs, over several sections.
    const [key, raw] = Object.entries(reports).filter(([k]) => k.startsWith("construction_stage|residential_house")).sort((a, b) => captionsIn(withPhotoIds(b[1]).html).length - captionsIn(withPhotoIds(a[1]).html).length)[0];
    colours.clear(); // fewer than 256 photographs from here on, so every colour is its own
    png.clear();
    const { html, ids } = withPhotoIds(raw);
    const dir = mkdtempSync(join(tmpdir(), "photo-numbers-"));
    try {
      const page = await open(html);
      let numbers;
      try {
        numbers = numbersFromCells(await page.evaluate(READ_CELLS)); // read just before printing, as the server does
        writeFileSync(join(dir, "report.pdf"), Buffer.from(await page.pdf({ format: "A4", printBackground: true, margin: { top: "30mm", bottom: "42mm", left: "22mm", right: "22mm" } })));
      } finally { await page.close(); }
      assert.ok(numbers.printed.length >= 6, `${key}: ${numbers.printed.length} numbered photographs`);

      // What the PDF shows: its "Photo N" captions in order, and its photographs in order, known by colour.
      const captions = [...execFileSync("pdftotext", ["-layout", join(dir, "report.pdf"), "-"], { encoding: "utf8" }).matchAll(/\bPhoto (\d+)\b/g)].map((m) => Number(m[1]));
      assert.deepEqual(captions, numbers.printed.map((_, i) => i + 1), "the PDF prints Photo 1 to N in order");
      execFileSync("pdfimages", ["-png", join(dir, "report.pdf"), join(dir, "img")]);
      const nearest = (c) => {
        let best = null, d = Infinity;
        for (const [id, k] of colours) { const e = (k.r - c.r) ** 2 + (k.g - c.g) ** 2 + (k.b - c.b) ** 2; if (e < d) { d = e; best = id; } }
        return d < 300 ? best : null;
      };
      const colourIn = async (bytes) => { const s = await sharp(bytes).stats(); return s.channels.length < 3 ? null : nearest({ r: s.channels[0].mean, g: s.channels[1].mean, b: s.channels[2].mean }); };
      const inPdf = [];
      for (const f of readdirSync(dir).filter((f) => f.startsWith("img")).sort()) { const id = await colourIn(readFileSync(join(dir, f))); if (id) inPdf.push(id); }
      const numbered = new Set(numbers.printed);
      const printedInOrder = inPdf.filter((id) => numbered.has(id));

      // The inspection's photos: the report's, plus two the reviewer left out of it (a deleted photo is no longer anywhere).
      const leftOut = [newPhoto(), newPhoto()];
      const sections = [{ name: "Slab Down", photoIds: [...ids.slice(0, Math.ceil(ids.length / 2)), leftOut[0]] }, { name: "Frame", photoIds: [...ids.slice(Math.ceil(ids.length / 2)), leftOut[1]] }];
      const zip = makeOriginalPhotosZip({
        requireAuth: (req, _res, next) => { req.user = { id: "u", role: "ADMIN" }; next(); },
        assertCanViewInspection: async () => undefined,
        getInspectionPhotos: async () => ({ jobNo: "V1", sections }),
        fetchOriginalPhoto: async (id) => {
          const r = await fetch(MEDIA + id);
          return r.ok ? { body: Readable.from([Buffer.from(await r.arrayBuffer())]), fileName: `${[...colours.keys()].indexOf(id) * 3 + 1}.png` /* capture numbers with gaps (deleted photos), as on the phone */, original: true } : null;
        },
        getReportPhotoNumbers: async () => numbers,
        audit: async () => undefined,
        logSecurityEvent: async () => undefined,
      });
      const app = requireBe("express")();
      app.get("/:id/original-photos.zip", zip.access, zip.download);
      const zipServer = await new Promise((ok) => { const z = app.listen(0, "127.0.0.1", () => ok(z)); });
      let body;
      try {
        const r = await fetch(`http://127.0.0.1:${zipServer.address().port}/i/original-photos.zip`, { headers: { authorization: "Bearer x" } });
        assert.equal(r.status, 200);
        body = Buffer.from(await r.arrayBuffer());
      } finally { zipServer.close(); }
      const files = (await JSZip.loadAsync(body)).files;
      const width = Math.max(3, String(numbers.printed.length).length);
      for (const [i, id] of printedInOrder.entries()) {
        const n = i + 1;
        const name = Object.keys(files).find((f) => f.startsWith(`Photo ${String(n).padStart(width, "0")} - `));
        assert.ok(name, `Photo ${n} is in the zip`);
        assert.equal(await colourIn(await files[name].async("nodebuffer")), id, `${name} is the photograph printed as Photo ${n}`);
      }
      assert.equal(Object.keys(files).filter((f) => f.startsWith("Photo ")).length, captions.length, "one file per number printed");
      const notIn = Object.keys(files).filter((f) => f.startsWith("Not in report/"));
      assert.equal(notIn.length, 2);
      assert.deepEqual(new Set(await Promise.all(notIn.map(async (f) => colourIn(await files[f].async("nodebuffer"))))), new Set(leftOut));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('PPI House with "Cracking photos" answered (Dec 24 2026): the server reads their numbers, and the zip names each by it', async () => {
    const page = await reportPageRenderer(webRoot);
    let raw, forms;
    const P = { inspectionType: "pre_purchase", propertyType: "residential_house" };
    const cracking = {};
    try {
      forms = page.formsOf(P.inspectionType, P.propertyType);
      const answers = Object.fromEntries([...forms].map(([k, t]) => [k, walkingAnswers(t.fields, 0, new Set(["crackingPhotos"]))]));
      const CRACKS = { driveway: "minor_cracking", fences: "brickwork_fences_cracking", paving_paths: "significant_cracking_or_subsidence_that_may_cause_a_tripping" };
      for (const [key, crack] of Object.entries(CRACKS)) {
        cracking[key] = [`/api/v1/media/crack-${key}-1`, `/api/v1/media/crack-${key}-2`];
        answers[key] = { ...answers[key], present: "yes", checks: [crack], photos: [`/api/v1/media/own-${key}`], crackingPhotos: cracking[key] };
      }
      const photos = Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, [...new Set(JSON.stringify(a).match(/\/api\/v1\/media\/[^"]+/g) ?? [])]]));
      raw = page.render(P, answers, photos);
    } finally { await page.close(); }
    colours.clear();
    png.clear();
    const { html, idOf } = withPhotoIds(raw);
    const shown = captionsIn(html);
    const tab = await open(html);
    let numbers;
    try {
      const cells = await tab.evaluate(READ_CELLS);
      assert.deepEqual(cells.filter((c) => c.caption).map((c) => ({ n: Number(c.caption.trim().slice(6)), id: /\/media\/([0-9a-f-]{36})/.exec(c.src ?? "")?.[1] ?? null })), shown);
      numbers = numbersFromCells(cells);
    } finally { await tab.close(); }
    // Each cracking photo has the number printed under it, in the numbers the server keeps for the zip.
    const numberOf = new Map(shown.map((s) => [s.id, s.n]));
    for (const [key, list] of Object.entries(cracking)) {
      for (const c of list) {
        const id = idOf(c.split("/media/")[1]);
        assert.ok(numberOf.has(id), `${key}: ${c} is printed with a number`);
        assert.equal(numbers.printed[numberOf.get(id) - 1], id, `${key}: Photo ${numberOf.get(id)} is ${c}`);
      }
    }
    // The zip: each cracking photo is "Photo NNN - <its section>", NNN its printed number.
    const sections = Object.keys(cracking).map((key) => ({ name: forms.get(key).name, photoIds: [idOf(`own-${key}`), ...cracking[key].map((c) => idOf(c.split("/media/")[1]))] }));
    const zip = makeOriginalPhotosZip({
      requireAuth: (req, _res, next) => { req.user = { id: "u", role: "ADMIN" }; next(); },
      assertCanViewInspection: async () => undefined,
      getInspectionPhotos: async () => ({ jobNo: "V1", sections }),
      fetchOriginalPhoto: async (id) => {
        const r = await fetch(MEDIA + id);
        return r.ok ? { body: Readable.from([Buffer.from(await r.arrayBuffer())]), fileName: `${id}.png`, original: true } : null;
      },
      getReportPhotoNumbers: async () => numbers,
      audit: async () => undefined,
      logSecurityEvent: async () => undefined,
    });
    const app = requireBe("express")();
    app.get("/:id/original-photos.zip", zip.access, zip.download);
    const zipServer = await new Promise((ok) => { const z = app.listen(0, "127.0.0.1", () => ok(z)); });
    let body;
    try {
      const r = await fetch(`http://127.0.0.1:${zipServer.address().port}/i/original-photos.zip`, { headers: { authorization: "Bearer x" } });
      assert.equal(r.status, 200);
      body = Buffer.from(await r.arrayBuffer());
    } finally { zipServer.close(); }
    const files = (await JSZip.loadAsync(body)).files;
    const width = Math.max(3, String(numbers.printed.length).length);
    for (const s of sections) {
      for (const id of s.photoIds) {
        const name = `Photo ${String(numberOf.get(id)).padStart(width, "0")} - `;
        const file = Object.keys(files).find((f) => f.startsWith(name));
        assert.ok(file && file.includes(s.name), `${s.name}: ${name}... is in the zip (${Object.keys(files).filter((f) => f.includes(s.name)).join(", ")})`);
        assert.deepEqual(await files[file].async("nodebuffer"), Buffer.from(await (await fetch(MEDIA + id)).arrayBuffer()), `${file} holds that photograph`);
      }
    }
  });
});
