// "New inspection" on the admin's Inspections page for every type of inspection: it is made with its job details filled in and sent to its
// inspector, who finds it marked "New from the office". The server's part: backend modules/web/officeInspection.*, whose rules are read
// here to check that both sides know the same types and write the same things. (A post-dilapidation: new-inspection.test.mjs.)
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(resolve(webRoot, p), "utf8").replace(/\r\n/g, "\n");
const USERS = [{ id: "u1", name: "Sam Lee", role: "inspector" }, { id: "a1", name: "Ada Office", role: "admin" }];
// The signed-in person's data, as the pages read it.
globalThis.__officeInspection = {
  inspections: [], preparing: [], users: USERS, refresh: async () => undefined, reloadPreparing: async () => undefined, getUser: (id) => USERS.find((u) => u.id === id),
  currentUser: { id: "a1", name: "Ada Office", role: "admin" }, getInspectionsByInspector: () => globalThis.__officeInspection.inspections,
};
const stub = { name: "app-data", enforce: "pre", load: (id) => (/\/src\/web\/data\.tsx$/.test(id.replace(/\\/g, "/")) ? "export const useAppData = () => globalThis.__officeInspection;" : undefined) };
const pagesRouter = { name: "pages-router", resolveId: (id) => (id === "virtual:pages-router" ? id : null), load: (id) => (id === "virtual:pages-router" ? 'export { MemoryRouter } from "react-router";' : null) };
const server = await createTestServer({ root: webRoot, plugins: [stub, pagesRouter], server: { fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{"jsx":"react-jsx"}}' } });
after(() => server.close());
globalThis.localStorage ??= { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

const { MemoryRouter } = await server.ssrLoadModule("virtual:pages-router");
const O = await server.ssrLoadModule("/src/web/officeJobs.ts");
const { INSPECTION_TYPES, PROPERTY_TYPES } = await server.ssrLoadModule("/src/web/constants/inspectionData.ts");
const { CONSTRUCTION_STAGES, jobInfoAnswersForNewInspection } = await server.ssrLoadModule("/src/web/constants/sectionLayout.ts");
const { PREVIOUS_STAGE_TARGETS } = await server.ssrLoadModule("/src/web/previousStage/types.ts");
const { AdminInspections } = await server.ssrLoadModule("/src/web/pages/admin/AdminInspections.tsx");
const { InspectorDashboard } = await server.ssrLoadModule("/src/web/pages/inspector/InspectorDashboard.tsx");
const { ChangeOfficeJobDialog } = await server.ssrLoadModule("/src/web/components/ChangeOfficeJobDialog.tsx");
const { JobDetailsFields, JobNumberField, SameNumberNote } = await server.ssrLoadModule("/src/web/components/OfficeJobFields.tsx");
const { labelOf } = await server.ssrLoadModule("/src/web/auditApi.ts");
const { api } = await server.ssrLoadModule("/src/web/api.ts");
const { previousStageApi } = await server.ssrLoadModule("/src/web/previousStageApi.ts");
const backend = (p) => server.ssrLoadModule(resolve(webRoot, "../acespect-backend/src", p).replaceAll("\\", "/"));
const S = await backend("modules/web/officeInspection.rules.ts");
const { normalizeJobNumber } = await backend("lib/egnyteJobFolders.ts");

const html = (el, at = "/admin/inspections") => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [at] }, el)).replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
const words = (markup) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const inspection = (over = {}) => ({
  id: "i1", jobNo: "VIC-261204", address: "1 Test St, Geelong", suburb: "", client: "Jane Lee", inspectorId: "u1", reviewerId: null, date: "2026-12-29", submittedAt: null, type: "Pre-Purchase", propertyType: "Residential House",
  status: "draft", overallProgress: 0, sections: [], notes: "", returned: null, priorReport: null, officeJob: null, ...over,
});
const office = (over = {}) => ({ byId: "a1", notStarted: true, dateSet: true, stageId: null, ...over });

