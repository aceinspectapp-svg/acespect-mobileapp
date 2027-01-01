// A job number that has already been used: the office is warned while it is typed, and an admin other than the person who asks approves using it
// again. The server's part, which has the last word: backend modules/jobNumbers.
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
const [ADA, CLARE] = [{ id: "a1", name: "Ada Office", role: "admin" }, { id: "c1", name: "Clare Desk", role: "client-services" }];
// The signed-in person's data, as the pages read it.
globalThis.__jobNumbers = { inspections: [], preparing: [], users: [ADA, CLARE], refresh: async () => undefined, reloadPreparing: async () => undefined, getUser: () => undefined, currentUser: ADA };
const stub = { name: "app-data", enforce: "pre", load: (id) => (/\/src\/web\/data\.tsx$/.test(id.replace(/\\/g, "/")) ? "export const useAppData = () => globalThis.__jobNumbers;" : undefined) };
const pagesRouter = { name: "pages-router", resolveId: (id) => (id === "virtual:pages-router" ? id : null), load: (id) => (id === "virtual:pages-router" ? 'export { MemoryRouter } from "react-router";' : null) };
const server = await createTestServer({ root: webRoot, plugins: [stub, pagesRouter], server: { fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{"jsx":"react-jsx"}}' } });
after(() => server.close());
globalThis.localStorage ??= { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

const { MemoryRouter } = await server.ssrLoadModule("virtual:pages-router");
const J = await server.ssrLoadModule("/src/web/jobNumbers.ts");
const { NumberUsedNote, NumberReason } = await server.ssrLoadModule("/src/web/components/NumberUsedNote.tsx");
const { NumberRequests } = await server.ssrLoadModule("/src/web/components/NumberRequests.tsx");
const { labelOf } = await server.ssrLoadModule("/src/web/auditApi.ts");
const R = await server.ssrLoadModule(resolve(webRoot, "../acespect-backend/src/modules/jobNumbers/jobNumbers.rules.ts").replaceAll("\\", "/"));

const html = (el) => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ["/admin/inspections?status=draft"] }, el)).replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
const words = (markup) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const place = (over = {}) => ({ kind: "inspection", id: "i1", jobNo: "VIC-261204", type: "Dilapidation", propertyType: "Residential House", stageId: null, client: "Jane Lee", address: "1 Test St, Geelong", status: "submitted", returned: false, preparing: null, ...over });
const request = (over = {}) => ({
  id: "r1", kind: "new", status: "pending", jobNo: "VIC-261204", reason: "", note: "", askedAt: "2027-01-01T01:00:00.000Z", askedBy: "Clare Desk", decidedBy: null, type: "Dilapidation", propertyType: "Public Assets", stageId: null,
  client: "A Council", address: "8 Kerb St", inspector: "Sam Lee", reportId: null, mine: false, mayDecide: true, ...over,
});
const as = (who, work) => { globalThis.__jobNumbers.currentUser = who; try { return work(); } finally { globalThis.__jobNumbers.currentUser = ADA; } };

describe("where a number is used", () => {
  it("names what it is, where, for whom and how far it is", () => {
    assert.equal(J.placeText(place()), "Dilapidation, Residential House · 1 Test St, Geelong · Jane Lee · Submitted");
    assert.equal(J.placeText(place({ type: "Construction Stage", stageId: "slab", status: "draft", returned: true })), "Construction Stage, Residential House, Slab Down · 1 Test St, Geelong · Jane Lee · Returned to inspector");
    assert.equal(J.placeText(place({ kind: "preparing", propertyType: "", client: "", address: "V1 report.pdf", status: "draft", preparing: "checked" })), "Dilapidation · V1 report.pdf · Checked, not sent");
    assert.equal(J.placeText(place({ kind: "prior", status: null })), "A prior report that was uploaded · 1 Test St, Geelong · Jane Lee");
  });
});

