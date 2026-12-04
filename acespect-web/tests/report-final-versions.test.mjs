// Run with: npm test
// "Final Report Versions" on the report page: hand-edited Word reports uploaded per inspection, kept as versions (src/web/finalReports.ts,
// src/web/components/FinalReportVersions.tsx). Admin and reviewer only; Version 0 is the live report, downloaded with the page's existing
// Download Word (report-jobs) flow; "Save as a new version?" is asked only once something has been uploaded.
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
const { FinalReportVersions } = await server.ssrLoadModule("/src/web/components/FinalReportVersions.tsx");
const fr = await server.ssrLoadModule("/src/web/finalReports.ts");
const viewerModule = await server.ssrLoadModule("/src/web/components/FinalVersionPdfViewer.tsx");

const src = (p) => readFileSync(resolve(webRoot, p), "utf8");
const component = src("src/web/components/FinalReportVersions.tsx");
const reportView = src("src/web/pages/ReportView.tsx");
const render = (role, extra = {}) =>
  renderToStaticMarkup(createElement(FinalReportVersions, { inspectionId: "i1", role, onDownloadLive: () => undefined, liveBusy: false, ...extra }));
const version = (n, current = false) => ({ id: `v${n}`, versionNumber: n, fileName: `v${n}.docx`, sizeBytes: 1000, note: null, uploadedAt: "2026-11-27T04:05:00.000Z", uploadedBy: { id: "u", name: "Ada", email: "ada@example.test" }, current });