describe("the website and the server know the same inspections", () => {
  it("the types, the property types of each, and the construction stages", () => {
    assert.deepEqual(INSPECTION_TYPES.map((t) => [t.id, t.title, t.applicableProperties]), S.OFFICE_TYPE_IDS.map((id) => [id, S.OFFICE_TYPES[id].title, S.OFFICE_TYPES[id].properties]));
    assert.deepEqual(Object.fromEntries(PROPERTY_TYPES.map((p) => [p.id, p.title])), S.OFFICE_PROPERTIES);
    assert.deepEqual(Object.fromEntries(CONSTRUCTION_STAGES.map((s) => [s.id, s.title])), { ...S.OFFICE_STAGES });
    assert.deepEqual([...PREVIOUS_STAGE_TARGETS].sort(), Object.keys(S.OFFICE_STAGES).sort(), "a previous stage's report can be uploaded for each of them");
  });
  it("write a job number the same way, however it was typed", () => {
    for (const { id } of INSPECTION_TYPES) assert.equal(O.defaultJobPrefix(id), S.defaultJobPrefix(id), id);
    for (const prefix of ["VIC-", "V", "", "JOB "]) {
      for (const typed of ["261204", "VIC-261204", "vic 261204", "V261204", " v.261204 ", "VIC-261204-B", "ABC", "vic-abc", "", "VIC-", "V", "56", "VIC-26-00731", "job 12"]) {
        assert.equal(O.writtenJobNo(typed, prefix), S.officeJobNumber(typed, prefix), JSON.stringify([typed, prefix]));
      }
    }
    assert.deepEqual([O.writtenJobNo("261204", "VIC-"), O.writtenJobNo("VIC-261204", "V")], ["VIC-261204", "V261204"]);
  });
  it("agree on what looks like a job number", () => {
    for (const n of ["VIC-261204", "V261204", "v 261204", "V26120", "V2612045", "V2612", "VIC-26-00731", "261204", "ABC", ""]) assert.equal(O.isUsualJobNo(n), normalizeJobNumber(n).ok, n);
  });
  it("start Job Information with the same answers, whoever makes the inspection", () => {
    const typed = { jobNo: "VIC-261204", client: " A Client ", address: "1 Test St", suburb: "Geelong", date: "2026-12-30", inspector: "Sam Lee" };
    const sam = { name: "Sam Lee", email: "sam@example.test" };
    const details = { jobNo: "VIC-261204", client: "A Client", address: "1 Test St, Geelong", date: "2026-12-30" };
    assert.deepEqual(jobInfoAnswersForNewInspection("investigations", "", typed), S.jobInfoAnswers(details, sam));
    assert.deepEqual(jobInfoAnswersForNewInspection("construction_stage", "slab", typed), S.jobInfoAnswers(details, sam, "slab"));
    assert.deepEqual(jobInfoAnswersForNewInspection("dilapidation", "slab", { ...typed, date: "", suburb: "" }), S.jobInfoAnswers({ ...details, address: "1 Test St", date: null }, sam), "nothing typed is no answer");
  });
});

