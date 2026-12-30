// PPI House, the whole report page (pages/ReportView.tsx, as the PDF / Word printer sees it; tests/fixtures/render-report-page.mjs), for
// the manager feedback of 24 Dec 2026. The other-stages hashes (report-other-stages-unchanged.test.mjs) print each section on its own, so
// they cover neither of these:
//
// B. The Pool and Spa Safety Disclaimer prints only when a pool or spa is recorded (1f31e40). Compared with the same page at f4c589a,
//    the commit before, with #127 (the Condition Summary sub-heading, now in main) applied (fixtures/ppi-house-page-before-1f31e40.json): with no pool (No, or nothing answered) only the disclaimer's 7
//    lines are gone; with a pool, and with Not applicable (no pool section printed), the page is exactly as it was. (The wording changed on
//    purpose since is in that file too, named in its note.)
// C. "Cracking photos" (driveway, fences, paving; align-crack-photos-dec24-2026.ts), answered: they print in that section's General
//    photographs, with its other photos, and every photo number and "Please refer to Photograph(s) ..." line still matches. The
//    original-photos zip reads those same numbers (with-backend/photo-numbers-zip.test.mjs, in a browser).
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pageText, reportPageRenderer, walkingAnswers } from "./fixtures/render-report-page.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const r = await reportPageRenderer(webRoot);
after(() => r.close());
const P = { inspectionType: "pre_purchase", propertyType: "residential_house" };
const forms = r.formsOf(P.inspectionType, P.propertyType);
const sha = (lines) => createHash("sha256").update(lines.join("\n")).digest("hex");
const photosIn = (a) => [...new Set(JSON.stringify(a).match(/\/api\/v1\/media\/[^"]+/g) ?? [])];
/** Every section answered (3 sets, `v`), "Cracking photos" left out as the earlier forms had it; each section's photos uploaded. */
const walked = (v) => Object.fromEntries([...forms].map(([k, t]) => [k, walkingAnswers(t.fields, v, new Set(["crackingPhotos"]))]));
const photosOf = (answers) => Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, photosIn(a)]));

describe("B. PPI House: the pool and spa disclaimer, on the whole page", () => {
  const BEFORE = JSON.parse(readFileSync(resolve(webRoot, "tests/fixtures/ppi-house-page-before-1f31e40.json"), "utf8"));
  const HEADING = BEFORE.disclaimer[0];
  const page = (key) => {
    const [v, pool] = key.split("|");
    const answers = walked(Number(v.slice(1)));
    if (pool === "empty") answers.pool_spa = {};
    else if (pool !== "walked") answers.pool_spa.present = pool;
    return pageText(r.render(P, answers, photosOf(answers)));
  };
  it("covers a pool, no pool, Not applicable and nothing answered, for 3 sets of answers", () => {
    const presents = new Set(Object.values(BEFORE.cases).map((c) => String(c.present)));
    assert.deepEqual([...presents].sort(), ["no", "not_applicable_scope", "null", "yes"]);
    assert.equal(Object.keys(BEFORE.cases).length, 15);
  });
  for (const [key, before] of Object.entries(BEFORE.cases)) {
    it(`${key}: ${before.present === "yes" ? "a pool: exactly as before, the disclaimer included" : before.disclaimerAt < 0 ? "no pool section: exactly as before" : "no pool: only the disclaimer is gone"}`, () => {
      const lines = page(key);
      if (before.present === "yes") {
        assert.equal(lines.filter((l) => l === HEADING).length, 1);
        assert.equal(sha(lines), before.sha256);
        return;
      }
      assert.ok(!lines.includes(HEADING), "no disclaimer");
      if (before.disclaimerAt < 0) return assert.equal(sha(lines), before.sha256);
      // Put the disclaimer back where it was: the page is the one f4c589a printed, line for line.
      assert.equal(sha([...lines.slice(0, before.disclaimerAt), ...BEFORE.disclaimer, ...lines.slice(before.disclaimerAt)]), before.sha256);
    });
  }
});

describe('C. PPI House: "Cracking photos", answered', () => {
  const uuid = (n) => `c0${String(n).padStart(6, "0")}-0000-4000-8000-000000000000`;
  const media = (n) => `/api/v1/media/${uuid(n)}`;
  // Driveway, fences and paving, each with a crack answer, its own photo and two cracking photos; every other section as walked.
  const CRACKS = { driveway: "minor_cracking", fences: "brickwork_fences_cracking", paving_paths: "significant_cracking_or_subsidence_that_may_cause_a_tripping" };
  const answers = walked(0);
  const photos = photosOf(answers);
  const cracking = {};
  let n = 0;
  for (const [key, crack] of Object.entries(CRACKS)) {
    const own = media(++n);
    cracking[key] = [media(++n), media(++n)];
    answers[key] = { ...answers[key], present: "yes", checks: [crack], photos: [own], crackingPhotos: cracking[key] };
    photos[key] = [...photosIn(answers[key])];
  }
  const html = r.render(P, answers, photos);
  const lines = pageText(html);
  const titles = new Set([...forms.values()].map((t) => t.name));
  /** What the page shows: each "Photo N" caption with the photograph just before it. */
  const shown = [];
  let last = null;
  for (const m of html.matchAll(/<img src="([^"]+)"|>Photo (\d+)</g)) {
    if (m[1]) last = /\/media\/([^"?&]+)/.exec(m[1])?.[1] ?? null;
    else shown.push({ n: Number(m[2]), id: last });
  }

  it("they print in their section's General photographs, with its other photos", () => {
    for (const [key] of Object.entries(CRACKS)) {
      const title = forms.get(key).name;
      const at = lines.indexOf(title);
      assert.ok(at >= 0, title);
      // The section's General photographs: the first "General photographs" line after its title, before the next section's.
      const g = lines.findIndex((l, i) => i > at && /^General photographs — please refer to Photographs? /.test(l));
      assert.ok(g > at && !lines.slice(at + 1, g).some((l) => titles.has(l) && l !== title), `${title}: its General photographs`);
      const [, from, to] = /Photographs? (\d+)(?: to (\d+))?/.exec(lines[g]);
      const inGrid = shown.filter((s) => s.n >= Number(from) && s.n <= Number(to ?? from)).map((s) => s.id);
      for (const c of cracking[key]) assert.ok(inGrid.includes(c.split("/").pop()), `${title}: ${c} is in its General photographs`);
      assert.ok(inGrid.includes(photos[key][0].split("/").pop()), `${title}: with the section's own photo`);
    }
  });

  it('every photo has one number, 1 to N in page order, and each "Please refer to" line names the numbers printed under it', () => {
    assert.deepEqual(shown.map((s) => s.n), shown.map((_, i) => i + 1));
    // (The walked answers give the same photo name in several sections; the cracking photos are each their own.)
    for (const id of Object.values(cracking).flat().map((c) => c.split("/").pop())) assert.equal(shown.filter((s) => s.id === id).length, 1, `${id}: printed once, with one number`);
    let refs = 0;
    for (const [i, l] of lines.entries()) {
      const m = /refer to Photographs? (\d+)(?: to (\d+))?/.exec(l);
      if (!m) continue;
      refs += 1;
      const from = Number(m[1]), to = Number(m[2] ?? m[1]);
      assert.deepEqual(lines.slice(i + 1, i + 2 + to - from), Array.from({ length: to - from + 1 }, (_, j) => `Photo ${from + j}`), l);
    }
    assert.ok(refs > 10);
  });

  it("with them unanswered, the page is as before, but for the photos themselves and the numbers after them", () => {
    const without = Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, { ...a, crackingPhotos: undefined }]));
    const strip = (ls) => ls.filter((l) => !/^Photo \d+$/.test(l)).map((l) => l.replace(/Photographs? \d+( to \d+)?/, "Photograph #"));
    const plain = pageText(r.render(P, without, photosOf(without)));
    assert.deepEqual(strip(lines), strip(plain));
    assert.equal(shown.length - plain.filter((l) => /^Photo \d+$/.test(l)).length, 6, "the six cracking photos");
  });
});
