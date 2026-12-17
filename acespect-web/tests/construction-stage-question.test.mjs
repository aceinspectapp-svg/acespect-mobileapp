// Run with: npm test
// "Is the property under construction?" on the Description form of Dilapidation House and Commercial (client request 9, Dec 2026;
// acespect-backend/src/scripts/align-dilap-construction-stage-dec2026.ts), in both phone apps, the website editor and the report:
//   Yes -> the stage shows and is required, the year is optional, the stage prints (even with a year saved);
//   No  -> the stage is hidden, the year is required, the year prints (even with a stage left over from an earlier Yes).
// An inspection from before the question prints word for word as it did, and keeps the old either/or rule.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fsPath = (p) => resolve(webRoot, p).replaceAll("\\", "/").replace(/^(?!\/)/, "/");
const server = await createServer({ root: webRoot, server: { middlewareMode: true, fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{"jsx":"react-jsx"}}' }, logLevel: "error" });
after(() => server.close());
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const web = await server.ssrLoadModule("/src/web/templateFields.ts");
const age = await server.ssrLoadModule("/src/web/constructionAge.ts");
const { SectionFieldEditor } = await server.ssrLoadModule("/src/web/components/SectionFieldEditor.tsx");
const read = (p) => JSON.parse(readFileSync(resolve(webRoot, p), "utf8"));
const snap = read("../acespect-backend/prisma/templates-snapshot.json");
const PRE = read("tests/fixtures/description-pre-construction-stage.json").sections;

const ASK = "Is the property under construction?", YEAR = "Constructed — year or decade", STAGE = "Or under construction at stage";
const isAge = (label) => [ASK, YEAR, STAGE].some((l) => label.includes(l));
const APPS = {};
for (const a of ["acespect-mobile", "acespect-ios"]) {
  APPS[a] = {
    missing: (await server.ssrLoadModule(`/@fs${fsPath(`../${a}/src/utils/missingAnswers.ts`)}`)).missingAnswers,
    types: await server.ssrLoadModule(`/@fs${fsPath(`../${a}/src/components/inspection/fieldRenderers/types.ts`)}`),
  };
}

/** What is missing, per answer set, on the new form. */
const RULES = [
  ["nothing answered", {}, [ASK, YEAR]],
  ["Yes, no stage", { underConstruction: "yes" }, [STAGE]],
  ["Yes, a year but no stage", { underConstruction: "yes", constructedYear: "1990s" }, [STAGE]],
  ["Yes with a stage", { underConstruction: "yes", underConstructionStage: "Frame" }, []],
  ["No, no year", { underConstruction: "no" }, [YEAR]],
  ["No, only a stage left over from an earlier Yes", { underConstruction: "no", underConstructionStage: "Frame" }, [YEAR]],
  ["No with a year", { underConstruction: "no", constructedYear: "1990s" }, []],
];
/** The older form: either one is enough. */
const OLD_RULES = [
  [{}, [`${YEAR} or ${STAGE}`]],
  [{ constructedYear: "1990s" }, []],
  [{ underConstructionStage: "Frame" }, []],
];

for (const pt of ["residential_house", "commercial_properties"]) {
  const profile = { inspectionType: "dilapidation", propertyType: pt };
  const now = snap.find((t) => t.inspectionType === "dilapidation" && t.propertyType === pt && t.sectionKey === "description").fields;
  const old = PRE[`dilapidation|${pt}|description`].fields;
  const text = (fields, answers) => web.flattenSectionToDraft(fields, answers, "description", profile).reportText;

  describe(`${pt}: what the form asks for`, () => {
    for (const [name, answers, want] of RULES) {
      for (const [a, { missing }] of Object.entries(APPS)) {
        it(`${a}: ${name}`, () => assert.deepEqual(missing(now, answers).map((m) => m.label).filter(isAge), want));
      }
      it(`website: ${name}`, () => {
        assert.deepEqual(web.listMissingItems(now, answers).filter(isAge), want);
        const ageOnly = now.filter((f) => isAge(f.label));
        assert.equal(web.meetsAllRequiredFields(ageOnly, answers), want.length === 0);
      });
    }
    it("the stage shows on Yes only; the scope questions always do, with the rules they had", () => {
      const stage = now.find((f) => f.key === "underConstructionStage");
      for (const { types } of [...Object.values(APPS), { types: web }]) {
        assert.equal(types.isGateSatisfied(stage, { underConstruction: "yes" }), true);
        assert.equal(types.isGateSatisfied(stage, { underConstruction: "no" }), false);
        assert.equal(types.isGateSatisfied(stage, {}), false);
      }
      // (Dec 16 2026: "specify where" became a multi-line box, for Write with AI; nothing else about it changed.)
      const scope = (fields) => fields.filter((f) => /^scope/.test(f.key)).map(({ order, ...f }) => (f.key === "scopeDetail" ? { ...f, type: "textarea" } : f));
      assert.ok(scope(now).length >= 5);
      assert.deepEqual(scope(now), scope(old));
    });
    it("the two apps' rules files are the same", () => {
      for (const f of ["utils/missingAnswers.ts", "components/inspection/fieldRenderers/types.ts", "services/templateApi.ts"]) {
        assert.equal(readFileSync(resolve(webRoot, `../acespect-mobile/src/${f}`), "utf8"), readFileSync(resolve(webRoot, `../acespect-ios/src/${f}`), "utf8"), f);
      }
    });
    it("website editor: on Yes the stage is starred and outlined and the year is not; on No only the year shows, starred", () => {
      const html = (answers) => renderToStaticMarkup(createElement(SectionFieldEditor, { fields: now.filter((f) => isAge(f.label)), scope: answers, onChange() {}, readOnly: false, showMissing: true }));
      const starred = (h, label) => h.includes(`${label}<span style="color:#dc2626"> *</span>`);
      const yes = html({ underConstruction: "yes" });
      assert.ok(starred(yes, STAGE) && yes.includes(YEAR) && !starred(yes, YEAR));
      assert.equal(yes.split("1.5px solid #dc2626").length - 1, 1);
      const no = html({ underConstruction: "no" });
      assert.ok(starred(no, YEAR) && !no.includes(STAGE));
    });
  });

  describe(`${pt}: the older form`, () => {
    for (const [answers, want] of OLD_RULES) {
      it(`a draft on the older template keeps its either/or rule: ${JSON.stringify(answers)}`, () => {
        for (const { missing } of Object.values(APPS)) assert.deepEqual(missing(old, answers).map((m) => m.label).filter(isAge), want);
        assert.deepEqual(web.listMissingItems(old, answers).filter(isAge), want);
        // The website reads it with the new form, put back to the old rules.
        assert.deepEqual(web.listMissingItems(age.withConstructionAge(now, answers, true), answers).filter(isAge), want);
      });
    }
    it("an old inspection prints word for word as it did: year, stage, both, neither", () => {
      const full = { constructionIs: pt === "residential_house" ? "double_storey_house" : ["warehouse"], streetFrontage: "north", blockSlope: "flat", foundations: "concrete_slab" };
      for (const constructedYear of [undefined, "", "1990s", "1985", "N/A"]) {
        for (const underConstructionStage of [undefined, "", "Frame", "Lock-up stage", "N/A"]) {
          for (const rest of [{}, full]) {
            const answers = { ...rest, constructedYear, underConstructionStage };
            assert.deepEqual(web.flattenSectionToDraft(now, answers, "description", profile), web.flattenSectionToDraft(old, answers, "description", profile), JSON.stringify(answers));
          }
        }
      }
    });
    it("is told apart from a new form: the stage answered, finished on the phone, or started before the form was published", () => {
      const started = { createdAt: "2026-12-01T00:00:00Z" }, published = { publishedAt: "2026-12-20T00:00:00Z" };
      assert.equal(age.startedOnOlderForm({ status: "complete" }, {}, {}), true);
      assert.equal(age.startedOnOlderForm({ status: "partial" }, started, published), true);
      assert.equal(age.startedOnOlderForm({ status: "partial" }, { createdAt: "2026-12-21T00:00:00Z" }, published), false);
      assert.equal(age.startedOnOlderForm({ status: "partial" }, {}, {}), false);
      assert.equal(age.withConstructionAge(now, { constructedYear: "1990s" }), now);
      assert.equal(age.withConstructionAge(now, { underConstruction: "no", underConstructionStage: "Frame" }, true), now);
      assert.notEqual(age.withConstructionAge(now, { underConstructionStage: "Frame" }), now);
    });
  });

  describe(`${pt}: the report`, () => {
    it("Yes prints the stage, also when a year is saved", () => {
      for (const constructedYear of [undefined, "1990s"]) {
        const t = text(now, { underConstruction: "yes", underConstructionStage: "Frame", constructedYear });
        assert.match(t, /currently under construction at frame stage/);
        assert.doesNotMatch(t, /1990|estimated to have been constructed/);
      }
    });
    it("No prints the year as today, also when a stage is saved", () => {
      for (const underConstructionStage of [undefined, "Frame"]) {
        const t = text(now, { underConstruction: "no", constructedYear: "1990s", underConstructionStage });
        assert.equal(t, text(old, { constructedYear: "1990s" }));
        assert.match(t, /constructed around the 1990s/);
      }
      assert.doesNotMatch(text(now, { underConstruction: "no", underConstructionStage: "Frame" }), /frame|under construction/i);
    });
    it("the question itself is never printed", () => {
      for (const underConstruction of ["yes", "no"]) {
        assert.equal(text(now, { underConstruction }), text(now, {}));
        assert.doesNotMatch(text(now, { underConstruction, constructedYear: "1990s", underConstructionStage: "Frame" }), /Is the property|: (Yes|No)\b/);
      }
    });
  });
}