describe("what the window asks for", () => {
  const kind = { typeId: "construction_stage", propertyId: "apartment", stageId: "slab" };
  const all = { jobNo: "261204", client: "A Client", address: "1 Test St", date: "", inspectorId: "u1" };
  it("says what is still missing, one thing at a time; the date may stay empty", () => {
    assert.equal(O.officeJobProblem(kind, all, "V"), null);
    const missing = (k, d) => O.officeJobProblem({ ...kind, ...k }, { ...all, ...d }, "V");
    assert.match(missing({ propertyId: "" }, { client: "" }), /property type/);
    assert.match(missing({ stageId: "" }, {}), /construction stage/);
    assert.equal(missing({ typeId: "pre_purchase", stageId: "" }, {}), null);
    assert.match(missing({}, { jobNo: " V " }), /job number/);
    assert.match(missing({}, { client: "  " }), /client/);
    assert.match(missing({}, { address: "" }), /property address/);
    assert.match(missing({}, { inspectorId: "" }), /inspector/);
    assert.equal(missing({}, { date: "2026-12-30" }), null);
    assert.match(missing({}, { date: "0026-12-30" }), /year/, '"26" typed for the year');
    assert.deepEqual([O.halfDateProblem(null), O.halfDateProblem({ validity: { badInput: false } })], [null, null]);
    assert.match(O.halfDateProblem({ validity: { badInput: true } }), /not complete/);
  });
  it("a previous stage's report goes with every construction stage but the first: Word or PDF", () => {
    assert.deepEqual(CONSTRUCTION_STAGES.filter((s) => !O.takesPreviousReport({ ...kind, stageId: s.id })).map((s) => s.id), ["pre_pour"]);
    assert.equal(O.takesPreviousReport({ ...kind, typeId: "dilapidation" }), false, "a stage chosen before the type was changed");
    assert.equal(O.takesPreviousReport({ ...kind, stageId: "" }), false);
    for (const name of ["V1 Frame.docx", "V1 Frame.PDF"]) assert.equal(O.stageReportProblem({ name, size: 5 }), null, name);
    assert.match(O.stageReportProblem({ name: "V1 Frame.doc", size: 5 }), /"V1 Frame\.doc" is not a Word \(\.docx\) or PDF file/);
    assert.match(O.stageReportProblem({ name: "V1.pdf", size: 121 * 1024 * 1024 }), /larger than 120 MB/);
  });
  it("shows how the job number is written, and a word when it does not look like one", () => {
    const field = (value, prefix) => words(html(createElement(JobNumberField, { value, prefix, disabled: false, onChange() {} })));
    assert.equal(field("261204", "VIC-"), "Job number It is written VIC-261204.");
    assert.equal(field("VIC-261204", "VIC-"), "Job number");
    assert.equal(field("5689", "VIC-"), "Job number It is written VIC-5689. Check it: a job number usually has 6 digits.");
    assert.equal(field("", "VIC-"), "Job number");
    assert.equal(field("261204", undefined), "Job number", "a post-dilapidation keeps the number as typed");
  });
  it("names the inspections that have the number already, and offers their client and address", () => {
    const list = [inspection({ id: "a", jobNo: "V261204", type: "Construction Stage", status: "submitted" }), inspection({ id: "b", jobNo: "VIC-2612045" }), inspection({ id: "c", client: "" }), inspection({ id: "d", jobNo: "" })];
    for (const typed of ["261204", "VIC-261204", "v 261204"]) assert.deepEqual(O.withSameNumber(list, typed).map((i) => i.id), ["a", "c"], typed);
    assert.deepEqual([O.withSameNumber(list, ""), O.withSameNumber(list, "V"), O.withSameNumber(list, "VIC-"), O.withSameNumber(list, "261204", "a").map((i) => i.id)], [[], [], [], ["c"]]);
    const named = [inspection({ id: "e", jobNo: "VIC-ABC-1" }), inspection({ id: "f", jobNo: "VABC-1" }), inspection({ id: "g", jobNo: "VIC-ABC-12" })];
    for (const typed of ["ABC-1", "vic-abc-1", "V ABC 1"]) assert.deepEqual(O.withSameNumber(named, typed).map((i) => i.id), ["e", "f"], typed);
    const note = (found) => html(createElement(SameNumberNote, { found, disabled: false, onCopy() {} }));
    assert.equal(note([]), "");
    const two = note(O.withSameNumber(list, "261204"));
    assert.match(words(two), /already in the app\. You can use it again.* V261204 · Construction Stage · 1 Test St, Geelong · Jane Lee · Submitted Copy client and address VIC-261204 · Pre-Purchase · 1 Test St, Geelong · Draft$/);
    assert.equal(two.match(/data-copy-job/g).length, 1, "not of one without a client");
    assert.match(words(note([1, 2, 3, 4, 5].map((n) => inspection({ id: `n${n}` })))), /2 more with this number\.$/);
  });
  it("the inspector who has a job stays in the list, even when they can no longer be given one", () => {
    const fields = (over) => html(createElement(JobDetailsFields, { value: all, inspectors: [{ id: "u2", name: null, email: "kim@example.test" }], disabled: false, onChange() {}, ...over }));
    assert.match(fields({}), /<option value="" ?[^>]*>Choose…<\/option><option value="u2"[^>]*>kim@example\.test<\/option><\/select>/);
    assert.match(fields({ current: { id: "u1", name: "Sam Lee", email: "" } }), /<select[^>]*><option value="u1" selected="">Sam Lee<\/option><option value="u2">kim@example\.test<\/option><\/select>/);
    const same = [{ id: "u3", name: "Sam Lee", email: "sam@example.test" }, { id: "u4", name: "sam lee", email: "lee@example.test" }, { id: "u5", name: "Kim Ho", email: "ho@example.test" }];
    assert.deepEqual([...fields({ inspectors: same }).matchAll(/<option value="u\d"[^>]*>([^<]*)</g)].map((m) => m[1]), ["Sam Lee (sam@example.test)", "sam lee (lee@example.test)", "Kim Ho"], "two with one name are told apart");
    assert.match(fields({ inspectors: null }), /<select data-new-inspector="" disabled=""[^>]*><option value="" ?[^>]*>Loading…/);
  });
  it("a report that could not be uploaded leaves the job sent, and can be tried again", () => {
    const window = src("src/web/components/NewInspectionDialog.tsx");
    assert.match(window, /previousStageApi\.create\(stageId as PreviousStageTarget, stageReport, "", job\.id\)/);
    assert.match(window, /setSent\(\{ job, notice \}\);/);
    assert.match(window, /const finish = \(\) => \{ if \(sent\) onSent\(sent\.notice\); onClose\(\); \};/);
    assert.equal(window.match(/createOfficeJob\(\{/g).length, 1, "trying again uploads the report, and does not make the job a second time");
  });
});

describe("what is sent to the server", () => {
  const calls = [];
  const during = async (work) => {
    const real = globalThis.fetch;
    globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify({ inspection: inspection(), cancelled: true, inspectionId: "n1", status: "DRAFT", report: { id: "r1" } }), { status: 200, headers: { "Content-Type": "application/json" } }); };
    calls.length = 0;
    try { await work(); } finally { globalThis.fetch = real; }
    return calls.map((c) => [c.init?.method ?? "GET", new URL(c.url).pathname.replace("/api/v1", ""), typeof c.init?.body === "string" ? JSON.parse(c.init.body) : c.init?.body]);
  };
  const details = { jobNo: "261204", client: "A Client", address: "1 Test St", date: "", inspectorId: "u1" };
  it("the job with its details; nothing chosen is null, not blank", async () => {
    const sent = await during(async () => {
      await api.createOfficeJob({ typeId: "pre_purchase", propertyId: "apartment", stageId: "", ...details });
      await api.createOfficeJob({ typeId: "construction_stage", propertyId: "apartment", stageId: "slab", ...details, date: "2026-12-30" });
      await api.changeOfficeJob("i1", { typeId: "pre_purchase", propertyId: "apartment", stageId: "", ...details });
      await api.cancelOfficeJob("i1");
    });
    assert.deepEqual(sent, [
      ["POST", "/web/inspections", { typeId: "pre_purchase", propertyId: "apartment", stageId: null, ...details, date: null }],
      ["POST", "/web/inspections", { typeId: "construction_stage", propertyId: "apartment", stageId: "slab", ...details, date: "2026-12-30" }],
      ["PATCH", "/web/inspections/i1/office-job", { typeId: "pre_purchase", propertyId: "apartment", stageId: null, ...details, date: null }],
      ["DELETE", "/web/inspections/i1/office-job", undefined],
    ]);
  });
  it("the previous stage's report with the job it is for", async () => {
    const [[method, path, form]] = await during(() => previousStageApi.create("slab", new File(["x"], "V1.pdf"), "", "i1"));
    assert.deepEqual([method, path, form.get("target"), form.get("inspectionId"), form.get("file").name, form.has("clientText")], ["POST", "/previous-stage/reports", "slab", "i1", "V1.pdf", false]);
    const [[, , alone]] = await during(() => previousStageApi.create("slab", new File(["x"], "V1.pdf"), "text"));
    assert.equal(alone.has("inspectionId"), false, "uploaded on its own page it is for whoever does that stage");
  });
  it("one an inspector starts on the website says so, so it is not taken for one sent from the phone", async () => {
    const [[method, path, body]] = await during(() => api.createInspection({ inspectionType: "Dilapidation", propertyType: "Apartment", sections: [] }));
    assert.deepEqual([method, path, body.deviceId], ["POST", "/inspections/submit", "web"]);
  });
});