describe("under the job number", () => {
  const note = (check, over = {}, who = ADA) => as(who, () => html(createElement(NumberUsedNote, { check: check && { places: [], needsApproval: false, request: null, ...check }, ...over }, createElement(NumberReason, { value: "", disabled: false, onChange() {} }))));
  it("says nothing while it is not known, or free", () => {
    assert.deepEqual([note(null), note({})], ["", ""]);
  });
  it("warns with where it is used, and that somebody else has to approve it", () => {
    const used = note({ places: [place(), place({ id: "i2", client: "" })], needsApproval: true }, { onCopy() {} });
    assert.match(words(used), /^This job number has already been used\. Another admin has to approve using it again\. VIC-261204 · Dilapidation, Residential House · 1 Test St, Geelong · Jane Lee · Submitted Copy client and address VIC-261204 · Dilapidation, Residential House · 1 Test St, Geelong · Submitted Why use it again\? \(optional, the admin reads it\)$/);
    assert.equal(used.match(/data-copy-job/g).length, 1, "not of one without a client");
    assert.match(used, /data-number-used="used"/);
    assert.match(words(note({ places: [place()], needsApproval: true }, {}, CLARE)), /^This job number has already been used\. An admin has to approve using it again\. VIC-261204 [^C]*$/, "nothing to copy into: no button for it");
    assert.match(words(note({ places: [place()], needsApproval: true }, { later: "You ask for that on the next page." })), /has to approve using it again before the job can be sent\. You ask for that on the next page\. VIC-261204/);
    assert.match(words(note({ places: [1, 2, 3, 4, 5].map((n) => place({ id: `n${n}` })), needsApproval: true })), / 2 more with this number\. Why use it again/);
  });
  it("the stages of one building share a number: no approval is asked for", () => {
    const stages = note({ places: [place({ type: "Construction Stage", stageId: "slab" })] });
    assert.match(stages, /data-number-used="stages"/);
    assert.match(words(stages), /^This job number is already in the app, for another stage of the same building\. You can use it for this stage too\. VIC-261204 · Construction Stage, Residential House, Slab Down/);
    assert.equal(note({ places: [place()] }), "", "a job that is being changed, and has shared its number all along");
  });
  it("once it was asked: that it waits, and the answer", () => {
    const used = { places: [place()], needsApproval: true };
    const waiting = note({ ...used, request: request({ mine: true }) });
    assert.match(words(waiting), /Waiting for approval: you asked on .*\d/);
    assert.doesNotMatch(waiting, /data-number-reason/, "nothing to ask a second time");
    assert.match(words(note({ ...used, request: request() })), /Waiting for approval: Clare Desk asked on/);
    const declined = note({ ...used, request: request({ status: "declined", decidedBy: "Bob Admin", note: "That is the Geelong job." }) });
    assert.match(words(declined), /Declined by Bob Admin\. Use another number, or ask again\. Reason: That is the Geelong job\. Why use it again/);
    assert.equal(words(note({ places: [place()], request: request({ status: "approved", decidedBy: "Bob Admin" }) })), "✓ Bob Admin approved using VIC-261204 again.");
    assert.equal(words(note({ places: [place()], request: request({ status: "approved", decidedBy: "Bob Admin", note: "Second visit" }) })), "✓ Bob Admin approved using VIC-261204 again: “Second visit”");
  });
});

describe("the list of requests, on Inspections and the admin's dashboard", () => {
  const panel = (requests, who = ADA) => as(who, () => html(createElement(NumberRequests, { requests, reload() {}, onDone() {} })));
  const buttons = (markup) => [...markup.matchAll(/<button[^>]*>([^<]*)</g)].map((m) => m[1]);
  it("is not there while there are none", () => assert.equal(panel([]), ""));
  it("an admin approves or declines: what is asked for, by whom, why, and where the number is used", () => {
    const one = panel([request({ reason: "A second visit", places: [place()] })]);
    assert.match(words(one), /^Job numbers used again Clare Desk asks to use VIC-261204 again, for Dilapidation, Public Assets · 8 Kerb St · A Council · Sam Lee\. Reason: A second visit It is used in: VIC-261204 · Dilapidation, Residential House · 1 Test St, Geelong · Jane Lee · Submitted Decline Approve and send to Sam Lee$/);
    assert.deepEqual(buttons(panel([request({ kind: "change" })])), ["Decline", "Approve the change"]);
    assert.match(words(panel([request({ kind: "change" })])), /Sam Lee \(a change of a job that was sent\)\./);
    assert.deepEqual(buttons(panel([request({ kind: "post", inspector: null, reportId: "p1" })])), ["Decline", "Approve"]);
    assert.match(words(panel([request({ kind: "post", inspector: null })])), /for a post-dilapidation, Public Assets · 8 Kerb St · A Council\./);
  });
  it("nobody answers their own: they can only withdraw it", () => {
    const own = panel([request({ mine: true, mayDecide: false })]);
    assert.deepEqual(buttons(own), ["Withdraw"]);
    assert.match(words(own), /You asked to use VIC-261204 again, .* Another admin has to approve it\./);
    assert.match(words(panel([request({ mine: true, mayDecide: false })], CLARE)), / An admin has to approve it\./);
    assert.deepEqual([R.mayDecide({ id: "a1", role: "ADMIN" }, { askedById: "c1", status: "pending" }), R.mayDecide({ id: "a1", role: "ADMIN" }, { askedById: "a1", status: "pending" }), R.mayDecide({ id: "c2", role: "CLIENT_SERVICES" }, { askedById: "c1", status: "pending" })], [true, false, false], "the server says so");
  });
  it("who asked is told the answer, until they press OK", () => {
    const told = (over) => panel([request({ mine: true, mayDecide: false, decidedBy: "Bob Admin", ...over })], CLARE);
    assert.match(words(told({ status: "approved" })), /Bob Admin approved VIC-261204 for Dilapidation, Public Assets · 8 Kerb St · A Council · Sam Lee\. The job was sent to Sam Lee\. OK$/);
    assert.match(words(told({ status: "approved", kind: "change" })), /The job was changed\. OK$/);
    assert.match(words(told({ status: "declined", note: "Use the next number" })), /Bob Admin declined VIC-261204 for .* · Sam Lee\. The job was not made\. Reason: Use the next number OK$/);
    const post = told({ status: "approved", kind: "post", inspector: null, reportId: "p1" });
    assert.match(words(post), /Send it to an inspector from its page\. Open its page OK$/);
    assert.match(post, /href="\/admin\/inspections\/prior-report\/p1"/);
  });
});

