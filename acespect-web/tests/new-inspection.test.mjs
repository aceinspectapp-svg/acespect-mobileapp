// "New inspection" on the admin's Inspections page: a post-dilapidation is prepared there from its prior report, and is a line of the list
// until it is sent to an inspector; afterwards it is a Dilapidation marked "Post". The server's part: backend modules/postDilapidation.
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(resolve(webRoot, p), "utf8").replace(/\r\n/g, "\n");
// The signed-in person's data, as the pages read it.
globalThis.__newInspection = { inspections: [], preparing: [], users: [], refresh: async () => undefined, reloadPreparing: async () => undefined, currentUser: { id: "a1", role: "admin" }, getUser: () => undefined };
const stub = { name: "app-data", enforce: "pre", load: (id) => (/\/src\/web\/data\.tsx$/.test(id.replace(/\\/g, "/")) ? "export const useAppData = () => globalThis.__newInspection;" : undefined) };
// The router the pages themselves use, so the links in them work.
const pagesRouter = { name: "pages-router", resolveId: (id) => (id === "virtual:pages-router" ? id : null), load: (id) => (id === "virtual:pages-router" ? 'export { MemoryRouter } from "react-router";' : null) };
const server = await createTestServer({ root: webRoot, plugins: [stub, pagesRouter], server: { fs: { strict: false } } });
after(() => server.close());
globalThis.localStorage ??= { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

const { MemoryRouter } = await server.ssrLoadModule("virtual:pages-router");
const P = await server.ssrLoadModule("/src/web/preparing.ts");
const { ADMIN_TABS, REVIEWER_TABS, INSPECTOR_TABS, countStatus, matchesStatus, statusColors, statusListPath } = await server.ssrLoadModule("/src/web/inspectionStatus.ts");
const { adminInspectionColumns, reviewerInspectionColumns, statusRank } = await server.ssrLoadModule("/src/web/inspectionColumns.ts");
const { statusConfigOf } = await server.ssrLoadModule("/src/web/mockData.ts");
const { InspectionType } = await server.ssrLoadModule("/src/web/components/InspectionType.tsx");
const { ComparedWith } = await server.ssrLoadModule("/src/web/components/ComparedWith.tsx");
const { NewInspectionDialog } = await server.ssrLoadModule("/src/web/components/NewInspectionDialog.tsx");
const { AdminInspections } = await server.ssrLoadModule("/src/web/pages/admin/AdminInspections.tsx");
const { labelOf } = await server.ssrLoadModule("/src/web/auditApi.ts");
const A = await server.ssrLoadModule("/src/web/postdilap/appSections.ts");
const { PROPERTY_TYPES } = await server.ssrLoadModule("/src/web/postDilapApi.ts");
const inspectionData = await server.ssrLoadModule("/src/web/constants/inspectionData.ts");
const { sectionsForNewInspection } = await server.ssrLoadModule("/src/web/constants/sectionLayout.ts");
const S = await server.ssrLoadModule(resolve(webRoot, "../acespect-backend/src/modules/postDilapidation/appSections.ts").replaceAll("\\", "/"));

const html = (el, at = "/admin/inspections") => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [at] }, el)).replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
const text = (el, at) => html(el, at).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

/** What the server says of one being prepared, and an inspection. */
const row = (over = {}) => ({
  id: "p1", source: "pdf", status: "draft", message: null, jobNo: "V261204", propertyType: "Commercial Properties", originalJobNo: "V240301", originalDateText: "Tuesday, 30 July 2024", originalInspector: "Sam Lee",
  client: "Example Builders", address: "12 Example Street, Melbourne", pdfName: "V240301 report.pdf", pageCount: 81, photoCount: 450, createdAt: "2026-12-29T01:00:00.000Z", updatedAt: "2026-12-29T01:00:00.000Z", checkedAt: null, jobCount: 0, ...over,
});
const inspection = (over = {}) => ({
  id: "i1", jobNo: "V1", address: "1 Test St", suburb: "Geelong", client: "Jane Lee", inspectorId: "u1", reviewerId: null, date: "2026-12-20", submittedAt: "2026-12-20T03:00:00.000Z", type: "Dilapidation", propertyType: "Residential House",
  status: "submitted", overallProgress: 100, sections: [], notes: "", returned: null, priorReport: null, ...over,
});

