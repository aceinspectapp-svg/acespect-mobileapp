// The phone apps keep any number of unfinished inspections (services/drafts.ts): start a new one without discarding the one in progress,
// resume any, discard one with its own photos only, and the single draft of earlier versions is moved into the list with nothing lost.
// The Android app (acespect-mobile) and the iOS app (acespect-ios) are two copies of the same Expo app, so every case runs against both.
// Phone storage, files and the server are stand-ins kept in memory (tests/fixtures/app-stubs).
// Run with: npm test
import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fsPath = (p) => resolve(webRoot, p).replaceAll("\\", "/").replace(/^(?!\/)/, "/");

// ── Stand-ins, shared through globalThis so each test can set them up ──
const env = (globalThis.__draftsTest = { store: new Map(), files: new Map(), posts: [], answer: () => ({ data: { discarded: true } }), free: 50e9 });
const stub = (f) => resolve(webRoot, "tests/fixtures/app-stubs", f);
const alias = [
  { find: /^@react-native-async-storage\/async-storage$/, replacement: stub("async-storage.mjs") },
  { find: /^expo-file-system$/, replacement: stub("expo-file-system.mjs") },
  { find: /^\.\/apiClient$/, replacement: stub("apiClient.mjs") },
  { find: /^\.\/auditEvents$/, replacement: stub("auditEvents.mjs") },
];
const server = await createServer({ root: webRoot, resolve: { alias }, server: { middlewareMode: true, fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{}}' }, optimizeDeps: { noDiscovery: true, entries: [] }, logLevel: "error" });
after(() => server.close());

const APPS = ["acespect-mobile", "acespect-ios"];
// With LF line ends, as git stores the files: a Windows checkout has CRLF (core.autocrlf), and the patterns below match "\n".
const src = (a, p) => readFileSync(resolve(webRoot, `../${a}/src/${p}`), "utf8").replace(/\r\n/g, "\n");
// A fresh copy of the module per test: its "moved already" and "sending" flags start over, like a new app start.
let n = 0;
const fresh = (a) => server.ssrLoadModule(`/@fs${fsPath(`../${a}/src/services/drafts.ts`)}?t=${++n}`);

const LEGACY = "offline:draft:current";
const INDEX = "offline:drafts:index:v1";
const ACTIVE = "offline:drafts:active:v1";
const DISCARDS = "offline:drafts:discards:v1";
const QUEUE = "offline:sync:queue";
const key = (id) => `offline:draft:v2:${id}`;
const photo = (name) => `file:///docs/inspection-photos/${name}.jpg`;

function snapshot(id, { job = `V-${id}`, photos = [], type = "Dilapidation", top = {} } = {}) {
  return {
    top: { inspectionType: type, propertyType: "Residential House", draftId: id, ...top },
    sections: { driveway: { key: "driveway", name: "Driveway", order: 1, photos } },
    photos: photos.length ? { "driveway:photos": photos } : {},
    answers: { "job-info": { jobNumber: job, inspectionAddress: `${id} Test St` }, driveway: { condition: "good", photos } },
    templates: { "dilapidation:residential_house:driveway": { version: 7 } },
    photoNumbers: Object.fromEntries(photos.map((p, i) => [p, i + 1])),
    photoSeq: photos.length,
  };
}
const read = (k) => JSON.parse(env.store.get(k));

beforeEach(() => {
  env.store.clear();
  env.files.clear();
  env.posts.length = 0;
  env.answer = () => ({ data: { discarded: true } });
  env.failWrite = null;
  env.free = 50e9;
});

for (const a of APPS) {
  describe(`${a}: moving the single draft of earlier versions into the list`, () => {
    it("moves it with nothing lost: answers, photos, template versions and photo numbers, then removes the old key", async () => {
      const old = snapshot("A", { photos: [photo("a1"), photo("a2")] });
      env.store.set(LEGACY, JSON.stringify(old));
      const d = await fresh(a);
      const list = await d.listDrafts();
      assert.equal(list.length, 1);
      assert.equal(list[0].draftId, "A");
      assert.equal(list[0].jobNo, "V-A");
      assert.equal(list[0].address, "A Test St");
      assert.equal(list[0].photoCount, 2);
      assert.deepEqual(await d.loadDraft("A"), old, "exactly the same draft");
      assert.equal(env.store.get(ACTIVE), "A", "it was the one in progress");
      assert.equal(env.store.has(LEGACY), false);
    });

    it("is safe to run again, and never replaces a newer copy if the last start stopped part-way", async () => {
      const old = snapshot("A", { job: "OLD" });
      const newer = snapshot("A", { job: "NEWER" });
      env.store.set(LEGACY, JSON.stringify(old));
      env.store.set(key("A"), JSON.stringify(newer)); // copied last time, then the app was killed before the old key went
      const d = await fresh(a);
      await d.migrateDrafts();
      await d.migrateDrafts();
      assert.equal((await d.loadDraft("A")).answers["job-info"].jobNumber, "NEWER");
      assert.equal((await d.listDrafts()).length, 1, "listed once");
      assert.equal(env.store.has(LEGACY), false);
    });

    it("keeps the old key when the copy could not be written, and finishes on the next start", async () => {
      env.store.set(LEGACY, JSON.stringify(snapshot("A")));
      env.failWrite = (k) => k === key("A");
      await (await fresh(a)).migrateDrafts();
      assert.equal(env.store.has(LEGACY), true, "nothing lost");
      env.failWrite = null;
      const d = await fresh(a);
      assert.equal((await d.listDrafts()).length, 1);
      assert.equal(env.store.has(LEGACY), false);
    });

    it("leaves an unreadable old draft exactly where it is", async () => {
      env.store.set(LEGACY, "{not json");
      const d = await fresh(a);
      assert.deepEqual(await d.listDrafts(), []);
      assert.equal(env.store.get(LEGACY), "{not json");
    });
  });

  describe(`${a}: several unfinished inspections`, () => {
    it("keeps each draft's own answers, photos, template versions and photo numbers apart", async () => {
      const d = await fresh(a);
      const A = snapshot("A", { photos: [photo("a1")] });
      const B = snapshot("B", { photos: [photo("b1"), photo("b2")], type: "Pre-Purchase" });
      await d.saveDraft(A);
      await d.saveDraft(B);
      assert.deepEqual(await d.loadDraft("A"), A);
      assert.deepEqual(await d.loadDraft("B"), B);
      assert.deepEqual([...d.localPhotoFiles(await d.loadDraft("A"))], [photo("a1")], "no photo of B in A");
      const list = await d.listDrafts();
      assert.deepEqual(list.map((e) => [e.draftId, e.jobNo, e.inspectionType, e.photoCount]).sort(), [["A", "V-A", "Dilapidation", 1], ["B", "V-B", "Pre-Purchase", 2]]);
      assert.ok(list.every((e) => !Number.isNaN(Date.parse(e.updatedAt))), "last edited is a time");
    });

    it("lists the most recently edited first, and saving again updates the line instead of adding one", async () => {
      const d = await fresh(a);
      await d.saveDraft(snapshot("A"));
      await new Promise((r) => setTimeout(r, 5));
      await d.saveDraft(snapshot("B"));
      await new Promise((r) => setTimeout(r, 5));
      await d.saveDraft(snapshot("A", { job: "V-A2" }));
      const list = await d.listDrafts();
      assert.deepEqual(list.map((e) => e.draftId), ["A", "B"]);
      assert.equal(list[0].jobNo, "V-A2");
    });

    it("does not list an untouched new draft", async () => {
      const d = await fresh(a);
      await d.saveDraft({ top: { inspectionType: "Dilapidation", propertyType: "Residential House", draftId: "E" }, sections: {}, photos: {}, answers: {}, templates: {} });
      assert.deepEqual(await d.listDrafts(), []);
    });

    it("quick saves of two drafts never write over each other's line in the list", async () => {
      const d = await fresh(a);
      await Promise.all(["A", "B", "C", "D"].map((id) => d.saveDraft(snapshot(id))));
      assert.deepEqual((await d.listDrafts()).map((e) => e.draftId).sort(), ["A", "B", "C", "D"]);
    });

    it("a submitted draft leaves the list but keeps its photo files (its upload still needs them)", async () => {
      const d = await fresh(a);
      env.files.set(photo("b1"), 100);
      await d.saveDraft(snapshot("B", { photos: [photo("b1")] }));
      const r = await d.removeDraft("B", { deletePhotos: false });
      assert.equal(r.deletedPhotos, 0);
      assert.equal(env.files.has(photo("b1")), true);
      assert.deepEqual(await d.listDrafts(), []);
      assert.equal(env.store.has(key("B")), false);
    });

    it("discarding deletes only the photo files no other draft and no waiting upload uses", async () => {
      const d = await fresh(a);
      for (const p of ["a1", "shared", "queued", "b1"]) env.files.set(photo(p), 1000);
      await d.saveDraft(snapshot("A", { photos: [photo("a1"), photo("shared"), photo("queued")] }));
      await d.saveDraft(snapshot("B", { photos: [photo("b1"), photo("shared")] }));
      env.store.set(QUEUE, JSON.stringify([{ id: "Q", payload: { sections: [{ photos: [photo("queued")] }] } }]));
      const r = await d.removeDraft("A", { deletePhotos: true });
      assert.equal(r.deletedPhotos, 1);
      assert.equal(env.files.has(photo("a1")), false, "A's own photo is deleted");
      assert.equal(env.files.has(photo("shared")), true, "B still uses it");
      assert.equal(env.files.has(photo("queued")), true, "a waiting upload still uses it");
      assert.equal(env.files.has(photo("b1")), true);
      assert.deepEqual((await d.listDrafts()).map((e) => e.draftId), ["B"]);
      assert.deepEqual(await d.loadDraft("B"), snapshot("B", { photos: [photo("b1"), photo("shared")] }), "B untouched");
    });

    it("finds a photo again after an app update moved the app's folder (iOS), for the space total and for a discard", async () => {
      const d = await fresh(a);
      const old = "file:///var/mobile/Containers/Data/Application/11111111-1111-1111-1111-111111111111/Documents/inspection-photos/x.jpg";
      const now = "file:///var/mobile/Containers/Data/Application/22222222-2222-2222-2222-222222222222/Documents/inspection-photos/x.jpg";
      env.files.set(now, 4096);
      await d.saveDraft(snapshot("A", { photos: [old] }));
      const s = await d.draftSpace();
      assert.equal(s.photoCount, 1);
      assert.equal(s.draftBytes, 4096);
      assert.equal((await d.removeDraft("A", { deletePhotos: true })).deletedPhotos, 1);
      assert.equal(env.files.has(now), false);
    });

    it("shows the photo space the drafts use, and warns when the phone is low on space or the drafts hold many photos", async () => {
      const d = await fresh(a);
      env.files.set(photo("a1"), 3 * 1024 * 1024);
      env.files.set(photo("b1"), 2 * 1024 * 1024);
      await d.saveDraft(snapshot("A", { photos: [photo("a1")] }));
      await d.saveDraft(snapshot("B", { photos: [photo("b1")] }));
      let s = await d.draftSpace();
      assert.equal(s.photoCount, 2);
      assert.equal(s.draftBytes, 5 * 1024 * 1024);
      assert.equal(d.formatBytes(s.draftBytes), "5 MB");
      assert.equal(s.lowStorage, false);
      assert.equal(s.manyPhotos, false);
      await d.saveDraft(snapshot("C", { photos: [photo("gone")] })); // its file is no longer on the phone
      assert.equal((await d.draftSpace()).photoCount, 2, "only files still on the phone are counted");
      env.free = 500 * 1024 * 1024;
      s = await d.draftSpace();
      assert.equal(s.lowStorage, true);
      env.files.set(photo("a1"), 2 * 1024 * 1024 * 1024);
      s = await d.draftSpace();
      assert.equal(s.manyPhotos, true);
    });
  });

  describe(`${a}: telling the server about a discard`, () => {
    it("only an inspection started on this phone has its server copy removed", async () => {
      const d = await fresh(a);
      assert.equal(d.startedOnPhone(snapshot("A")), true);
      assert.equal(d.startedOnPhone(snapshot("A", { top: { returned: { reason: "x", returnedAt: "", returnedBy: null, revisions: [] } } })), false);
      assert.equal(d.startedOnPhone(snapshot("A", { top: { assignmentId: "job-1" } })), false);
      assert.equal(d.startedOnPhone(snapshot("A", { top: { baselineInspectionId: "base-1" } })), false);
      assert.equal(d.startedOnPhone(null), false);
    });

    it("waits offline and is sent once back online; 200, 404, 403 and 409 all finish it, so a retry never repeats forever", async () => {
      const d = await fresh(a);
      for (const id of ["ok", "gone", "theirs", "kept", "ok"]) await d.queueServerDiscard(id);
      assert.deepEqual(await d.pendingServerDiscards(), ["ok", "gone", "theirs", "kept"], "queued once each");
      // Offline: nothing answers.
      env.answer = () => { throw Object.assign(new Error("Network Error"), {}); };
      await d.processServerDiscards();
      assert.deepEqual(await d.pendingServerDiscards(), ["ok", "gone", "theirs", "kept"], "still waiting");
      assert.equal(read(DISCARDS)[0].attempts, 1);
      // Back online.
      const status = { gone: 404, theirs: 403, kept: 409 };
      env.answer = (url) => {
        const id = decodeURIComponent(url.split("/")[2]);
        if (status[id]) throw Object.assign(new Error("refused"), { response: { status: status[id], data: { error: { code: "REVIEW_ACTIVITY", message: "kept" } } } });
        return { data: { discarded: true } };
      };
      env.posts.length = 0;
      await d.processServerDiscards();
      assert.deepEqual(env.posts.sort(), ["/inspections/gone/discard", "/inspections/kept/discard", "/inspections/ok/discard", "/inspections/theirs/discard"]);
      assert.deepEqual(await d.pendingServerDiscards(), []);
    });

    it("a server error (500) keeps it for the next try", async () => {
      const d = await fresh(a);
      await d.queueServerDiscard("x");
      env.answer = () => { throw Object.assign(new Error("boom"), { response: { status: 500 } }); };
      await d.processServerDiscards();
      assert.deepEqual(await d.pendingServerDiscards(), ["x"]);
    });
  });

  describe(`${a}: the screens`, () => {
    const ctx = src(a, "context/InspectionDraftContext.tsx");
    it("starting a new inspection keeps the one in progress; there is no 'Discard & Start New' any more", () => {
      const sel = src(a, "screens/inspection/SelectInspectionTypeScreen.tsx");
      assert.doesNotMatch(sel, /Discard & Start New/);
      assert.match(sel, /draft\.startNew\(\)/);
      assert.match(sel, /<UnfinishedInspections onResume=\{onResumeDraft\} \/>/);
      assert.match(ctx, /const startNew = useCallback\(\(\) => \{\n\s*void persistNow\(\);/, "saved before the form is cleared");
      assert.doesNotMatch(ctx, /clearDraftSnapshot|reset: \(\) => void/, "nothing clears every draft any more");
    });

    it("switching drafts saves the open one first and carries nothing over (photo numbers, background saving, photo backup)", () => {
      const hyd = ctx.slice(ctx.indexOf("const hydrateFromSnapshot = useCallback"), ctx.indexOf("const getActiveTemplate"));
      assert.match(hyd, /if \(topRef\.current\.draftId === snapshot\.top\.draftId\) \{\n\s*void persistNow\(\);\n\s*return;/, "the open one keeps its newest copy in memory");
      assert.match(hyd, /void persistNow\(\);\n\s*fresh\(\);\n(\s*\/\/.*\n)*\s*topRef\.current = snapshot\.top\.ownerId/, "saved, then cleared, then the chosen one opened");
      const freshBody = ctx.slice(ctx.indexOf("const fresh = useCallback"), ctx.indexOf("const startNew"));
      for (const call of ["resetPhotoNumbers()", "resetLiveSync()", "resetPhotoBackup()"]) assert.ok(freshBody.includes(call), call);
      const live = src(a, "services/liveSync.ts");
      // The background save keeps a list per draft and reads each draft's own copy, so switching drafts drops nothing and mixes nothing.
      assert.match(live, /const pending: Record<string, string\[\]> = \{\};/);
      assert.match(live, /api\.put\(`\/inspections\/\$\{rowOf\(snap\)\}\/sync`/, "each save goes to its own draft's row");
      assert.match(live, /if \(!\(d in pending\)\) break; \/\/ discarded while it was on its way/, "nothing more is sent for a draft discarded meanwhile");
    });

    it("a discard waits for the background saving to stop before asking the server, and only for drafts started on the phone", () => {
      const body = ctx.slice(ctx.indexOf("const discard = useCallback"), ctx.indexOf("const hydrateFromSnapshot"));
      assert.ok(body.indexOf("await liveSyncIdle()") < body.indexOf("queueServerDiscard"), "after the saver stopped");
      // ...and not for an older copy than the server's (carried on on another device): only the phone's copy goes.
      assert.match(body, /if \(startedOnPhone\(snapshot\) && !held\) \{/);
    });

    it("a returned inspection no longer blocks while another is unfinished", () => {
      const ret = src(a, "screens/inspection/ReturnedInspectionsScreen.tsx");
      assert.doesNotMatch(ret, /Finish the inspection in progress first/);
      assert.doesNotMatch(ret, /draft\.reset\(\)/);
      assert.match(ret, /loadDraft\(item\.id\)/, "opened again from the phone's own copy when it is there");
    });

    it("after submitting, the draft leaves the list (its photos stay for the upload)", () => {
      const sum = src(a, "screens/inspection/ReportSummaryScreen.tsx");
      assert.doesNotMatch(sum, /draft\.reset\(\)/);
      assert.equal(sum.match(/draft\.finishCurrent\(\)/g)?.length, 3);
      assert.match(ctx, /removeDraft\(id, \{ deletePhotos: false \}\)/);
    });

    it("the old draft is moved and offline discards are sent at app start and when the connection comes back", () => {
      const sync = src(a, "services/syncManager.ts");
      assert.match(sync, /await migrateDrafts\(\);\n\s*await loadPhotoCache\(\);/);
      assert.match(sync, /notify\(\);\n\s*void processQueue\(\);\n\s*void processServerDiscards\(\);/, "at app start");
      assert.match(sync, /connectionBack = \(\) => \{ void processQueue\(\); void processServerDiscards\(\);/, "when the connection comes back");
    });

    it("an 'Obscured by' / observations list never blocks a section (Android now matches iOS)", () => {
      assert.match(src(a, "components/inspection/fieldRenderers/types.ts"), /export function isNothingValid/);
      // One list decides it for the red marks and the completeness check alike. Run for real in acespect-*/tests/missing.test.mjs.
      assert.match(src(a, "utils/missingAnswers.ts"), /const needed = !!field\.required && !isNothingValid\(field\);/);
      assert.match(src(a, "components/inspection/fieldRenderers/index.tsx"), /missing=\{is\(\[\.\.\.path, field\.key\]\)\}/);
      assert.match(src(a, "utils/flattenSectionToDraft.ts"), /return !missingAnswers\(templateFields, answers\)\.some/);
    });
  });
}

describe("both apps behave the same", () => {
  for (const p of ["services/drafts.ts", "utils/missingAnswers.ts", "utils/flattenSectionToDraft.ts", "components/inspection/fieldRenderers/missing.tsx", "components/inspection/UnfinishedInspections.tsx", "context/InspectionDraftContext.tsx", "services/liveSync.ts", "screens/inspection/ReturnedInspectionsScreen.tsx", "screens/inspection/AssignedJobsScreen.tsx", "screens/inspection/ReportSummaryScreen.tsx"]) {
    it(`${p} is identical in Android and iOS`, () => {
      assert.equal(src("acespect-mobile", p), src("acespect-ios", p));
    });
  }
});
