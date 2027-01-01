// Construction Stage: Previous stage details (December 2026). The office uploads the previous stage's final report and the client's issues;
// the inspector answers each item ("Still there?" Yes / No and a note; each client point's status) and the report prints them as the
// office reports do (src/web/previousStage/logic.ts):
//   - "Items identified at previous inspection" / "Notes from previous inspection" bars, the source line "… Updates in bold.", then each
//     item word for word followed by the inspector's update in bold; with no note: Yes -> "No change.", No -> "Checked and okay.";
//   - Client Queries: each point plus its status (and note) in bold;
//   - an inspection without loaded items prints word for word as before; the section's own questions are not required while items show.
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { createElement } = await import(pathToFileURL(resolve(webRoot, "node_modules/react/index.js")).href);
const { renderToStaticMarkup } = await import(pathToFileURL(resolve(webRoot, "node_modules/react-dom/server.node.js")).href);
const { buildConstructionReport } = await server.ssrLoadModule("/src/web/construction/reportModel.ts");
const { ConstructionReportBody } = await server.ssrLoadModule("/src/web/construction/ConstructionReport.tsx");
const { flattenSectionToDraft, meetsAllRequiredFields } = await server.ssrLoadModule("/src/web/templateFields.ts");
const L = await server.ssrLoadModule("/src/web/previousStage/logic.ts");

const latest = new Map();
for (const t of JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"))) {
  const k = `${t.inspectionType}|${t.propertyType}|${t.sectionKey}`;
  if (!latest.has(k) || latest.get(k).version < t.version) latest.set(k, t);
}
const HEADER = { reportDate: "1 Nov 2026", clientName: "C", yourReference: "", ourReference: "R", property: "P", inspectionDate: "1 Nov 2026", weather: "Fine", inspector: "I", inspectorRegistration: "", purpose: "" };
const INSP = { id: "i", jobNo: "R", address: "", suburb: "", client: "C", inspectorId: "u", reviewerId: null, date: "", submittedAt: null, type: "Construction Stage", propertyType: "x", status: "submitted", overallProgress: 0, sections: [], notes: "", photoArchiveUrl: null };

// The screenshot's items and notes (shortened wording), with the inspector's answers that give its bold updates.
const ITEMS = [
  { id: "d1", text: "Slab edge set down at the garage door is not to plan. Builder to check.", from: "report", still: "yes", note: "Appears to be okay. To be reassessed post Registered Building Surveyor frame stage inspection." },
  { id: "d2", text: "Termite collar not fitted to the waste pipe. Please refer to Photographs 3 and 4.", from: "report", still: "no", note: "" },
  { id: "d3", text: "Honeycombing to the slab edge at the rear.", from: "report", still: "yes", note: "" },
  { id: "d4", text: "Edge rebate not formed to the alfresco.", from: "carried", still: "yes", note: "No Change. Refer report above." },
  { id: "d5", text: "Debris in the cavity.", from: "report", still: "no", note: "appears to be okay" },
];
const NOTES = [
  { id: "n1", text: "This item subject to checking by the Registered Building Surveyor.", from: "report", still: "yes", note: "" },
  { id: "n2", text: "Set down is to showers only.", from: "report", still: "yes", note: "Builder to check set downs to the laundry." },
];
const REPORT = {
  id: "r1", version: 1, target: "framework",
  source: { ref: "V2xxxxx", stage: "Slab Down", dateText: "19 October 2026", address: "1 Test St" },
  defects: ITEMS.map(({ still, note, ...i }) => ({ ...i, kind: "defect", photoRefs: [], photos: [] })),
  notes: NOTES.map(({ still, note, ...i }) => ({ ...i, kind: "note", photoRefs: [], photos: [] })),
  clientIssues: [{ id: "c1", text: "the garage slab looks uneven" }, { id: "c2", text: "Crack in the porch" }, { id: "c3", text: "Water pooling at the rear" }, { id: "c4", text: "Roof sarking torn" }],
};
const answered = () => {
  let a = L.withReport("fr_previous_defects", {}, REPORT).answers;
  for (const i of [...ITEMS, ...NOTES]) { a[`prev_${i.id}_still`] = i.still; if (i.note) a[`prev_${i.id}_note`] = i.note; }
  return a;
};
const clientAnswered = () => ({
  ...L.withReport("fr_client_issues", {}, REPORT).answers,
  client_c1_status: "refer_defect", client_c1_where: "3",
  client_c2_status: "not_defect",
  client_c3_status: "rectified", client_c3_note: "Downpipe now connected",
  client_c4_status: "not_inspected", client_c4_reason: "no safe access to the roof",
});