describe("one being prepared, as a line of the list", () => {
  it("has the property of its prior report, and says what it is compared with and how far it is", () => {
    const line = P.preparingLine(row());
    assert.deepEqual([line.jobNo, line.address, line.client, line.type, line.preparing, line.date], ["V261204", "12 Example Street, Melbourne", "Example Builders", "Dilapidation", "draft", "2026-12-29"]);
    assert.deepEqual(line.priorReport, { id: "p1", jobNo: "V240301", dateText: "Tuesday, 30 July 2024" });
    assert.deepEqual(["processing", "failed", "draft", "checked"].map((status) => statusConfigOf(P.preparingLine(row({ status }))).label), ["Reading the report", "Could not read", "Check the report", "Checked, not sent"]);
  });
  it("names the file while nothing is known of the property, and leaves out a number nobody gave", () => {
    const line = P.preparingLine(row({ status: "failed", jobNo: null, address: null, client: null, originalJobNo: null, originalDateText: null }));
    assert.deepEqual([line.jobNo, line.address, line.client], ["", "V240301 report.pdf", ""]);
  });
  it("comes first among the inspections of its day", () => {
    const list = P.withPreparing([P.preparingLine(row({ createdAt: "2026-12-20T01:00:00.000Z" }))], [inspection({ id: "newer", date: "2026-12-21" }), inspection(), inspection({ id: "older", date: "2026-12-01" })]);
    assert.deepEqual(list.map((i) => i.id), ["newer", "p1", "i1", "older"]);
    const same = [inspection()];
    assert.equal(P.withPreparing([], same), same);
  });
});

