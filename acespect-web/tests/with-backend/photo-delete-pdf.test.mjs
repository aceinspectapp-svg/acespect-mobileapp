// Item 11: a deleted photo is not in the printed PDF and not in the original-photos zip; restored, it is back in both. "Exclude from
// report" is unchanged: not printed, still in the zip under "Not in report". Every photograph is a colour of its own, served at
// /api/v1/media/<id>, so the PDF's and the zip's images can be told apart.
//
// Needs the backend's packages (puppeteer, sharp, jszip) and poppler (pdftotext, pdfimages), like the other tests here: it runs in the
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
const r = await reportPageRenderer(webRoot); // the Vite server: tests/fixtures/vite-test-server.mjs
const { READ_CELLS, numbersFromCells } = await r.server.ssrLoadModule(`${be}/src/lib/reportPhotoNumbers.ts`);
const { makeOriginalPhotosZip } = await r.server.ssrLoadModule(`${be}/src/modules/inspections/photosZip.ts`);

const colourOf = (i) => ({ r: (i * 53) % 256, g: (i * 97 + 40) % 256, b: (i * 151 + 80) % 256 });
const colours = new Map(); // id -> colour
const photoServer = createHttpServer(async (req, res) => {
  const id = /\/media\/([0-9a-f-]{36})/.exec(req.url ?? "")?.[1];
  if (!id || !colours.has(id)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" }).end(await sharp({ create: { width: 160, height: 120, channels: 3, background: colours.get(id) } }).png().toBuffer());
});
await new Promise((ok) => photoServer.listen(0, "127.0.0.1", ok));
const MEDIA = `http://127.0.0.1:${photoServer.address().port}/api/v1/media/`;
const nearest = (c) => {
  let best = null, d = Infinity;
  for (const [id, k] of colours) { const e = (k.r - c.r) ** 2 + (k.g - c.g) ** 2 + (k.b - c.b) ** 2; if (e < d) { d = e; best = id; } }
  return d < 300 ? best : null;
};
const colourIn = async (bytes) => { const s = await sharp(bytes).stats(); return s.channels.length < 3 ? null : nearest({ r: s.channels[0].mean, g: s.channels[1].mean, b: s.channels[2].mean }); };

let browser;
before(async () => { browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"], executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined }); });
after(async () => { await browser?.close(); await r.close(); photoServer.close(); });

/** The report page printed to a PDF: its "Photo N" captions, its photographs (by colour, in order) and the numbers the server reads. */
async function print(html) {
  const page = await browser.newPage();
  const dir = mkdtempSync(join(tmpdir(), "photo-delete-"));
  try {
    await page.setViewport({ width: 718, height: 1000 });
    await page.emulateMediaType("print");
    await page.setContent(`<!doctype html><html><body style="margin:0"><div class="report-page" style="width:718px">${html.replaceAll("http://localhost:4000/api/v1/media/", MEDIA)}</div></body></html>`, { waitUntil: "networkidle0" });
    const numbers = numbersFromCells(await page.evaluate(READ_CELLS));
    writeFileSync(join(dir, "report.pdf"), Buffer.from(await page.pdf({ format: "A4", printBackground: true })));
    const captions = [...execFileSync("pdftotext", ["-layout", join(dir, "report.pdf"), "-"], { encoding: "utf8" }).matchAll(/\bPhoto (\d+)\b/g)].map((m) => Number(m[1]));
    execFileSync("pdfimages", ["-png", join(dir, "report.pdf"), join(dir, "img")]);
    const images = [];
    for (const f of readdirSync(dir).filter((f) => f.startsWith("img")).sort()) { const id = await colourIn(readFileSync(join(dir, f))); if (id) images.push(id); }
    return { captions, images, numbers };
  } finally { await page.close(); rmSync(dir, { recursive: true, force: true }); }
}

/** The original-photos zip for these report numbers: file name -> photograph. */
async function zipOf(sections, numbers, deleted) {
  const zip = makeOriginalPhotosZip({
    requireAuth: (req, _res, next) => { req.user = { id: "u", role: "ADMIN" }; next(); },
    assertCanViewInspection: async () => undefined,
    // As the server gives it: a deleted photo is not among the inspection's photos (inspections.service getInspectionPhotos).
    getInspectionPhotos: async () => ({ jobNo: "V1", sections: sections.map((s) => ({ ...s, photoIds: s.photoIds.filter((id) => !deleted.has(id)) })) }),
    fetchOriginalPhoto: async (id) => {
      const res = await fetch(MEDIA + id);
      return res.ok ? { body: Readable.from([Buffer.from(await res.arrayBuffer())]), fileName: `${id}.png`, original: true } : null;
    },
    getReportPhotoNumbers: async () => ({ ...numbers, deleted: numbers.printed.filter((id) => deleted.has(id)) }), // as lib/reportPhotoNumbers.ts gives them
    audit: async () => undefined,
    logSecurityEvent: async () => undefined,
  });
  const app = requireBe("express")();
  app.get("/:id/original-photos.zip", zip.access, zip.download);
  const s = await new Promise((ok) => { const z = app.listen(0, "127.0.0.1", () => ok(z)); });
  try {
    const res = await fetch(`http://127.0.0.1:${s.address().port}/i/original-photos.zip`, { headers: { authorization: "Bearer x" } });
    assert.equal(res.status, 200);
    const files = (await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()))).files;
    const out = new Map();
    for (const [name, f] of Object.entries(files)) if (!f.dir) out.set(name, await colourIn(await f.async("nodebuffer")));
    return out;
  } finally { s.close(); }
}

describe("item 11: a deleted photo is not printed and not downloaded; restored, it is back", () => {
  const P = { inspectionType: "dilapidation", propertyType: "residential_house" };
  // Every section answered; each section's photos its own photographs.
  const answers = Object.fromEntries([...r.formsOf(P.inspectionType, P.propertyType)].map(([k, t]) => {
    const ids = new Map();
    return [k, JSON.parse(JSON.stringify(walkingAnswers(t.fields, 0)).replace(/\/api\/v1\/media\/([^"]+)/g, (_m, name) => {
      if (!ids.has(name)) { const id = randomUUID(); colours.set(id, colourOf(colours.size)); ids.set(name, id); }
      return `/api/v1/media/${ids.get(name)}`;
    }))];
  }));
  const photos = Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, [...new Set(JSON.stringify(a).match(/\/api\/v1\/media\/[0-9a-f-]{36}/g) ?? [])]]));
  const sections = Object.entries(photos).filter(([, list]) => list.length).map(([k, list]) => ({ name: k, photoIds: list.map((u) => u.slice(-36)) }));

  it("deleted: not in the PDF, its number goes to the next photo; not in the zip at all; restored: as before", async () => {
    const before = await print(r.render(P, answers, photos));
    assert.ok(before.numbers.printed.length >= 6);
    assert.deepEqual(before.captions, before.numbers.printed.map((_, i) => i + 1));
    const gone = before.numbers.printed[2]; // Photo 3
    assert.ok(before.images.includes(gone));

    const deleted = new Set([gone]);
    const now = await print(r.render(P, answers, photos, { deletedPhotoIds: [gone] }));
    assert.ok(!now.images.includes(gone), "not in the PDF");
    assert.deepEqual(now.captions, before.captions.slice(0, -1), "Photo 1 to N-1: no gap");
    assert.deepEqual(now.numbers.printed, before.numbers.printed.filter((id) => id !== gone), "its number goes to the next photo");
    const zipNow = await zipOf(sections, now.numbers, deleted);
    assert.ok(![...zipNow.values()].includes(gone), "not in the zip");
    assert.equal([...zipNow.keys()].filter((f) => f.startsWith("Photo ")).length, now.captions.length);
    // A zip laid out by the report made before the photo was deleted leaves it out too (and does not print its number).
    const zipOld = await zipOf(sections, before.numbers, deleted);
    assert.ok(![...zipOld.values()].includes(gone));
    assert.ok(![...zipOld.keys()].some((f) => f.startsWith("Photo 003 ")));

    const restored = await print(r.render(P, answers, photos, { deletedPhotoIds: [] }));
    assert.deepEqual(restored, before, "restored: the same PDF as before");
    assert.ok([...(await zipOf(sections, restored.numbers, new Set())).values()].includes(gone));
  });

  it('"Exclude from report" is as before: not printed, still in the zip under "Not in report"', async () => {
    const out = Object.keys(photos).find((k) => photos[k].length);
    const url = photos[out][0];
    const id = url.slice(-36);
    // As the reviewer's "Exclude from report" saves it: on the section.
    const printed = await print(r.render(P, answers, photos, { sectionExtra: { [out]: { excludedPhotoUrls: [url] } } }));
    assert.ok(!printed.images.includes(id), "not printed");
    const zip = await zipOf(sections, printed.numbers, new Set());
    const name = [...zip].find(([, c]) => c === id)?.[0];
    assert.ok(name?.startsWith("Not in report/"), `in the zip under "Not in report" (${name})`);
  });
});
