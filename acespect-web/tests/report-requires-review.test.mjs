// Run with: npm test
// No report for an inspection that has not been reviewed yet: every section except Job Information must be approved. ONE rule
// (reportReview.ts), the same file in the web and the backend; the review page's Report button shows "Report can't be generated yet"
// instead of opening the report, and the report page shows the same message instead of the report and its download buttons.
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
const rule = await server.ssrLoadModule("/src/web/reportReview.ts");
const page = await server.ssrLoadModule("/src/web/reportPage.ts");
const { ReportNotReviewedDialog, ReportNotReviewedNotice } = await server.ssrLoadModule("/src/web/components/ReportNotReviewed.tsx");
const src = (p) => readFileSync(resolve(webRoot, p), "utf8");

const TITLE = "Report can't be generated yet";
const MESSAGE = "This inspection hasn't been reviewed yet. The report can be generated once the review is complete.";
const sec = (id, reviewStatus, name = id) => ({ id, key: id, name, reviewStatus });
const reviewed = { id: "ins-1", status: "submitted", sections: [sec("job-info", "pending", "Job Information"), sec("elevations", "approved", "Elevations"), sec("fences", "approved", "Fences")] };
const pending = { id: "ins-2", status: "approved", sections: [sec("job-info", "approved", "Job Information"), sec("elevations", "approved", "Elevations"), sec("fences", "pending", "Fences")] };
const revision = { id: "ins-3", status: "in-review", sections: [sec("driveway", "revision-requested", "Driveway"), sec("pool_spa", "approved", "Pool / Spa")] };

describe("one rule, shared with the server", () => {
  it("the web and backend copies of reportReview.ts are the same file", () => {
    assert.equal(src("src/web/reportReview.ts"), readFileSync(resolve(webRoot, "../acespect-backend/src/lib/reportReview.ts"), "utf8"));
  });

  it("reviewed only when every section except Job Information is approved; the inspection status plays no part", () => {
    assert.deepEqual(rule.reportReview(reviewed), { reviewed: true, notApproved: [] });
    assert.deepEqual(rule.reportReview(pending), { reviewed: false, notApproved: ["Fences"] }, "pending section, even with status approved");
    assert.deepEqual(rule.reportReview(revision), { reviewed: false, notApproved: ["Driveway"] }, "revision requested");
    assert.equal(rule.reportReview({ sections: [sec("job-info", "revision-requested")] }).reviewed, true, "Job Information is ignored");
    assert.equal(rule.reportReview({ sections: [{ key: "elevations", name: "Elevations", reviewStatus: "APPROVED" }] }).reviewed, true, "server values");
  });
});

describe("the review page's Report button", () => {
  it("not reviewed: the report is NOT opened; the dialog is given the sections not approved yet", () => {
    for (const ins of [pending, revision]) {
      const opened = [];
      let shown = null;
      const result = page.requestReport(ins, { open: (id) => opened.push(id), blocked: (names) => { shown = names; } });
      assert.equal(result, false);
      assert.deepEqual(opened, [], "no report opened");
      assert.deepEqual(shown, rule.reportReview(ins).notApproved);
    }
  });

  it("reviewed: opens the report as before, no dialog", () => {
    const opened = [];
    let shown = null;
    assert.equal(page.requestReport(reviewed, { open: (id) => opened.push(id), blocked: (names) => { shown = names; } }), true);
    assert.deepEqual(opened, ["ins-1"]);
    assert.equal(shown, null);
  });

  it("the button goes through requestReport, opens the report only from its `open`, and shows the dialog from `blocked`", () => {
    const view = src("src/web/pages/reviewer/ReviewerFormView.tsx");
    assert.match(view, /requestReport\(inspection, \{\s*open: \(id\) => \{ if \(!openReportPage\(id\)\) navigate\(reportPagePath\(id\)\); \},\s*blocked: setNotReviewed,\s*\}\);/);
    assert.equal(view.match(/openReportPage\(/g).length, 1, "the report page is opened nowhere else");
    assert.match(view, /\{notReviewed && <ReportNotReviewedDialog notApproved=\{notReviewed\} onClose=\{\(\) => setNotReviewed\(null\)\} \/>\}/);
    const button = view.slice(view.indexOf("requestReport(inspection, {") - 400, view.indexOf("requestReport(inspection, {") + 400);
    assert.doesNotMatch(button, /\balert\(|confirm\(/, "a dialog, not a browser alert");
  });
});

describe("the dialog", () => {
  const render = (names) => renderToStaticMarkup(createElement(ReportNotReviewedDialog, { notApproved: names, onClose: () => {} }));

  it("title, message, the sections not approved yet, and one button: OK", () => {
    const html = render(["Fences", "Driveway"]);
    assert.match(html, /role="dialog"/);
    assert.match(html, /aria-modal="true"/);
    assert.ok(html.includes(TITLE.replace("'", "&#x27;")), "title");
    assert.ok(html.includes(MESSAGE.replace("'", "&#x27;")), "message");
    assert.match(html, /<li>Fences<\/li><li>Driveway<\/li>/);
    assert.equal(html.match(/<button/g).length, 1, "one button");
    assert.match(html, /<button[^>]*data-report-not-reviewed-ok=""[^>]*>OK<\/button>/);
    assert.doesNotMatch(html, /\+\d+ more/);
    assert.doesNotMatch(html, /anyway|href=/i, "no override, no link to the report");
  });

  it("at most 8 sections, then +N more", () => {
    const names = Array.from({ length: 11 }, (_, i) => `Section ${i + 1}`);
    const html = render(names);
    assert.equal(html.match(/<li>/g).length, 8);
    assert.ok(html.includes("<li>Section 8</li>") && !html.includes("<li>Section 9</li>"));
    assert.match(html, />\+3 more</);
  });
});

describe("the report page (/report/:id) opened directly", () => {
  it("shows the same message and list in place of the report", () => {
    const html = renderToStaticMarkup(createElement(ReportNotReviewedNotice, { notApproved: ["Fences"] }));
    assert.match(html, /role="alert"/);
    assert.ok(html.includes(TITLE.replace("'", "&#x27;")) && html.includes(MESSAGE.replace("'", "&#x27;")));
    assert.match(html, /<li>Fences<\/li>/);
    assert.doesNotMatch(html, /<button/);
  });

  it("no report body and no download buttons unless reviewed; the downloads refuse too; the printer is not asked (server checks first)", () => {
    const view = src("src/web/pages/ReportView.tsx");
    assert.match(view, /const review = printer \? null : reportReview\(inspection\);/);
    assert.match(view, /const showReport = reportLock === "unlocked" && !review\?\.notApproved\.length;/);
    assert.match(view, /\{showReport && \(<>\s*<button\s*onClick=\{\(\) => handleDownload\("pdf"\)\}/, "Download PDF / Word / Print only when shown");
    assert.match(view, /\{ready && !downloading && showReport && \(/);
    assert.match(view, /\{\/\* The document page[^*]*\*\/\}\s*\{showReport && \(\s*<div\s*className="report-page"/, "the report body only when shown");
    assert.match(view, /\{reportLock === "unlocked" && review && !review\.reviewed && <ReportNotReviewedNotice notApproved=\{review\.notApproved\} \/>\}/);
    assert.match(view, /if \(!id \|\| reportLock !== "unlocked" \|\| \(inspection && !printer && !reportReview\(inspection\)\.reviewed\)\) return;/);
    // The final-version lock is untouched: its own message still shows first while locked.
    assert.match(view, /\{reportLock !== "unlocked" && \(\s*<div className="report-toolbar" data-report-lock=\{reportLock\}/);
  });
});