function stageReport(prop, stage, own) {
  const keys = [...latest.keys()].filter((k) => k.startsWith(`construction_stage|${prop}|${stage}_`)).map((k) => k.split("|")[2]);
  const sections = keys.map((key) => {
    const f = latest.get(`construction_stage|${prop}|${key}`).fields;
    const a = own[key] ?? {};
    const d = flattenSectionToDraft(f, a, key, { inspectionType: "construction_stage", propertyType: prop });
    return { key, name: latest.get(`construction_stage|${prop}|${key}`).name, fields: f, answers: a, approved: true, reportText: d.reportText, damages: d.damages };
  });
  const model = buildConstructionReport(sections, null, { apartment: prop === "apartment" });
  return renderToStaticMarkup(createElement(ConstructionReportBody, { inspection: INSP, model, header: HEADER }));
}
const text = (html) => html.replace(/<strong>/g, "**").replace(/<\/strong>/g, "**").replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("Previous stage details: wording", () => {
  it("defaults live in one place: Yes -> No change., No -> Checked and okay.; the note wins", () => {
    assert.deepEqual(L.UPDATE_DEFAULTS, { yes: "No change.", no: "Checked and okay." });
    assert.equal(L.updateText("yes", ""), "No change.");
    assert.equal(L.updateText("no", ""), "Checked and okay.");
    assert.equal(L.updateText("yes", "appears to be okay"), "Appears to be okay.");
    assert.equal(L.updateText(undefined, ""), "");
  });
  it("source line as the screenshot prints it", () => {
    assert.equal(L.sourceLine(REPORT.source), "Houspect Report V2xxxxx Slab Down, dated 19 October 2026.");
    assert.equal(L.sourceLine({ ref: "V1" }), "Houspect Report V1.");
  });
  it("client statuses", () => {
    assert.equal(L.clientUpdateText("refer_defect", "3", "", ""), "Refer to Defect No 3.");
    assert.equal(L.clientUpdateText("refer_defect", "Defect No. 4 at the garage", "", ""), "Refer to Defect No 4 at the garage.");
    assert.equal(L.clientUpdateText("refer_defect", "", "", ""), "Refer to the identified defects.");
    assert.equal(L.clientUpdateText("not_defect", "", "", ""), "Checked and not a defect.");
    assert.equal(L.clientUpdateText("rectified", "", "", "downpipe now connected"), "Rectified and no longer an issue. Downpipe now connected.");
    assert.equal(L.clientUpdateText("not_inspected", "", "due to no access.", ""), "Could not inspect due to no access.");
    assert.equal(L.clientUpdateText("", "", "", "x"), "X.");
  });
});