describe("in the lists", () => {
  const rows = (page) => [...page.matchAll(/<tr([^>]*)>(.*?)<\/tr>/g)].slice(1).map((m) => words(m[2]));
  const list = [
    inspection({ officeJob: office({ dateSet: false }) }),
    inspection({ id: "i2", jobNo: "VIC-2", officeJob: office({ notStarted: false }) }),
    inspection({ id: "i3", jobNo: "VIC-3" }),
  ];
  it("the admin's: a draft not started yet, with its inspector, and Change until it is opened", () => {
    globalThis.__officeInspection.inspections = list;
    const page = html(createElement(AdminInspections));
    const [first, second, third] = rows(page);
    assert.match(first, /Sam Lee Unassigned Not set Pre-Purchase Residential House Draft Not started yet View Change$/);
    assert.match(second, /29 Dec 2026 Pre-Purchase Residential House Draft View$/, "opened by its inspector: theirs");
    assert.match(third, /29 Dec 2026 Pre-Purchase Residential House Draft View$/);
    assert.equal(page.match(/data-change-job/g).length, 1);
  });
  it("the inspector's: New from the office, until something is filled in", () => {
    globalThis.__officeInspection.inspections = list;
    globalThis.__officeInspection.currentUser = { id: "u1", name: "Sam Lee", role: "inspector" };
    const lines = rows(html(createElement(InspectorDashboard), "/inspector/dashboard"));
    globalThis.__officeInspection.currentUser = { id: "a1", name: "Ada Office", role: "admin" };
    assert.match(lines[0], /Jane Lee Not set Pre-Purchase 0 ?% Draft New from the office/);
    assert.match(lines[1], /29 Dec 2026 Pre-Purchase 0 ?% Draft New from the office/);
    assert.doesNotMatch(lines[2], /office/);
  });
  it("reviewers get neither the button nor the marks", () => {
    for (const p of ["ReviewerInspections.tsx", "ReviewerDashboard.tsx"]) assert.doesNotMatch(src(`src/web/pages/reviewer/${p}`), /NewInspectionDialog|OfficeJob|NotStarted/, p);
    assert.match(src("src/web/pages/reviewer/ReviewerFormView.tsx"), /currentUser\?\.role === "admin" && canChangeOfficeJob\(inspection\) && <NotStartedBanner /, "the page admins and reviewers share");
  });
  it("what was done has a name in the audit log", () => {
    for (const action of ["office_create", "office_change", "office_cancel"]) assert.match(labelOf({ action: `inspection.${action}` }), /^New inspection (sent to an inspector|changed by the office|cancelled by the office)$/);
  });
});

