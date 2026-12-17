// An OLD Dilapidation / House inspection (answered before Dec 2026, with the Elevations cladding / windows & doors / eaves questions) is
// returned to the inspector, edited on the phone with the new form (which no longer asks those questions) and sent again. Those answers
// must not be lost: the phone keeps every answer it does not know, sends the section's whole answer tree, the server stores it as sent
// (acespect-backend/src/modules/inspections/oldHouseAnswersKept.test.ts), and the website still prints them (retiredFields.ts).
// Both phone apps (acespect-mobile = Android, acespect-ios) are checked.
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

const snapshot = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const elevations = snapshot.find((t) => t.inspectionType === "dilapidation" && t.propertyType === "residential_house" && t.sectionKey === "elevations").fields;
const sidesFields = elevations.find((f) => f.key === "sides").itemFields;
const HOUSE = { inspectionType: "dilapidation", propertyType: "residential_house" };
const web = await server.ssrLoadModule("/src/web/templateFields.ts");

const OLD_FRONT = {
  inScope: "yes", orientation: "east", condition: "satisfactory_with_typical_wear_and_tear",
  cladding: ["timber_is_cracked"], claddingPhotos: ["/api/v1/media/11111111-1111-4111-8111-111111111111"],
  windowsDoors: ["broken_glazing"], eaves: ["water_stains"], eavesPhotos: ["/api/v1/media/22222222-2222-4222-8222-222222222222"],
};
const OLD_KEYS = ["cladding", "claddingPhotos", "windowsDoors", "eaves", "eavesPhotos"];
const returned = {
  id: "insp-old", inspectionType: "Dilapidation", propertyType: "Residential House", jobNo: "V-1", address: "1 Test St", suburb: "Kew", client: "Acme",
  returnedAt: "2026-12-10T01:00:00.000Z", returnedBy: "Rita", reason: "Add the rear", revisions: [], date: "2026-11-01", notes: "", overallProgress: 90,
  baselineInspectionId: null, nextPhotoNumber: 3, photoCount: 2,
  sections: [{ key: "elevations", name: "Elevations", icon: "", order: 3, status: "complete", reportText: "x", fields: {}, answers: { sides: { front: OLD_FRONT } }, photos: [], damages: [] }],
};

// Every module is loaded before the first describe: the server closes once the tests have run.
const APPS = {};
for (const a of ["acespect-mobile", "acespect-ios"]) {
  APPS[a] = {
    draft: await server.ssrLoadModule(`/@fs${fsPath(`../${a}/src/utils/returnedDraft.ts`)}`),
    types: await server.ssrLoadModule(`/@fs${fsPath(`../${a}/src/components/inspection/fieldRenderers/types.ts`)}`),
  };
}

for (const [a, { draft, types }] of Object.entries(APPS)) {
  const src = (p) => readFileSync(resolve(webRoot, `../${a}/src/${p}`), "utf8");

  describe(`${a}: an old House inspection returned, edited on the phone and sent again keeps its removed Elevations answers`, () => {
    it("opening it on the phone keeps every answer, including the ones the new form does not ask", () => {
      const snap = draft.snapshotFromReturned(returned);
      for (const k of OLD_KEYS) assert.deepEqual(snap.answers.elevations.sides.front[k], OLD_FRONT[k], k);
    });

    it("hiding unanswered questions never drops an answer the form has no question for", () => {
      // Cladding, Windows / Doors and Eaves are asked on "Any damage / defects? Yes" only (Dec 15 2026): the old answers wait behind that
      // question, which the inspector must answer anyway, and show again on Yes. Nothing is removed from the saved answers meanwhile.
      const before = JSON.stringify(OLD_FRONT);
      const shown = types.withoutHiddenAnswers(sidesFields, { ...OLD_FRONT, hasDefects: "yes" });
      for (const k of OLD_KEYS) assert.deepEqual(shown[k], OLD_FRONT[k], k);
      types.withoutHiddenAnswers(sidesFields, OLD_FRONT);
      assert.equal(JSON.stringify(OLD_FRONT), before);
    });

    it("an edit changes only the answer edited: the screen and every container copy the rest of the answers", () => {
      // Each level copies the answers as they are at that moment and changes one key (withAnswer). Run for real in acespect-*/tests/sections.test.mjs.
      assert.match(src("screens/inspection/DynamicSectionScreen.tsx"), /change\(\(prev\) => \{\s+const next = \{ \.\.\.prev, \[key\]: applyChange\(prev\[key\], value\) \};/);
      assert.match(src("components/inspection/fieldRenderers/index.tsx"), /return \{ \.\.\.tree, \[key\]: applyChange\(tree\[key\], change\) \};/);
      // ... and the tab's scope is the stored instance itself, not a copy filtered by the form.
      assert.match(src("components/inspection/fieldRenderers/index.tsx"), /const instScope = record\[inst\.key\] \?\? \{\};/);
    });

    it("what is sent is the section's whole answer tree, unfiltered (background save and the final submit)", () => {
      // The draft (open or not) is turned into what is sent in one place, with each section's answer tree as it is.
      assert.match(src("context/InspectionDraftContext.tsx"), /buildPayloadFromSnapshot\(snapshotNow\(\), resolve\)/);
      assert.match(src("services/draftPayload.ts"), /answers: snapshot\.answers\?\.\[s\.key\] as Record<string, unknown> \| undefined,/);
      // The background save's text-first copy only swaps (or leaves out, until sent) photo files; every key is kept.
      assert.match(src("services/liveSync.ts"), /Object\.fromEntries\(Object\.entries\(v as Record<string, unknown>\)\.map\(\(\[k, x\]\) => \[k, mapPhotos\(x, f\)\]\)\)/);
      // Photos are swapped for their server links in a deep copy; no key is removed.
      assert.match(src("services/syncManager.ts"), /const copy = JSON\.parse\(JSON\.stringify\(section\)\) as T;/);
    });
  });
}

describe("the website, after the phone sent it again", () => {
  it("still prints the removed Elevations answers with the current template", () => {
    const after = { sides: { front: { ...OLD_FRONT, notes: "Rear checked" } } };
    const text = web.flattenSectionToDraft(elevations, after, "elevations", HOUSE).reportText;
    assert.ok(text.includes("The timber cladding is cracked."), text);
    assert.ok(text.includes("There is broken glazing."), text);
    assert.ok(/water stains to the eaves/i.test(text), text);
  });
});
