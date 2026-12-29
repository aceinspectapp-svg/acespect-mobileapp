// Manager feedback 24 Dec 2026, part 3, point 15: the date at the top of the first page says "Report Date". It is the day the report is
// produced (report.ts buildReportHeader), never the inspection's date, which is its own "Inspection Date" row. Every report the generic
// cover draws says it, Pre-Purchase / House included (confirmed separately); the Construction and Pre-Purchase Apartment / Commercial
// covers are their own and unchanged.
import { after, describe, it, mock } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { buildReportHeader, formatLongDate, reportDateToday } = await server.ssrLoadModule("/src/web/report.ts");
const { ReportCover } = await server.ssrLoadModule("/src/web/components/ReportCover.tsx");
const { CoverPage } = await server.ssrLoadModule("/src/web/components/CoverPage.tsx");

const INSPECTED = "2026-03-02";
const inspection = (type, propertyType) => ({
  id: "i", jobNo: "J1", address: "1 Main St", suburb: "Kew", client: "C", inspectorId: "u", reviewerId: null, date: INSPECTED, submittedAt: null,
  type, propertyType, status: "submitted", overallProgress: 0, notes: "", photoArchiveUrl: null,
  sections: [{ id: "job-info", name: "Job Information", fields: { date: INSPECTED }, status: "approved" }],
});
const dateLine = (html) => html.match(/data-cover="date"[^>]*>([^<]*)</)?.[1];

describe('the first page\'s "Report Date"', () => {
  for (const [type, prop] of [["Dilapidation", "Residential House"], ["Dilapidation", "Apartment"], ["Dilapidation", "Commercial Properties"], ["Dilapidation", "Public Assets"], ["Investigations", "Residential House"], ["Investigations", "Apartment"], ["Investigations", "Commercial Properties"], ["Pre-Purchase", "Residential House"]]) {
    it(`${type} / ${prop}: "Report Date: <the day it is produced>", and the inspection date is its own row`, () => {
      const header = buildReportHeader(inspection(type, prop), { name: "I", licenseNumber: "" });
      const html = renderToStaticMarkup(createElement(ReportCover, { header }));
      assert.equal(dateLine(html), `Report Date: ${reportDateToday()}`);
      assert.notEqual(header.reportDate, header.inspectionDate);
      assert.equal(header.inspectionDate, formatLongDate(INSPECTED));
      assert.match(html, new RegExp(`Inspection Date</div><div[^>]*>${header.inspectionDate}<`));
    });
  }

  it("the cover page itself only adds the label when asked (Construction and the Pre-Purchase covers pass none)", () => {
    const p = { reportDate: "Thursday, 24 December 2026", clientName: "C", references: [], kicker: "K", title: "T", rows: [] };
    assert.equal(dateLine(renderToStaticMarkup(createElement(CoverPage, p))), "Thursday, 24 December 2026");
    assert.equal(dateLine(renderToStaticMarkup(createElement(CoverPage, { ...p, reportDateLabel: "Report Date" }))), "Report Date: Thursday, 24 December 2026");
  });
});

// The report date is Melbourne's date whatever computer prints it (the PDF and Word file are made on a server that keeps UTC).
describe("the report date is the date in Melbourne", () => {
  const CASES = [
    ["2026-12-24T22:30:00Z", "Friday, 25 December 2026"], // 9:30 am on the 25th in Melbourne, still the 24th in UTC
    ["2026-12-24T12:00:00Z", "Thursday, 24 December 2026"], // 11 pm on the 24th in Melbourne
    ["2026-06-30T14:30:00Z", "Wednesday, 1 July 2026"], // winter (AEST, UTC+10): 12:30 am on the 1st
  ];
  const tz = process.env.TZ;
  after(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });
  for (const host of ["UTC", "America/Los_Angeles", "Australia/Melbourne"]) {
    for (const [instant, words] of CASES) {
      it(`${instant} on a computer set to ${host}: ${words}, on the first page too`, () => {
        process.env.TZ = host;
        assert.equal(reportDateToday(new Date(instant)), words);
        mock.timers.enable({ apis: ["Date"], now: new Date(instant) });
        try {
          const header = buildReportHeader(inspection("Dilapidation", "Residential House"), { name: "I", licenseNumber: "" });
          assert.equal(header.reportDate, words);
          assert.equal(dateLine(renderToStaticMarkup(createElement(ReportCover, { header }))), `Report Date: ${words}`);
          assert.equal(buildReportHeader(inspection("Pre-Purchase", "Residential House"), { name: "I", licenseNumber: "" }).reportDate, words);
          // The inspection date is not the report date and does not move with the clock.
          assert.equal(header.inspectionDate, formatLongDate(INSPECTED));
        } finally {
          mock.timers.reset();
        }
      });
    }
  }
  it("every cover that prints a report date takes it from reportDateToday (Construction's own cover too)", () => {
    const src = (f) => readFileSync(resolve(webRoot, "src/web", f), "utf8");
    assert.match(src("report.ts"), /reportDate: reportDateToday\(\)/);
    assert.match(src("construction/ConstructionReport.tsx"), /reportDate: reportDateToday\(\)/);
    for (const f of ["report.ts", "construction/ConstructionReport.tsx", "prepurchase/PrePurchaseCover.tsx", "postdilap/PostDilapReport.tsx", "components/ReportCover.tsx"]) {
      assert.doesNotMatch(src(f), /reportDate:\s*formatLongDate\(new Date/, f);
    }
  });
});

