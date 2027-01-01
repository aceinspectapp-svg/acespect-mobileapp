// Post-dilapidation from an original report, on the phone: the job lists the original report's own sections and says what is still missing.
// #109 added it to the Android app only; the iOS app is a second copy of the same app, so every case runs against both.
// Run with: npm test
import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fsPath = (p) => resolve(webRoot, p).replaceAll("\\", "/").replace(/^(?!\/)/, "/");
const env = (globalThis.__postDilapTest = { gets: [], prefetched: [], offline: false, saved: new Map(), original: null });

// The server, the phone's saved copy and the image cache are stand-ins kept in memory.
const STUBS = {
  "react-native": `export const Image = { prefetch: async (u) => { globalThis.__postDilapTest.prefetched.push(u); if (u.includes("bad")) throw new Error("gone"); return true; } };`,
  "./apiClient": `export const api = { get: async (url) => { const e = globalThis.__postDilapTest; e.gets.push(url); if (e.offline) throw new Error("no signal"); return { data: { original: e.original } }; } };`,
  "./qcCache": `export async function withCache(key, load) { const s = globalThis.__postDilapTest.saved; try { const data = await load(); s.set(key, data); return { data, stale: false }; } catch (e) { if (!s.has(key)) throw e; return { data: s.get(key), stale: true }; } }`,
  "../config/api": `export const mediaUri = (u) => "https://server" + u;`,
};
const stubs = {
  name: "post-dilap-stubs",
  enforce: "pre",
  resolveId: (id, from) => (id in STUBS && /src\/services\/postDilap\.ts/.test(from ?? "") ? `\0pd:${id}` : undefined),
  load: (id) => (id.startsWith("\0pd:") ? STUBS[id.slice(4)] : undefined),
};
const server = await createTestServer({ root: webRoot, plugins: [stubs], ssr: { noExternal: ["react-native"] }, server: { fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{}}' } });
after(() => server.close());

const APPS = ["acespect-mobile", "acespect-ios"];
const src = (a, p) => readFileSync(resolve(webRoot, `../${a}/src/${p}`), "utf8");
let n = 0;
const fresh = (a) => server.ssrLoadModule(`/@fs${fsPath(`../${a}/src/services/postDilap.ts`)}?t=${++n}`);

const para = (id, extra = {}) => ({ id, text: `${id} text`, kind: "item", photoRefs: [], photos: [], ...extra });
const section = (id, group, extra = {}) => ({ id, group, title: `Section ${id}`, notInspected: false, photos: [], pages: [1], paragraphs: [para(`${id}-p1`)], ...extra });
const original = () => ({
  id: "r1", originalJobNo: "V-1", originalDateText: "1 May 2026", originalInspector: null, client: null, address: null, owner: null,
  meta: { descriptionOverview: "A brick house." },
  sections: [
    section("a", "EXTERNAL", { photos: [{ id: "x", url: "/x.jpg", page: 1 }] }),
    section("b", "EXTERNAL"),
    section("c", "INTERNAL", { level: "Ground Floor", paragraphs: [para("c-p1", { photos: [{ id: "y", url: "/bad.jpg", page: 2 }] })] }),
  ],
});

beforeEach(() => Object.assign(env, { gets: [], prefetched: [], offline: false, saved: new Map(), original: original() }));

for (const a of APPS) {
  describe(`${a}: post-dilapidation from an original report`, () => {
    it("lists the original's own sections, in its order and groups, between Job Information and the sign-off", async () => {
      const groups = (await fresh(a)).postDilapGroups(original());
      assert.deepEqual(groups.map((g) => g.title), ["Job Information", "Description & Overview", "EXTERNAL", "INTERNAL · Ground Floor", "Notes & Post Project", "Review & Submit"]);
      const items = groups.flatMap((g) => g.sections);
      assert.deepEqual(items.map((s) => s.id), ["job_information", "pd_description", "pd_a", "pd_b", "pd_c", "notes_defects", "report_signoff"]);
      assert.deepEqual(items.map((s) => s.number), [1, 2, 3, 4, 5, 6, 7]);
      assert.deepEqual(items[2].routeParams, { baselineSectionId: "a", title: "Section a", order: 3 });
      assert.equal(items[2].route, "PostDilapSection");
    });

    it("a line that is only printed asks nothing, and a section of such lines alone is not listed", async () => {
      const pd = await fresh(a);
      const info = para("w", { kind: "info", text: "The following observations commenced from the south end." });
      const mixed = section("a", "PART A: FRONTAGE", { paragraphs: [info, para("a-p1")] });
      assert.deepEqual(pd.sectionGaps(mixed, { baselineSectionId: "a", paragraphs: {} }), ["Paragraph 2: an answer", "Is the area obscured now?"]);
      assert.equal(pd.sectionStatus(mixed, { baselineSectionId: "a", form: 2, obscuredNow: ["Not obscured"], paragraphs: { "a-p1": { status: "no_change" } } }), "complete");
      const alone = section("b", "PART A: FRONTAGE", { paragraphs: [info] });
      const listed = (...sections) => pd.postDilapGroups({ ...original(), sections }).flatMap((g) => g.sections.map((s) => s.id));
      assert.deepEqual(listed(alone, mixed), ["job_information", "pd_description", "pd_a", "notes_defects", "report_signoff"]);
      assert.ok(listed({ ...alone, photos: [{ id: "x", url: "/x.jpg", page: 1 }] }).includes("pd_b"), "with photos there is something to look at again");
    });

    it("the previous report's notes are listed beside this inspection's own", async () => {
      const o = original();
      o.sections.unshift(section("n", "NOTES", { title: "NOTES" }));
      const groups = (await fresh(a)).postDilapGroups(o);
      assert.deepEqual(groups.map((g) => g.title), ["Job Information", "Description & Overview", "EXTERNAL", "INTERNAL · Ground Floor", "Notes & Post Project", "Review & Submit"]);
      assert.deepEqual(groups[4].sections.map((s) => [s.id, s.number, s.title]), [["pd_n", 6, "Notes of the previous report"], ["notes_defects", 7, "Notes / Post Project / Defects"]]);
      assert.equal(groups[5].sections[0].number, 8);
    });

    it("a section is complete only when every paragraph is answered, with a comment where one is needed", async () => {
      const pd = await fresh(a);
      const s = section("a", "EXTERNAL");
      const ans = (p) => ({ baselineSectionId: "a", paragraphs: { "a-p1": p } });
      assert.equal(pd.sectionStatus(s, undefined), "pending");
      assert.equal(pd.sectionStatus(s, ans({ status: "no_change" })), "complete");
      assert.equal(pd.sectionStatus(s, ans({ status: "changed" })), "partial");
      assert.deepEqual(pd.sectionGaps(s, ans({ status: "changed", note: "  " })), ["Paragraph 1: a comment or a new defect"]);
      assert.equal(pd.sectionStatus(s, ans({ status: "changed", note: "Wider now" })), "complete");
      assert.deepEqual(pd.sectionGaps(s, { ...ans({ status: "no_change" }), newObservations: [{ id: "n1" }] }), ["New observation 1: where it is, what it is, whether it shows in the original photos, a photo"]);
      // "Other" says nothing until it is typed what it is.
      const item = (defectType) => pd.sectionGaps(s, { ...ans({ status: "no_change" }), newObservations: [{ id: "n1", location: "Gate", defectType, preExisting: "no", photos: ["/a"] }] });
      for (const nothing of ["other", "Other", "__other__:", "__other__: "]) assert.deepEqual(item(nothing), ["New observation 1: what it is"], nothing);
      for (const said of ["Crack", "__other__:other pipe"]) assert.deepEqual(item(said), [], said);
    });

    it("is fetched with the job, and the phone's saved copy is used when there is no signal", async () => {
      const pd = await fresh(a);
      assert.equal((await pd.loadOriginal("job1")).stale, false);
      assert.deepEqual(env.gets, ["/inspections/job1/baseline-report"]);
      env.offline = true;
      const later = await fresh(a); // the app started again, on site
      assert.equal(later.originalInMemory("job1"), undefined);
      const r = await later.loadOriginal("job1");
      assert.equal(r.stale, true);
      assert.equal(r.original.originalJobNo, "V-1");
      assert.equal(later.originalInMemory("job1").id, "r1");
      await assert.rejects(later.loadOriginal("job2"), /no signal/);
    });

    it("every original photo is fetched ahead, and one that fails does not stop the rest", async () => {
      await (await fresh(a)).prefetchOriginalPhotos(original());
      assert.deepEqual([...env.prefetched].sort(), ["https://server/bad.jpg", "https://server/x.jpg"]);
    });

    it("the job, its sections screen, its section screen and the summary are all connected", () => {
      const assigned = src(a, "screens/inspection/AssignedJobsScreen.tsx");
      assert.match(assigned, /baselineReportId: job\.baselineReport\?\.id,/);
      assert.match(assigned, /loadOriginal\(job\.id\)\.then\(\(\{ original \}\) => prefetchOriginalPhotos\(original\)\)/);
      assert.match(src(a, "navigation/AppNavigator.tsx"), /<Stack\.Screen name="PostDilapSection" component=\{PostDilapSectionScreen\} \/>/);
      const hub = src(a, "screens/inspection/InspectionSectionsScreen.tsx");
      assert.match(hub, /postDilapGroups\(postDilap\.original\)/);
      assert.match(hub, /navigation\.navigate\('PostDilapSection', section\.routeParams as never\)/);
      assert.match(src(a, "screens/inspection/JobInformationScreen.tsx"), /selection\.stageId \|\| draft\.getTop\(\)\.baselineReportId/);
      assert.match(src(a, "screens/inspection/ReportSummaryScreen.tsx"), /postDilapGroups\(postDilapOriginal\)/);
    });

    it("a camera photo goes straight into the form (Edit opens the editor), and an answered either/or question drops the other's *", () => {
      const leaf = src(a, "components/inspection/fieldRenderers/leafRenderers.tsx");
      const take = leaf.slice(leaf.indexOf("async function onTakePhoto"), leaf.indexOf("async function onPickFromLibrary"));
      assert.ok(take.length > 0);
      assert.doesNotMatch(take, /setAnnotating/);
      assert.match(leaf, /onPress=\{\(\) => setAnnotating\(uri\)\} accessibilityLabel="Edit photo"/);
      assert.match(src(a, "components/inspection/fieldRenderers/index.tsx"), /field=\{withGroupRequirement\(field, visible, shown\)\}/);
    });
  });
}

describe("the Android and iOS copies are the same", () => {
  for (const p of ["services/postDilap.ts", "types/postDilap.ts", "screens/inspection/PostDilapSectionScreen.tsx", "navigation/AppNavigator.tsx",
    "components/inspection/BeforeAfterPhotos.tsx", "components/inspection/PhotoViewer.tsx",
    // How photos are taken, saved, numbered, removed and put back (the InspectionDraftContext is checked in app-multiple-drafts).
    "hooks/usePhotoCapture.ts", "hooks/useSectionAnswers.ts", "services/pendingCapture.ts", "services/recoverCapture.ts", "services/photoFiles.ts", "services/photoNumbers.ts", "utils/answerPath.ts", "utils/nextSection.ts"]) {
    it(p, () => assert.equal(src("acespect-ios", p), src("acespect-mobile", p)));
  }
});