describe("Previous stage details: what the inspector answers", () => {
  it("the items replace the section's own questions, which are no longer required", () => {
    const a = L.withReport("fr_previous_defects", {}, REPORT).answers;
    const f = L.fieldsFor("fr_previous_defects", a);
    assert.equal(f.filter((x) => x.type === "yesno").length, 7);
    assert.ok(f.filter((x) => x.type === "yesno").every((x) => x.required));
    assert.equal(f.filter((x) => x.type === "textarea").length, 7);
    assert.deepEqual(f.filter((x) => x.reference?.kind === "heading").map((x) => x.label), ["Items identified at previous inspection", "Notes from previous inspection"]);
    const own = latest.get("construction_stage|residential_house|fr_previous_defects").fields;
    assert.equal(meetsAllRequiredFields(own, a), false);
    assert.equal(meetsAllRequiredFields(L.withoutOwnRequirements("fr_previous_defects", own, a), a), true);
    assert.equal(L.withoutOwnRequirements("fr_previous_defects", own, {}), own, "no items: the form as always");
    assert.equal(L.fieldsFor("fr_previous_defects", {}), null);
  });
  it("complete only when every item is answered; Could not inspect needs its reason", () => {
    assert.equal(L.unanswered("fr_previous_defects", L.withReport("fr_previous_defects", {}, REPORT).answers).length, 7);
    assert.deepEqual(L.unanswered("fr_previous_defects", answered()), []);
    const c = clientAnswered();
    assert.deepEqual(L.unanswered("fr_client_issues", c), []);
    assert.deepEqual(L.unanswered("fr_client_issues", { ...c, client_c4_reason: " " }), ["Client point 4: Could not inspect due to …"]);
    assert.deepEqual(L.unanswered("fr_client_issues", { ...c, client_c2_status: "" }), ["Client point 2: Status"]);
  });
  it("an office update replaces the copy, keeps the answers of items still there and says so", () => {
    const a = answered();
    const v2 = { ...REPORT, version: 2, defects: REPORT.defects.filter((d) => d.id !== "d2") };
    const r = L.withReport("fr_previous_defects", a, v2);
    assert.equal(r.changed, true);
    assert.equal(r.updated, true);
    assert.equal(r.answers.prev_d1_note, a.prev_d1_note);
    assert.equal(r.answers.prev_d2_still, undefined);
    assert.equal(L.withReport("fr_previous_defects", r.answers, v2).changed, false, "same version: unchanged");
    assert.equal(L.withReport("pp_client_issues", {}, REPORT).changed, true, "Pre-Pour: client issues");
    assert.equal(L.withReport("fr_defects", {}, REPORT).changed, false);
  });
});

describe("Previous stage details: the report", () => {
  for (const prop of ["residential_house", "apartment"]) {
    it(`${prop}: prints as the screenshot: bars, source line, items with their bold updates, numbered and bulleted`, () => {
      const t = text(stageReport(prop, "fr", { fr_previous_defects: answered() }));
      const at = t.indexOf("Items identified at previous inspection");
      assert.ok(at > 0, "heading bar");
      const part = t.slice(at);
      assert.ok(part.includes("Houspect Report V2xxxxx Slab Down, dated 19 October 2026. **Updates in bold.**"));
      assert.ok(part.includes("1. Slab edge set down at the garage door is not to plan. Builder to check. **Appears to be okay. To be reassessed post Registered Building Surveyor frame stage inspection.**"));
      assert.ok(part.includes("2. Termite collar not fitted to the waste pipe. Please refer to Photographs 3 and 4. **Checked and okay.**"));
      assert.ok(part.includes("3. Honeycombing to the slab edge at the rear. **No change.**"));
      assert.ok(part.includes("4. Edge rebate not formed to the alfresco. **No Change. Refer report above.**"));
      assert.ok(part.includes("5. Debris in the cavity. **Appears to be okay.**"));
      const notes = part.slice(part.indexOf("Notes from previous inspection"));
      assert.ok(notes.includes("• This item subject to checking by the Registered Building Surveyor. **No change.**"));
      assert.ok(notes.includes("• Set down is to showers only. **Builder to check set downs to the laundry.**"));
      assert.ok(!t.includes("Defects listed in the previous report (attached)"));
    });
    it(`${prop}: Client Queries print each point with its bold status`, () => {
      const t = text(stageReport(prop, "fr", { fr_client_issues: clientAnswered() }));
      const part = t.slice(t.indexOf("Client Queries"));
      assert.ok(part.includes("1. The garage slab looks uneven. **Refer to Defect No 3.**"));
      assert.ok(part.includes("2. Crack in the porch. **Checked and not a defect.**"));
      assert.ok(part.includes("3. Water pooling at the rear. **Rectified and no longer an issue. Downpipe now connected.**"));
      assert.ok(part.includes("4. Roof sarking torn. **Could not inspect due to no safe access to the roof.**"));
      assert.ok(!t.includes("Concerns as listed by the client (attached)"));
    });
    it(`${prop}: Pre-Pour prints the client's points`, () => {
      const t = text(stageReport(prop, "pp", { pp_client_issues: { ...L.withReport("pp_client_issues", {}, REPORT).answers, client_c2_status: "not_defect" } }));
      assert.ok(t.includes("2. Crack in the porch. **Checked and not a defect.**"));
    });
    it(`${prop}: an inspection without loaded items prints exactly as before`, () => {
      const old = { fr_previous_defects: { previousDefectsStatus: "attached", previousDefectsUpdates: "All items checked." }, fr_client_issues: { clientListStatus: "na" } };
      const html = stageReport(prop, "fr", old);
      assert.ok(!html.includes("Items identified at previous inspection") && !html.includes("Client Queries"));
      // Answers the new cards write, with no copy of the items, change nothing either.
      assert.equal(stageReport(prop, "fr", { ...old, fr_previous_defects: { ...old.fr_previous_defects, prev_x_still: "yes" } }), html);
    });
  }
});

