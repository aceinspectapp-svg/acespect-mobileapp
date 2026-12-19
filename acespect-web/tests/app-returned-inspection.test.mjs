// The phone apps' "Returned to you": an inspection the reviewer sent back is downloaded and becomes the inspection in progress. The Android
// app (acespect-mobile) and the iOS app (acespect-ios) are two copies of the same Expo app, so every case runs against both.
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fsPath = (p) => resolve(webRoot, p).replaceAll("\\", "/").replace(/^(?!\/)/, "/");
const server = await createServer({ root: webRoot, server: { middlewareMode: true, fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{}}' }, optimizeDeps: { noDiscovery: true, entries: [] }, logLevel: "error" });
after(() => server.close());

const APPS = ["acespect-mobile", "acespect-ios"];
const app = {};
for (const a of APPS) {
  app[a] = {
    draft: await server.ssrLoadModule(`/@fs${fsPath(`../${a}/src/utils/returnedDraft.ts`)}`),
    // With LF line ends, as git stores the files: a Windows checkout has CRLF (core.autocrlf), and the patterns below match "\n".
    src: (p) => readFileSync(resolve(webRoot, `../${a}/src/${p}`), "utf8").replace(/\r\n/g, "\n"),
  };
}

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const signed = (id) => `/api/v1/media/${id}?e=1999999999&s=abcDEF_-1`;
const returned = (over = {}) => ({
  id: "insp-1", inspectionType: "Dilapidation", propertyType: "Residential House", jobNo: "V-100", address: "1 Test St", suburb: "Kew", client: "Acme",
  returnedAt: "2026-12-04T01:00:00.000Z", returnedBy: "Rita Reviewer", reason: "Retake the driveway photos",
  revisions: [{ key: "driveway", name: "Driveway", comment: "Photo 12 is blurry" }],
  date: "2026-12-01", notes: "", overallProgress: 80, baselineInspectionId: null, nextPhotoNumber: 13, photoCount: 2,
  sections: [
    { key: "job-info", name: "Job Information", icon: "", order: 0, status: "complete", reportText: "", fields: {}, answers: { jobNumber: "V-100", clientName: "Acme" }, photos: [], damages: [] },
    { key: "driveway", name: "Driveway", icon: "car", order: 1, status: "complete", reportText: "Driveway text", fields: { a: 1 },
      answers: { photos: [signed(P1)], areas: [{ name: "Left", photos: [signed(P2), signed(P1)] }] }, photos: [signed(P1), signed(P2)],
      damages: [{ type: "Crack", location: "Left", direction: "", widthMm: 1, lengthMm: 2, notes: "", photos: [signed(P2)] }] },
  ],
  ...over,
});

for (const a of APPS) {
  const { draft, src } = app[a];
  describe(`${a}: opening a returned inspection`, () => {
    it("finds every photo once, wherever it is (answers, photo lists, damages)", () => {
      const found = draft.photosOf(returned());
      assert.deepEqual([...found.keys()].sort(), [P1, P2]);
      assert.equal(found.get(P1).sectionKey, "driveway");
      assert.equal(found.get(P1).link, signed(P1), "downloaded from the signed link");
    });

    it("points every photo at its local file; links without a local file are left alone", () => {
      const local = new Map([[P1, "file:///docs/inspection-photos/returned-1.jpg"]]);
      const out = draft.withLocalPhotos(returned(), local);
      const d = out.sections[1];
      assert.deepEqual(d.answers.photos, ["file:///docs/inspection-photos/returned-1.jpg"]);
      assert.deepEqual(d.answers.areas[0].photos, [signed(P2), "file:///docs/inspection-photos/returned-1.jpg"]);
      assert.deepEqual(d.photos, ["file:///docs/inspection-photos/returned-1.jpg", signed(P2)]);
      assert.equal(d.reportText, "Driveway text", "text is untouched");
    });

    it("becomes a draft under the server's own id, with the reason, and new photos numbered after the last one", () => {
      const s = draft.snapshotFromReturned(returned());
      assert.equal(s.top.draftId, "insp-1", "saves and the submit complete the same server record");
      assert.equal(s.top.assignmentId, undefined);
      assert.equal(s.top.inspectionTypeId, "dilapidation");
      assert.equal(s.top.propertyTypeId, "residential_house");
      assert.equal(s.top.jobNo, "V-100");
      assert.deepEqual(s.top.returned, { reason: "Retake the driveway photos", returnedAt: "2026-12-04T01:00:00.000Z", returnedBy: "Rita Reviewer", revisions: [{ key: "driveway", name: "Driveway", comment: "Photo 12 is blurry" }] });
      assert.deepEqual(Object.keys(s.sections), ["job-info", "driveway"]);
      assert.equal(s.sections.driveway.status, "complete");
      assert.equal(s.sections.driveway.damages[0].type, "Crack");
      assert.deepEqual(s.answers["job-info"], { jobNumber: "V-100", clientName: "Acme" });
      assert.equal(s.photoSeq, 12, "the next photo taken is number 13");
      assert.deepEqual(s.templates, {});
    });

    it("a Post-Dilapidation job keeps its baseline (read through its own id); a Construction Stage one keeps its stage", () => {
      const post = draft.snapshotFromReturned(returned({ baselineInspectionId: "base-1" }));
      assert.equal(post.top.baselineInspectionId, "base-1");
      assert.equal(post.top.assignmentId, "insp-1");
      const stageInsp = returned({ inspectionType: "Construction Stage", sections: [{ key: "job-info", name: "Job Information", icon: "", order: 0, status: "complete", reportText: "", fields: {}, answers: { constructionStage: "pre_pour" }, photos: [], damages: [] }] });
      const st = draft.snapshotFromReturned(stageInsp);
      assert.equal(st.top.inspectionTypeId, "construction_stage");
      assert.equal(st.top.stageId, "pre_pour");
      assert.ok(st.top.stage);
    });

    it("downloads photos, remembers them as already uploaded, and refuses to open with any photo missing", () => {
      const svc = src("services/returnedInspection.ts");
      assert.match(svc, /File\.downloadFileAsync\(mediaUri\(link\), dest\)/);
      assert.match(svc, /new Directory\(Paths\.document, PHOTO_DIR\)/);
      assert.match(svc, /url: `\/api\/v1\/media\/\$\{photoId\}`/, "remembered under the plain (unsigned) link");
      assert.match(svc, /if \(failed > 0\)[\s\S]*throw new PhotoDownloadFailed/);
      assert.match(svc, /rememberUploadedPhotos\(entries\)/);
      assert.match(src("services/syncManager.ts"), /export function rememberUploadedPhotos[\s\S]*photoCache\.set\(e\.uri, e\.url\)/);
    });

    it("the list, its banner, the reason on the sections screen, and an unfinished inspection kept (never overwritten, never blocking)", () => {
      const screen = src("screens/inspection/ReturnedInspectionsScreen.tsx");
      assert.match(screen, /getReturnedInspections\(\)/);
      assert.match(screen, /if \(draft\.getTop\(\)\.draftId === item\.id\)/, "the open one is carried on, not downloaded again");
      assert.match(screen, /if \(onPhone\) \{\n\s*goToSections\(onPhone\);/, "one already on the phone is reopened from its own copy");
      // Another unfinished inspection no longer blocks (tests/app-multiple-drafts.test.mjs): it stays on the list of unfinished inspections.
      assert.doesNotMatch(screen, /Finish the inspection in progress first/);
      assert.match(src("navigation/AppNavigator.tsx"), /name="ReturnedInspections" component=\{ReturnedInspectionsScreen\}/);
      assert.match(src("screens/inspection/SelectInspectionTypeScreen.tsx"), /returned for changes — tap to open[\s\S]*|navigate\('ReturnedInspections'\)/);
      assert.match(src("screens/inspection/InspectionSectionsScreen.tsx"), /testID="returned-reason"[\s\S]*returned\.reason/);
      assert.match(src("services/inspectionApi.ts"), /'\/inspections\/returned'[\s\S]*`\/inspections\/\$\{id\}\/returned-edit`/);
    });
  });
}

it("the two apps carry the same returned-inspection code", () => {
  for (const f of ["services/returnedInspection.ts", "utils/returnedDraft.ts", "screens/inspection/ReturnedInspectionsScreen.tsx"]) {
    assert.equal(app["acespect-ios"].src(f), app["acespect-mobile"].src(f), f);
  }
});