describe("To prepare", () => {
  const list = [P.preparingLine(row()), P.preparingLine(row({ id: "p2", status: "failed" })), inspection(), inspection({ id: "d", status: "draft", submittedAt: null }), inspection({ id: "r", status: "draft", returned: { at: "x", byId: null, reason: "" } })];
  it("is a tab of the admin's list alone, beside All", () => {
    assert.deepEqual(ADMIN_TABS.slice(0, 3).map((t) => t.label), ["All", "To prepare", "Draft"]);
    for (const tabs of [REVIEWER_TABS, INSPECTOR_TABS]) assert.equal(tabs.some((t) => t.key === "preparing"), false);
    assert.equal(statusListPath("admin", "preparing"), "/admin/inspections?status=preparing");
    assert.ok(statusColors("preparing").color);
  });
  it("holds what has no inspector yet: counted in All, and in no other status", () => {
    assert.deepEqual(ADMIN_TABS.map((t) => [t.key, countStatus(list, t.key)]).filter(([, n]) => n), [["all", 5], ["preparing", 2], ["draft", 1], ["returned", 1], ["submitted", 1]]);
    for (const i of list) assert.equal(ADMIN_TABS.filter((t) => t.key !== "all" && matchesStatus(i, t.key)).length, 1, i.id);
    assert.equal(matchesStatus(list[0], "unassigned"), false);
  });
  it("sorts before the drafts, what needs a hand first", () => {
    const ranked = ["checked", "processing", "draft", "failed"].map((status) => P.preparingLine(row({ status }))).concat(inspection({ status: "draft" })).sort((a, b) => statusRank(a) - statusRank(b));
    assert.deepEqual(ranked.map((i) => statusConfigOf(i).label), ["Could not read", "Check the report", "Reading the report", "Checked, not sent", "Draft"]);
  });
  it("the admin dashboard counts what the list lists", () => {
    const dashboard = src("src/web/pages/admin/AdminDashboard.tsx");
    assert.match(dashboard, /const listed = withPreparing\(preparing, INSPECTIONS\);/);
    assert.match(dashboard, /value=\{countStatus\(listed, tab\.key\)\}/);
    assert.match(dashboard, /\n {2}preparing: \{ color:/);
  });
});

describe("a post-dilapidation in the lists", () => {
  const post = inspection({ priorReport: { id: "p1", jobNo: "V240301", dateText: "Tuesday, 30 July 2024" } });
  it("is marked Post, with the prior report it is compared with; any other inspection only has its type", () => {
    assert.equal(text(createElement(InspectionType, { inspection: post })), "Dilapidation Post Compared with V240301");
    assert.equal(text(createElement(InspectionType, { inspection: inspection() })), "Dilapidation");
    assert.equal(text(createElement(InspectionType, { inspection: inspection({ priorReport: { id: null, jobNo: null, dateText: null } }) })), "Dilapidation Post", "held by another reviewer");
  });
  it("opens the prior report from there for an admin, once it has been sent", () => {
    const at = 'href="/admin/inspections/prior-report/p1"';
    assert.ok(html(createElement(InspectionType, { inspection: post, openPrior: true })).includes(at));
    assert.ok(!html(createElement(InspectionType, { inspection: post })).includes("href"), "not in a reviewer's or an inspector's list");
    assert.ok(!html(createElement(InspectionType, { inspection: P.preparingLine(row()), openPrior: true })).includes("href"), "its line opens the same page");
  });
  it("can be picked out by the Type filter, and shows that nobody has it yet", () => {
    const column = (columns, key) => columns.find((c) => c.key === key).text;
    for (const columns of [adminInspectionColumns(() => "Sam Lee"), reviewerInspectionColumns(() => "Sam Lee")]) assert.deepEqual([column(columns, "type")(post), column(columns, "type")(inspection())], ["Dilapidation (Post)", "Dilapidation"]);
    const inspector = column(adminInspectionColumns(() => "Sam Lee"), "inspector");
    assert.deepEqual([inspector(P.preparingLine(row())), inspector(post)], ["Not sent yet", "Sam Lee"]);
  });
  it("the review page says what it is compared with: an admin opens its page, a reviewer the PDF", () => {
    const strip = (over) => html(createElement(ComparedWith, { prior: post.priorReport, pdfUrl: "/api/v1/media/x?e=1&s=2", admin: false, ...over }));
    assert.match(strip({}), /href="[^"]*\/api\/v1\/media\/x\?e=1&s=2"[^>]*>V240301, 30 July 2024<\/a>/);
    assert.match(strip({ admin: true }), /href="\/admin\/inspections\/prior-report\/p1"[^>]*>V240301, 30 July 2024<\/a>/);
    assert.doesNotMatch(strip({ pdfUrl: null }), /href/, "done in the app: there is no PDF");
    assert.match(src("src/web/pages/reviewer/ReviewerFormView.tsx"), /also=\{inspection\.priorReport \? <ComparedWith /);
  });
});

describe("New inspection", () => {
  it("is on the admin's Inspections page, whose list has what is being prepared", () => {
    Object.assign(globalThis.__newInspection, { inspections: [inspection()], preparing: [P.preparingLine(row())] });
    const page = html(createElement(AdminInspections));
    assert.match(page, /data-new-inspection=""><button[^>]*>.*?New inspection<\/button>/);
    const lines = [...page.matchAll(/<tr([^>]*)>(.*?)<\/tr>/g)].map((m) => [m[1].match(/data-preparing="(\w+)"/)?.[1], m[2].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()]).slice(1);
    assert.deepEqual(lines.map(([state, words]) => [state, words.slice(0, 7)]), [["draft", "V261204"], [undefined, "V1 1 Te"]]);
    assert.match(lines[0][1], /Not sent yet Unassigned 29 Dec 2026 Dilapidation Post Commercial Properties Compared with V240301 Check the report View$/);
    for (const other of ["src/web/pages/reviewer/ReviewerInspections.tsx", "src/web/pages/reviewer/ReviewerDashboard.tsx"]) assert.doesNotMatch(src(other), /NewInspectionDialog|preparing/, other);
  });
  it("asks whether there is a prior inspection, and does nothing before that is answered", () => {
    const window = html(createElement(NewInspectionDialog, { onClose: () => undefined, onSent: () => undefined }));
    assert.deepEqual([...window.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)/g)].map((m) => m[2]), ["Dilapidation", "Pre-Purchase", "Construction Stage", "Investigations", "Choose…", "Residential House", "Apartment", "Commercial Properties", "Public Assets"]);
    assert.match(window, /Is there a prior inspection of this property\?/);
    assert.deepEqual([...window.matchAll(/data-prior="(\w+)" aria-pressed="(\w+)"/g)].map((m) => m.slice(1, 3)), [["no", "false"], ["yes", "false"]]);
    assert.match(window, /<button type="button" data-new-inspection-go="" disabled=""[^>]*>Continue</);
    assert.doesNotMatch(window, /data-new-client|data-new-inspector|data-new-stage/, "the rest is asked for once it is known which of the two it is (office-inspection.test.mjs)");
  });
  it("says what is still missing, one thing at a time", () => {
    const file = { name: "V240301 report.PDF", size: 5_000_000 };
    const all = { propertyId: "apartment", jobNo: " V261204 ", way: "upload", file, picked: null };
    assert.equal(P.newInspectionProblem(all), null);
    assert.match(P.newInspectionProblem({ ...all, propertyId: "" }), /property type/);
    assert.match(P.newInspectionProblem({ ...all, jobNo: "  " }), /job number/);
    assert.match(P.newInspectionProblem({ ...all, file: null }), /Choose the prior report \(PDF\)/);
    assert.match(P.newInspectionProblem({ ...all, file: { name: "report.docx", size: 1 } }), /"report\.docx" is not a PDF/);
    assert.match(P.newInspectionProblem({ ...all, file: { ...file, size: 121 * 1024 * 1024 } }), /larger than 120 MB/);
    assert.equal(P.newInspectionProblem({ ...all, file: { ...file, size: 120 * 1024 * 1024 } }), null);
    assert.match(P.newInspectionProblem({ ...all, way: "find" }), /Find the prior inspection/);
    assert.equal(P.newInspectionProblem({ ...all, way: "find", file: null, picked: {} }), null);
  });
});