describe("Previous stage details: the copies on the phones are the same file", () => {
  for (const app of ["acespect-mobile", "acespect-ios"]) {
    it(`${app}: logic.ts and types.ts match the web's`, () => {
      for (const f of ["logic.ts", "types.ts"]) {
        assert.equal(readFileSync(resolve(webRoot, `../${app}/src/previousStage/${f}`), "utf8"), readFileSync(resolve(webRoot, `src/web/previousStage/${f}`), "utf8"), `${app} ${f}`);
      }
    });
  }
  it("the backend's types.ts matches the web's", () => {
    assert.equal(readFileSync(resolve(webRoot, "../acespect-backend/src/modules/previousStage/types.ts"), "utf8"), readFileSync(resolve(webRoot, "src/web/previousStage/types.ts"), "utf8"));
  });
});

describe("Previous stage details: the page is for the office only", () => {
  const src = (f) => readFileSync(resolve(webRoot, f), "utf8");
  const navOf = (role) => {
    const layout = src("src/web/components/WebLayout.tsx");
    const at = layout.indexOf(`"/${role}/dashboard"`);
    const end = layout.indexOf("],", at);
    return layout.slice(at, end);
  };
  const routesOf = (role) => {
    const app = src("src/App.tsx");
    const at = app.indexOf(role === "office" ? "<Protected role={OFFICE_ROLES} />" : `<Protected role="${role}" />`);
    assert.ok(at > 0, role);
    return app.slice(at, app.indexOf("</Route>", at));
  };
  it("the admin has the page in the menu, and the office its routes", () => {
    assert.ok(navOf("admin").includes('"/admin/previous-stage"'));
    assert.ok(routesOf("office").includes('path="/admin/previous-stage"') && routesOf("office").includes('path="/admin/previous-stage/:id"'));
  });
  for (const role of ["reviewer", "inspector"]) {
    it(`a ${role} has neither the menu entry nor the route`, () => {
      assert.ok(!navOf(role).includes("previous-stage"), navOf(role));
      assert.ok(!routesOf(role).includes("previous-stage"));
    });
  }
  it("the review page only shows the inspector's answers; only the inspector's editor takes in an office update", () => {
    assert.ok(/<PreviousStageSection\s+followOffice\b/.test(src("src/web/pages/inspector/InspectorFormEditor.tsx")));
    const review = src("src/web/pages/reviewer/ReviewerFormView.tsx");
    assert.ok(review.includes("<PreviousStageSection") && !review.includes("followOffice"));
    assert.ok(src("src/web/components/PreviousStageSection.tsx").includes("if (!report || readOnly || !followOffice) return;"));
  });
});