describe("what the windows do with it", () => {
  const calls = [];
  const during = async (work, answer = {}) => {
    const real = globalThis.fetch;
    globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } }); };
    calls.length = 0;
    try { await work(); } finally { globalThis.fetch = real; }
    return calls.map((c) => { const u = new URL(c.url); return [c.init?.method ?? "GET", u.pathname.replace("/api/v1", "") + u.search, typeof c.init?.body === "string" ? JSON.parse(c.init.body) : undefined]; });
  };
  const job = { typeId: "construction_stage", propertyId: "apartment", stageId: "slab", jobNo: "VIC-1", client: "A", address: "1 Test St", date: "", inspectorId: "u1" };
  it("the server is asked about the number with the job it is for", async () => {
    const sent = await during(async () => {
      await J.jobNumbersApi.check({ jobNo: "VIC-26 & 1", stageId: "slab", address: "1 Test St", inspectionId: undefined });
      await J.jobNumbersApi.ask({ kind: "new", job }, "A second visit");
      await J.jobNumbersApi.ask({ kind: "change", inspectionId: "i1", job: { ...job, typeId: "pre_purchase", stageId: "", date: "2027-01-02" } }, "");
      await J.jobNumbersApi.ask({ kind: "post", reportId: "p1", jobNo: "V1" }, "");
      await J.jobNumbersApi.decide("r1", false, "No");
      await J.jobNumbersApi.dismiss("r1");
    });
    assert.deepEqual(sent, [
      ["GET", "/job-numbers/check?jobNo=VIC-26+%26+1&stageId=slab&address=1+Test+St", undefined],
      ["POST", "/job-numbers/requests", { kind: "new", job: { ...job, date: null }, reason: "A second visit" }],
      ["POST", "/job-numbers/requests", { kind: "change", inspectionId: "i1", job: { ...job, typeId: "pre_purchase", stageId: null, date: "2027-01-02" }, reason: "" }],
      ["POST", "/job-numbers/requests", { kind: "post", reportId: "p1", jobNo: "V1", reason: "" }],
      ["POST", "/job-numbers/requests/r1/decide", { approve: false, note: "No" }],
      ["DELETE", "/job-numbers/requests/r1", undefined],
    ]);
  });
  it("when the server knows better than the window, the window looks again and says what to do", () => {
    let looked = 0;
    const problem = (code, message = "From the server.") => J.numberProblem(Object.assign(new Error(message), { code }), () => looked++);
    assert.match(problem("NUMBER_USED"), /already been used\. Ask for approval, or use another number\.$/);
    assert.match(problem("NUMBER_FREE"), /without approval\. Send the job\.$/);
    assert.equal(looked, 2);
    assert.deepEqual([problem("ALREADY_SENT"), problem(undefined, ""), looked], ["From the server.", "That did not work.", 2]);
  });
  it("all three ask for approval instead of sending, and only the office has the list of requests", () => {
    for (const [file, button] of [["components/NewInspectionDialog.tsx", "Send to inspector"], ["components/ChangeOfficeJobDialog.tsx", "Save changes"], ["pages/postdilap/PriorReportPage.tsx", "Send"]]) {
      const window = src(`src/web/${file}`);
      assert.ok(window.includes(`asks ? "Ask for approval" : "${button}"`), file);
      assert.match(window, /jobNumbersApi\.ask\(\{ kind: /, file);
    }
    for (const p of ["admin/AdminInspections.tsx", "admin/AdminDashboard.tsx"]) assert.match(src(`src/web/pages/${p}`), /<NumberRequests \{\.\.\.numbers\} onDone=\{setNotice\} \/>/, p);
    for (const p of ["reviewer/ReviewerDashboard.tsx", "reviewer/ReviewerInspections.tsx", "inspector/InspectorDashboard.tsx"]) assert.doesNotMatch(src(`src/web/pages/${p}`), /NumberRequests/, p);
  });
  it("what was done has a name in the audit log", () => {
    for (const action of ["requested", "approved", "declined", "withdrawn"]) assert.match(labelOf({ action: `job_number.${action}` }), /job number again/, action);
  });
});