describe("finding the prior inspection", () => {
  const app = [
    inspection({ id: "a", jobNo: "V250001", address: "9 High Street", date: "2025-03-12" }),
    inspection({ id: "b", jobNo: "V250002", address: "9 High Street", submittedAt: null, status: "draft" }),
    inspection({ id: "c", jobNo: "V250003", address: "9 High Street", type: "Pre-Purchase" }),
  ];
  const reports = [
    row({ id: "r1", originalJobNo: "V240301", updatedAt: "2026-12-01T00:00:00.000Z" }),
    row({ id: "r2", originalJobNo: "V240301", updatedAt: "2026-12-05T00:00:00.000Z", status: "checked" }),
    row({ id: "r3", originalJobNo: "V240301", pdfName: "other file.pdf" }),
    row({ id: "r4", originalJobNo: "V240301", pdfName: "bad.pdf", status: "failed" }),
    row({ id: "r5", source: "app", originalJobNo: "V240301", pdfName: null }),
  ];
  const ids = (q) => P.priorChoices(app, reports, q).map((c) => c.id);
  it("takes a dilapidation sent for review, or a report uploaded before (once, as last corrected)", () => {
    assert.deepEqual(ids("high st"), ["a"], "not a draft, nor another type of inspection");
    assert.deepEqual(ids("v240301").sort(), ["r2", "r3"], "not one that could not be read, nor a copy of an inspection done in the app");
    assert.deepEqual([ids("v"), ids("  "), ids("nothing like it")], [[], [], []]);
  });
  it("tells them apart by date and file", () => {
    assert.deepEqual(P.priorChoices(app, reports, "V250001")[0], { kind: "inspection", id: "a", jobNo: "V250001", address: "9 High Street, Geelong", propertyType: "Residential House", detail: "Done in the app, 12 March 2025 · Residential House" });
    assert.equal(P.priorChoices(app, reports, "other file")[0].detail, "Uploaded report, 30 July 2024 · Commercial Properties · other file.pdf");
    assert.equal(P.priorChoices([], [row({ id: "r6", propertyType: null, originalDateText: null })], "V240301")[0].detail, "Uploaded report · V240301 report.pdf", "uploaded before the type was asked for");
  });
  it("names the property type: two with the same number are of different ones, and the type goes along", () => {
    const both = P.priorChoices([], [row({ id: "house", propertyType: "Residential House", pdfName: "a.pdf" }), row({ id: "street", propertyType: "Public Assets", pdfName: "b.pdf" })], "V240301");
    assert.deepEqual(both.map((c) => [c.id, c.propertyType]), [["house", "Residential House"], ["street", "Public Assets"]]);
    const window = src("src/web/components/NewInspectionDialog.tsx");
    assert.match(window, /if \(!propertyId && c\.propertyType\) changeKind\(/, "nothing chosen yet: its type is filled in");
    assert.match(window, /data-prior-use-type=""[^>]*onClick=\{\(\) => changeKind\(\{ propertyId: propertyIdFromTitle\(otherType\.type\) \}\)\}/, "another one chosen: said, with a button to put it right");
  });
  it("says what a report is of itself, not what it was last used for", () => {
    const use = (propertyType, updatedAt, street) => row({ id: `${propertyType} ${updatedAt}`, propertyType, updatedAt: `2026-12-0${updatedAt}T00:00:00.000Z`, street });
    const found = (...rows) => P.priorChoices([], rows, "V240301").map((c) => [c.id, c.propertyType, c.detail.split(" · ")[1]])[0];
    assert.deepEqual(found(use("Apartment", 1, false), use("Public Assets", 5, false)), ["Public Assets 5", "Apartment", "Apartment"], "the newest copy, with the type that fits its headings");
    assert.deepEqual(found(use("Residential House", 1, true)), ["Residential House 1", "Public Assets", "Public Assets"]);
    assert.deepEqual(found(use("Public Assets", 1, false)), ["Public Assets 1", "", "V240301 report.pdf"], "a building: which type is not known");
    assert.deepEqual(found(use("Public Assets", 1, undefined)), ["Public Assets 1", "Public Assets", "Public Assets"], "an older server does not tell");
    const chosen = (kind, propertyType) => ({ kind, id: "x", jobNo: "", address: "", propertyType, detail: "" });
    assert.deepEqual(P.otherTypeOfChoice(chosen("report", "Residential House"), "Public Assets"), { of: "a residential house", type: "Residential House" });
    assert.deepEqual(P.otherTypeOfChoice(chosen("report", ""), "Public Assets"), { of: "a building", type: "" });
    assert.deepEqual([P.otherTypeOfChoice(chosen("report", ""), "Apartment"), P.otherTypeOfChoice(chosen("report", "Apartment"), "Apartment"), P.otherTypeOfChoice(chosen("inspection", ""), "Public Assets"), P.otherTypeOfChoice(null, "Apartment")], [null, null, null, null]);
  });
  it("a date as a report prints it, without the day of the week", () => {
    assert.deepEqual(["Tuesday, 30 July 2024", "Wednesday 9 December 2026", "30 July 2024", null].map(P.plainDate), ["30 July 2024", "9 December 2026", "30 July 2024", ""]);
  });
});

describe("the property type", () => {
  const keys = (type) => A.appSectionsFor(type, []).map((a) => a.key);
  it("decides which sections of the app the parts can be matched to: those of that type's own form", () => {
    assert.deepEqual(PROPERTY_TYPES, inspectionData.PROPERTY_TYPES.map((p) => p.title));
    for (const { id, title } of inspectionData.PROPERTY_TYPES.filter((p) => p.id !== "public_assets")) {
      const form = sectionsForNewInspection("dilapidation", id).map((s) => (s.key === "notes" ? "notes_defects" : s.key)).filter((k) => k !== "job-info" && k !== "description");
      assert.deepEqual(form.filter((k) => !keys(title).includes(k)), [], title);
    }
    assert.deepEqual(A.appSectionsFor("Public Assets", []).map((a) => a.label), ["Footpaths and Crossovers", "Nature Strip, Light Posts, Signage, Trees", "Kerbs and Channel", "Road Surface and Parking Bays", "Fencing / Walls along the laneway", "Laneway Surface", "Notes / Other"]);
    assert.doesNotMatch(JSON.stringify(A.appSectionsFor("Public Assets", [])), /Driveway|Roof|Internal|Pool/);
    // (Its form has no pool: that section is its offices.)
    assert.deepEqual(["Residential House", "Apartment", "Commercial Properties"].map((t) => A.appSectionsFor(t, []).find((a) => a.key === "pool_spa").label), ["Pool / Spa", "Pool / Spa", "Offices & Staff Facilities"]);
    for (const t of PROPERTY_TYPES) assert.equal(new Set(keys(t)).size, keys(t).length, t);
  });
  it("what the server suggests is in the list, for every heading of each type's template", () => {
    const headings = {
      "Residential House": [["EXTERNAL", "Driveway", "Paving and Paths", "Fences", "Retaining Walls", "Garage", "Pool", "Front Elevation", "Left Side Elevation", "Rear Elevation", "Roof Covering", "Chimneys"], ["INTERNAL", "Kitchen", "Bathroom"], ["NOTES", "NOTES"]],
      Apartment: [["EXTERNAL", "Driveway", "Paving", "Basement car parks", "Fences and Retaining Walls", "Loading Bay", "Front Elevation", "Roof Covering"], ["INTERNAL", "Lobby"], ["NOTES", "NOTES"]],
      "Commercial Properties": [["EXTERNAL", "Driveway", "Car Park", "Fences", "Retaining Walls", "Garage", "Front Elevation", "Roof Covering"], ["INTERNAL", "Warehouse", "Offices and Staff Facilities"], ["NOTES", "NOTES"]],
      "Public Assets": [["PART A: FRONTAGE TO PROJECT SITE", "Footpaths and Crossovers", "Nature strip, Light posts, Signage, Trees", "Kerbs and Channel", "Road surface and Parking bays"], ["PART B: LANEWAY/ROAD TO SIDE OR REAR OF PROJECT SITE", "Fencing / Walls along laneway - left side", "Light posts, Signage, Trees", "Laneway surface"], ["NOTES", "NOTES"]],
    };
    for (const [type, groups] of Object.entries(headings)) {
      const all = groups.flatMap(([group, ...titles]) => titles.map((title) => ({ title, app: S.suggestAppSection({ group, title }, type) })));
      assert.deepEqual(all.filter((x) => !keys(type).includes(x.app?.key)), [], type);
      const given = all.flatMap(({ title, app }) => (app.instance && app.instance !== title ? [[app.key, app.instance]] : []));
      for (const [key, instance] of given) assert.ok(A.appSectionsFor(type, []).find((a) => a.key === key).instances.includes(instance), `${type}: ${key} ${instance}`);
    }
  });
  it("a report uploaded before the type was asked for says itself what it is about", () => {
    assert.equal(A.appSectionsFor(null, [{ group: "PART A: FRONTAGE TO PROJECT SITE" }])[0].label, "Footpaths and Crossovers");
    assert.equal(A.appSectionsFor(null, [{ group: "EXTERNAL" }, { group: "NOTES" }])[0].label, "Driveway");
    assert.equal(A.appSectionName("laneway"), "Laneway Surface", "a match that is not in the list still has its name");
  });
  it("says so when the prior report is of another type of property", () => {
    const pdf = (...groups) => ({ originalPropertyType: null, sections: groups.map((group) => ({ group })) });
    const app = (originalPropertyType) => ({ originalPropertyType, sections: [{ group: "EXTERNAL" }] });
    assert.equal(A.otherTypeOfReport("Public Assets", pdf("EXTERNAL", "INTERNAL", "NOTES")), "This prior report is of a building, but the new inspection is of public assets.");
    assert.equal(A.otherTypeOfReport("Residential House", pdf("PART A: FRONTAGE TO PROJECT SITE", "NOTES")), "This prior report is of public assets, but the new inspection is of a residential house.");
    assert.equal(A.otherTypeOfReport("Apartment", app("Commercial Properties")), "This prior report is of a commercial property, but the new inspection is of an apartment.");
    for (const [type, prior] of [["Apartment", pdf("EXTERNAL")], ["Public Assets", pdf("PART B: LANEWAY")], ["Public Assets", pdf("NOTES")], ["Public Assets", pdf()], [null, pdf("EXTERNAL")], ["", pdf("EXTERNAL")], ["Apartment", app("Apartment")]]) assert.equal(A.otherTypeOfReport(type, prior), null, `${type}`);
  });
  it("can be changed: on the check page until it is sent, then in the list until its inspector has saved something", () => {
    const page = src("src/web/pages/postdilap/PriorReportPage.tsx");
    for (const box of ["data-prior-job-details", "data-prior-jobno", "data-prior-property", "data-prior-other-type", "data-send-other-type", "data-change-type"]) assert.ok(page.includes(box), box);
    assert.match(page, /value=\{original\.propertyType \?\? ""\} onChange=\{\(e\) => void save\(\{ propertyType: e\.target\.value \}\)\}/, "saved at once: the parts shown are the ones matched to it");
    assert.match(page, /jobNo: number && !original!\.jobs\.length \? number : undefined/, "not once it was sent");
    const sent = inspection({ status: "draft", submittedAt: null, priorReport: { id: "p1", jobNo: "V240301", dateText: null } });
    assert.equal(P.canChangePostType(sent), true);
    for (const over of [{ status: "submitted" }, { sections: [{ id: "s" }] }, { returned: { at: "x", byId: null, reason: "" } }, { priorReport: null }, { preparing: "draft" }]) assert.equal(P.canChangePostType({ ...sent, ...over }), false, JSON.stringify(over));
    Object.assign(globalThis.__newInspection, { inspections: [sent, inspection({ id: "i2" })], preparing: [] });
    const list = html(createElement(AdminInspections));
    assert.equal(list.match(/data-change-job/g).length, 1);
    assert.match(list, /data-not-started=""[^>]*>.*?Not started yet/);
    assert.deepEqual([...list.matchAll(/data-property-type=""[^>]*>([^<]*)</g)].map((m) => m[1]), ["Residential House", "Residential House"]);
    assert.doesNotMatch(src("src/web/pages/reviewer/ReviewerInspections.tsx"), /canChangePostType|InspectionType[^>]* property/);
  });
  it("one wording for looking at the original", () => {
    const page = src("src/web/pages/postdilap/PriorReportPage.tsx");
    assert.equal(page.match(/>\s*Compare with original\s*<\//g).length, 3, "the page's button, a section's and a paragraph's");
    for (const p of ["src/web/pages/postdilap/PriorReportPage.tsx", "src/web/postdilap/CompareWithOriginal.tsx"]) assert.doesNotMatch(src(p), /show(?:ing)? (?:in )?(?:the )?original\b/i, p);
  });
});

describe("where it used to be", () => {
  it("no menu item for anyone, and the old addresses lead to the list and to the report's page", () => {
    assert.doesNotMatch(src("src/web/components/WebLayout.tsx"), /post-dilapidation/i);
    const app = src("src/App.tsx");
    assert.match(app, /path="\/admin\/inspections\/prior-report\/:id" element=\{<PriorReportPage \/>\}/);
    assert.match(app, /path="\/admin\/inspections\/prior-report\/:id\/pdf" element=\{<PriorReportPdf \/>\}/);
    assert.equal(P.priorPdfPath("p1"), "/admin/inspections/prior-report/p1/pdf");
    assert.match(app, /path="\/admin\/post-dilapidation" element=\{<Navigate to=\{statusListPath\("admin", "preparing"\)\} replace \/>\}/);
    assert.match(app, /path="\/admin\/post-dilapidation\/:id" element=\{<OldPriorReportAddress \/>\}/);
    assert.match(app, /path="\/reviewer\/post-dilapidation\/\*" element=\{<Navigate to="\/reviewer\/inspections" replace \/>\}/);
    assert.equal(existsSync(resolve(webRoot, "src/web/pages/postdilap/PostDilapPages.tsx")), false);
  });
  it("its page takes the client's further concerns and the changes to the scope; what was in the way is not a field of its own", () => {
    const page = src("src/web/pages/postdilap/PriorReportPage.tsx");
    for (const box of ["data-prior-extras", "data-extra-concerns", "data-extra-scope"]) assert.ok(page.includes(box), box);
    assert.doesNotMatch(page, /obscured/i);
  });
  it("what is done to a prior report has a name in the audit log", () => {
    for (const action of ["original_uploaded", "original_replaced", "original_from_inspection", "original_reused", "original_checked", "original_reopened", "original_deleted", "job_created", "property_type_changed"]) assert.match(labelOf({ action: `post_dilapidation.${action}` }), /^(Prior report|Inspection used|Post-dilapidation)/, action);
  });
});
