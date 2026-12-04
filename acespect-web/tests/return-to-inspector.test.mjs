// Run with: npm test
// "Return to inspector": the assigned reviewer (or an admin) sends a submitted inspection back to its inspector with a reason. It becomes a
// draft again (still held by that reviewer), shows as "Returned to inspector", is read-only for the reviewer, and the inspector sees why.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const queue = await server.ssrLoadModule("/src/web/reviewerQueue.ts");
const data = await server.ssrLoadModule("/src/web/mockData.ts");
const { ReturnToInspectorDialog } = await server.ssrLoadModule("/src/web/components/ReturnToInspectorDialog.tsx");
const src = (p) => readFileSync(resolve(webRoot, p), "utf8");

const ins = (over = {}) => ({ id: "i", reviewerId: "r1", status: "in-review", returned: null, sections: [], ...over });
const returnedIns = (over = {}) => ins({ status: "draft", returned: { at: "2026-12-04T01:00:00.000Z", byId: "r1", reason: "Retake photos", revisions: [] }, ...over });
const rev1 = { id: "r1", role: "reviewer" };
const rev2 = { id: "r2", role: "reviewer" };
const admin = { id: "a", role: "admin" };

describe("who may return an inspection", () => {
  it("the assigned reviewer or an admin, once it has been sent for review, while the report is not locked", () => {
    assert.equal(queue.canReturnToInspector(rev1, ins(), false), true);
    assert.equal(queue.canReturnToInspector(admin, ins({ reviewerId: "r2" }), false), true);
    assert.equal(queue.canReturnToInspector(rev2, ins(), false), false);
    assert.equal(queue.canReturnToInspector({ id: "i", role: "inspector" }, ins(), false), false);
    assert.equal(queue.canReturnToInspector(rev1, ins(), true), false, "locked");
    assert.equal(queue.canReturnToInspector(rev1, returnedIns(), false), false, "already with the inspector");
    for (const status of ["submitted", "in-review", "approved", "rejected"]) assert.equal(queue.canReturnToInspector(rev1, ins({ status }), false), true, status);
  });
});

describe("how a returned inspection shows", () => {
  it("badge: Returned to inspector for a returned draft only", () => {
    assert.equal(data.statusConfigOf(returnedIns()).label, "Returned to inspector");
    assert.equal(data.statusConfigOf(ins({ status: "draft" })).label, "Draft");
    assert.equal(data.statusConfigOf(ins()).label, "In Review");
    assert.equal(data.isReturned(returnedIns()), true);
    assert.equal(data.isReturned(ins({ status: "submitted", returned: { at: "x", byId: null, reason: "" } })), false);
  });

  it("stays in the reviewer's own list while the inspector has it; other drafts never reach reviewers", () => {
    const list = [ins({ id: "a" }), returnedIns({ id: "b" }), ins({ id: "c", status: "draft" }), returnedIns({ id: "d", reviewerId: "r2" }), ins({ id: "e", reviewerId: null })];
    const q = queue.splitReviewerQueue(list, "r1");
    assert.deepEqual(q.mine.map((i) => i.id), ["a", "b"]);
    assert.deepEqual(q.unassigned.map((i) => i.id), ["e"]);
    assert.deepEqual(q.others.map((i) => i.id), []);
  });

  it("is read-only for the reviewer and says why; the inspector's editor and dashboard show the reason", () => {
    const view = src("src/web/pages/reviewer/ReviewerFormView.tsx");
    assert.match(view, /const canEdit = canEditInspection\(currentUser, inspection\) && !returned;/);
    assert.match(view, /data-returned-banner/);
    assert.match(view, /data-return-open/);
    assert.match(view, /api\.returnToInspector\(inspection\.id, reason\)/);
    assert.match(src("src/web/pages/inspector/InspectorFormEditor.tsx"), /data-returned-banner[\s\S]*inspection\.returned\.reason[\s\S]*revisions/);
    assert.match(src("src/web/pages/inspector/InspectorDashboard.tsx"), /data-returned-note[\s\S]*Returned for changes/);
    assert.match(src("src/web/api.ts"), /\/web\/inspections\/\$\{id\}\/return-to-inspector`, \{ method: "POST", body: JSON\.stringify\(\{ reason \}\) \}/);
  });
});

describe("the Return to inspector dialog", () => {
  const render = (props = {}) => renderToStaticMarkup(createElement(ReturnToInspectorDialog, { jobNo: "V-1", inspectorName: "Ada", revisions: [], onConfirm: async () => {}, onClose: () => {}, ...props }));

  it("names the job and inspector, needs a reason before it can be sent", () => {
    const html = render();
    assert.match(html, /Return V-1 to Ada/);
    assert.match(html, /data-return-reason/);
    assert.match(html, /<button[^>]*data-return-confirm=""[^>]*disabled=""/, "disabled while the reason is empty");
    assert.match(html, /maxLength="2000"/);
    assert.doesNotMatch(html, /data-return-revisions/);
  });

  it("lists the sections marked Revision requested, with their comments", () => {
    const html = render({ revisions: [{ name: "Driveway", comment: "Photo 12 is blurry" }, { name: "Fences", comment: "" }] });
    assert.match(html, /data-return-revisions/);
    assert.match(html, /<li>Driveway: Photo 12 is blurry<\/li>/);
    assert.match(html, /<li>Fences<\/li>/);
  });
});