describe("who sees Final Report Versions", () => {
  it("renders for admin and reviewer", () => {
    for (const role of ["admin", "reviewer"]) {
      const html = render(role);
      assert.match(html, /Final Report Versions/, role);
      assert.match(html, /data-final-upload/, role);
      assert.equal(fr.canSeeFinalVersions(role), true);
    }
  });

  it("renders nothing for an inspector, or any other role (the web app maps CLIENT and FIELD_USER to inspector)", () => {
    for (const role of ["inspector", "client", "field_user", "", null, undefined]) {
      assert.equal(render(role), "", String(role));
      assert.equal(fr.canSeeFinalVersions(role), false, String(role));
    }
  });

  it("is on the report page, beside the download buttons, and never in the PDF / Word file the server makes from that page", () => {
    assert.match(reportView, /<FinalReportVersions inspectionId=\{inspection\.id\} role=\{currentUser\.role\}/);
    assert.match(reportView, /\{currentUser && !\(typeof navigator !== "undefined" && navigator\.webdriver\) && \(\s*<FinalReportVersions/);
    assert.ok(reportView.indexOf("<FinalReportVersions") < reportView.indexOf('className="report-page"'), "above the document, under the toolbar");
    assert.match(component, /className="report-toolbar" data-final-report-versions=""/, "hidden when printing");
  });
});

describe("Version 0 uses the existing generate / download flow", () => {
  it("its Download is the page's own Download Word (report-jobs), not a stored file", () => {
    assert.match(reportView, /onDownloadLive=\{\(\) => handleDownload\("docx"\)\} liveBusy=\{downloading\}/);
    const html = render("admin");
    assert.match(html, /data-final-version="0"/);
    assert.match(html, /System generated \(live\)/);
    assert.match(component, /data-final-live="" onClick=\{onDownloadLive\}/);
  });

  it("the existing Download PDF / Download Word buttons are unchanged", () => {
    assert.match(reportView, /onClick=\{\(\) => handleDownload\("pdf"\)\}/);
    assert.match(reportView, /onClick=\{\(\) => handleDownload\("docx"\)\}/);
    assert.match(reportView, /await openReportFile\(id, format, reportFileName\(/);
  });
});

describe('"Save as a new version?"', () => {
  it("is not asked for the first upload, and is asked for every later one", () => {
    assert.equal(fr.asksNewVersion([]), false);
    assert.equal(fr.asksNewVersion([version(1, true)]), true);
    assert.equal(fr.asksNewVersion([version(2, true), version(1)]), true);
    // The upload button asks only when asksNewVersion says so; otherwise it sends straight away with no choice (the server saves Version 1).
    assert.match(component, /if \(asksNewVersion\(versions\)\) setQuestion\(\{ file, note, latest \}\);\s*else void send\(file, note, latest\);/);
  });

  it("Yes saves the next version, No replaces the latest", () => {
    assert.match(component, /data-final-answer="yes" onClick=\{\(\) => void send\(question\.file, question\.note, question\.latest, "new"\)\}/);
    assert.match(component, /data-final-answer="no" onClick=\{\(\) => void send\(question\.file, question\.note, question\.latest, "replace"\)\}/);
    assert.equal(fr.latestVersionNumber([version(2, true), version(1)]), 2);
    assert.equal(fr.latestVersionNumber([]), 0);
  });

  it("is not on the page until a later upload is started", () => {
    assert.doesNotMatch(render("admin"), /Save as a new version\?/);
  });
});

describe("file checks and display", () => {
  it("accepts .docx up to 50 MB only", () => {
    assert.equal(fr.fileProblem({ name: "Report.DOCX", size: 1000 }), null);
    assert.equal(fr.fileProblem({ name: "Report.docx", size: 50 * 1024 * 1024 }), null);
    assert.match(fr.fileProblem({ name: "Report.docx", size: 50 * 1024 * 1024 + 1 }), /larger than 50 MB/);
    for (const name of ["Report.pdf", "Report.doc", "Report.docm", "Report.docx.exe"]) assert.match(fr.fileProblem({ name, size: 10 }), /Only Word \(\.docx\)/, name);
  });

  it("shows Melbourne time whatever the viewer's time zone", () => {
    assert.match(fr.formatMelbourne("2026-11-27T04:05:00.000Z"), /27 Nov 2026,? 3:05\s?pm AEDT/i);
    assert.match(fr.formatMelbourne("2026-07-01T04:05:00.000Z"), /1 July? 2026,? 2:05\s?pm AEST/i);
  });

  it("sizes read naturally", () => {
    assert.equal(fr.formatSize(512), "512 B");
    assert.equal(fr.formatSize(2048), "2 KB");
    assert.equal(fr.formatSize(5.5 * 1024 * 1024), "5.5 MB");
  });

  it("the upload reports its progress and downloads go through the API, never a storage link", () => {
    const api = src("src/web/finalReports.ts");
    assert.match(api, /xhr\.upload\.onprogress/);
    assert.match(api, /\/final-versions`/);
    assert.doesNotMatch(api, /blob\.core\.windows\.net|sas|sig=/i);
  });
});

describe("collapsible version list", () => {
  const list = [version(4, true), version(3), version(1)];
  it("is collapsed by default to the Current final (Version 0 is always shown)", () => {
    assert.match(component, /const \[expanded, setExpanded\] = useState\(false\);/);
    assert.deepEqual(fr.visibleVersions(list, false).map((v) => v.versionNumber), [4]);
    assert.match(render("admin"), /data-final-version="0"/);
  });

  it('"Show all versions (n)" shows the rest, and collapses them again', () => {
    assert.equal(fr.toggleLabel(list, false), "Show all versions (3)");
    assert.deepEqual(fr.visibleVersions(list, true).map((v) => v.versionNumber), [4, 3, 1]);
    assert.equal(fr.toggleLabel(list, true), "Hide older versions");
    assert.equal(fr.toggleLabel([version(1, true)], false), null, "no toggle when there is nothing more");
    assert.equal(fr.toggleLabel([], false), null);
    assert.match(component, /data-final-toggle="" aria-expanded=\{expanded\} onClick=\{\(\) => setExpanded\(\(x\) => !x\)\}/);
  });

  it("remembers the choice only for the open page (no storage)", () => {
    assert.doesNotMatch(component, /localStorage|sessionStorage|indexedDB/);
  });
});

describe("deleting a version", () => {
  it("is offered to admins only (the server refuses everyone else)", () => {
    assert.equal(fr.canDeleteFinalVersions("admin"), true);
    for (const role of ["reviewer", "inspector", undefined]) assert.equal(fr.canDeleteFinalVersions(role), false, String(role));
    assert.match(component, /canDelete=\{canDeleteFinalVersions\(role\)\}/);
    assert.match(component, /\{canDelete && \(\s*<button type="button" data-final-delete=\{v\.versionNumber\}/);
  });

  it("is on uploaded versions only, never on Version 0", () => {
    const v0 = component.slice(component.indexOf('data-final-version="0"'));
    assert.doesNotMatch(v0, /data-final-delete/);
  });

  it("asks first, naming the version", () => {
    assert.match(component, /Delete Version \{confirmDelete\.versionNumber\} \(\{confirmDelete\.fileName\}\)\?/);
    assert.match(component, /data-final-delete-yes="" disabled=\{deleting\} onClick=\{\(\) => void remove\(confirmDelete\)\}/);
    assert.match(src("src/web/finalReports.ts"), /method: "DELETE"/);
  });
});

describe("no job number", () => {
  it('says "No job number: saved under Unassigned"', () => {
    assert.match(component, /\{unassigned && <p data-final-unassigned="" [^>]*>No job number: saved under Unassigned<\/p>\}/);
  });
});

describe("the generated report is locked once a final version exists", () => {
  it("the report page asks the server and starts closed (nothing rendered until it knows)", () => {
    assert.match(reportView, /getReportLock\(id\)\.then\(/);
    assert.match(reportView, /useState<"checking" \| "locked" \| "unlocked" \| "error">\(printer \? "unlocked" : "checking"\)/);
  });

  it("hides Download PDF / Download Word / Print while locked", () => {
    const start = reportView.indexOf('{reportLock === "unlocked" && (<>');
    const end = reportView.indexOf("</>)}", start);
    assert.ok(start > 0 && end > start);
    const guarded = reportView.slice(start, end);
    for (const b of ['handleDownload("pdf")', 'handleDownload("docx")', "window.print()"]) assert.ok(guarded.includes(b), b);
    assert.match(reportView, /if \(!id \|\| reportLock !== "unlocked"\) return;/, "and the download itself refuses");
  });

  it("shows the lock message and does not render the report body", () => {
    assert.match(reportView, /\{reportLock === "locked" \? \(/);
    assert.match(reportView, /data-report-locked-message="" [^>]*>\{REPORT_LOCKED_MESSAGE\}/);
    assert.equal(fr.REPORT_LOCKED_MESSAGE, "A final report has been uploaded for this inspection. Download it from Final Report Versions.");
    const body = reportView.indexOf('className="report-page"');
    const guard = reportView.lastIndexOf('{reportLock === "unlocked" && (', body);
    assert.ok(guard > 0 && body - guard < 200, "the document page is inside the unlocked guard");
  });

  it("Final Report Versions stays, with the uploads downloadable and Version 0 locked", () => {
    assert.match(component, /Locked: a final version has been uploaded/);
    assert.match(component, /data-final-live="" onClick=\{onDownloadLive\} disabled=\{locked \|\| liveBusy\}/);
    assert.match(reportView, /onLockChange=\{\(locked\) => setReportLock\(locked \? "locked" : "unlocked"\)\}/);
    const lockedBox = reportView.indexOf("data-report-lock=");
    assert.ok(reportView.indexOf("<FinalReportVersions") < lockedBox, "the section is shown above the lock message");
  });
});

describe("only the current final can be downloaded; older versions are history", () => {
  const row = (n, status) => ({ ...version(n, status === "current"), status });
  it("a Download button only on the current final", () => {
    assert.equal(fr.canDownload(row(3, "current")), true);
    assert.equal(fr.canDownload(row(2, "superseded")), false);
    assert.equal(fr.canDownload(row(1, "expired")), false);
    assert.match(component, /\{canDownload\(v\) && \(\s*<button type="button" data-final-download=\{v\.versionNumber\}/);
  });

  it('older rows say "Superseded", or "Expired" once the file is gone, and keep uploader, date, size and note', () => {
    assert.equal(fr.statusOf(row(2, "superseded")), "superseded");
    assert.equal(fr.statusOf(row(1, "expired")), "expired");
    assert.equal(fr.statusOf({ current: false }), "superseded", "an older server's answer");
    assert.match(component, /statusOf\(v\) === "superseded" && <span data-final-status="superseded"[^>]*>Superseded<\/span>/);
    assert.match(component, /statusOf\(v\) === "expired" && <span data-final-status="expired"[^>]*>Expired<\/span>/);
    const rowSrc = component.slice(component.indexOf("{shown.map((v) => ("), component.indexOf("{toggle && ("));
    for (const kept of ["v.uploadedBy.email", "formatMelbourne(v.uploadedAt)", "formatSize(v.sizeBytes)", "v.note"]) assert.ok(rowSrc.includes(kept), kept);
  });

  it('"Save as a new version?" is asked only while there is a current final', () => {
    assert.equal(fr.asksNewVersion([row(2, "superseded"), row(1, "expired")]), false);
    assert.equal(fr.asksNewVersion([row(3, "current"), row(2, "superseded")]), true);
    assert.equal(fr.latestVersionNumber([row(2, "superseded"), row(1, "expired")]), 0);
    assert.equal(fr.latestVersionNumber([row(5, "current"), row(4, "superseded")]), 5);
  });
});

describe("older versions open as a read-only PDF", () => {
  const row = (n, status) => ({ ...version(n, status === "current"), status });
  const viewerSrc = src("src/web/components/FinalVersionPdfViewer.tsx");
  const { FinalVersionPdfViewer } = viewerModule;

  it('"View" on the current final and superseded versions; none on an expired one', () => {
    assert.equal(fr.canViewPdf(row(3, "current")), true);
    assert.equal(fr.canViewPdf(row(2, "superseded")), true);
    assert.equal(fr.canViewPdf(row(1, "expired")), false);
    assert.match(component, /\{canViewPdf\(v\) && \(\s*<button type="button" data-final-view=\{v\.versionNumber\} onClick=\{\(\) => setViewing\(v\)\}[^>]*>\s*<Eye size=\{14\} \/> View/);
    assert.match(component, /\{viewing && <FinalVersionPdfViewer inspectionId=\{inspectionId\} version=\{viewing\} onClose=\{\(\) => setViewing\(null\)\} \/>\}/);
  });

  it("the old .docx is still never downloadable (only the current final's Download)", () => {
    assert.equal(fr.canDownload(row(2, "superseded")), false);
    assert.doesNotMatch(viewerSrc, /\/file`/, "the viewer only asks for view.pdf / download.pdf");
  });

  it("shows view.pdf in the browser's PDF viewer, with Download PDF and Close", () => {
    assert.match(src("src/web/finalReports.ts"), /\/view\.pdf`/);
    assert.match(src("src/web/finalReports.ts"), /\/download\.pdf`/);
    assert.match(viewerSrc, /<iframe title=\{`Version \$\{version\.versionNumber\} PDF`\} src=\{url\} data-final-pdf-frame=""/);
    const html = renderToStaticMarkup(createElement(FinalVersionPdfViewer, { inspectionId: "i1", version: row(2, "superseded"), onClose: () => undefined }));
    assert.match(html, /role="dialog"/);
    assert.match(html, /data-final-pdf-download=""[^>]*>.*Download PDF/);
    assert.match(html, /data-final-pdf-close=""[^>]*>.*Close/);
    assert.match(html, /Superseded/);
  });

  it("a loading state while the PDF is made, and the server's message if it fails", () => {
    const html = renderToStaticMarkup(createElement(FinalVersionPdfViewer, { inspectionId: "i1", version: row(3, "current"), onClose: () => undefined }));
    assert.match(html, /data-final-pdf-loading=""[^>]*>Preparing the PDF… The first view of a version can take a few seconds\.</);
    assert.match(viewerSrc, /\.catch\(\(e\) => \{ if \(!gone\) setError\(e instanceof Error \? e\.message : "The PDF could not be made"\); \}\)/);
    assert.match(viewerSrc, /\{error && <p role="alert" data-final-pdf-error=""[^>]*>\{error\}<\/p>\}/);
  });

  it("Download PDF keeps the server's file name", () => {
    assert.equal(fr.pdfNameFrom(`attachment; filename="VIC-1-v2-superseded.pdf"; filename*=UTF-8''VIC-1-v2-superseded.pdf`, "x.pdf"), "VIC-1-v2-superseded.pdf");
    assert.equal(fr.pdfNameFrom('attachment; filename="VIC-1-v3-current.pdf"', "x.pdf"), "VIC-1-v3-current.pdf");
    assert.equal(fr.pdfNameFrom(null, "final-report-v2.pdf"), "final-report-v2.pdf");
  });
});