describe("changing it before it is opened", () => {
  const window = (over) => html(createElement(ChangeOfficeJobDialog, { inspection: inspection({ type: "Construction Stage", jobNo: "V261204", officeJob: office({ stageId: "slab" }), ...over }), onClose() {}, onDone() {} }));
  it("shows what it is and what the office filled in; nothing to save until something is changed", () => {
    const w = window({});
    assert.match(words(w), /^Change V261204 Construction Stage, Residential House, Slab Down Sam Lee has not opened it yet\./);
    assert.deepEqual([...w.matchAll(/<input data-new-(\w+)=""[^>]* value="([^"]*)"/g)].map((m) => m.slice(1, 3)), [["job", "V261204"], ["client", "Jane Lee"], ["address", "1 Test St, Geelong"], ["date", "2026-12-29"]]);
    assert.match(w, /data-job-save="" disabled=""/);
    assert.match(w, /data-job-cancel="">?/);
    const chosen = (html) => [...html.matchAll(/<select data-new-(type|property|stage)=""[^>]*>.*?<option value="(\w*)" selected="">/g)].map((m) => m.slice(1, 3));
    assert.deepEqual(chosen(w), [["type", "construction_stage"], ["property", "residential_house"], ["stage", "slab"]], "a wrong type is put right here");
    assert.deepEqual(chosen(window({ type: "Dilapidation", propertyType: "Public Assets", officeJob: office() })), [["type", "dilapidation"], ["property", "public_assets"]], "only a construction stage has a stage");
  });
  it("says so when a previous stage's report was for the stage it is no longer", () => {
    const code = src("src/web/components/ChangeOfficeJobDialog.tsx");
    assert.match(code, /const freed = reportFreed \? " The previous stage's report that was added to it was for another stage, and no longer belongs to it\." : "";/);
    assert.match(code, /stageId: now\.typeId === "construction_stage" \? now\.stageId : ""/);
  });
  it("a date the office did not set is empty, not the day it was made", () => {
    assert.match(window({ officeJob: office({ dateSet: false }) }), /<input data-new-date=""[^>]* value=""/);
  });
  it("asks before it cancels, and says so when the inspector was first", () => {
    const code = src("src/web/components/ChangeOfficeJobDialog.tsx");
    assert.match(code, /data-job-cancel=""[^>]*onClick=\{\(\) => \{ setAsking\(true\); setError\(null\); \}\}/);
    assert.equal(code.match(/void cancel\(\)/g).length, 1);
    assert.match(code, /data-job-cancel-yes=""[^>]*onClick=\{\(\) => void cancel\(\)\}/);
    assert.match(code, /const OVERTAKEN = \["OPENED", "NOT_OFFICE_JOB", "CHANGED", "NOT_FOUND"\];/);
  });
});
