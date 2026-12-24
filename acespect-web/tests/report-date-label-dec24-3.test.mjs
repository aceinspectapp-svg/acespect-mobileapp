// Manager feedback 24 Dec 2026, part 3, point 15: the date at the top of the first page says "Report Date". It is the day the report is
// produced (report.ts buildReportHeader), never the inspection's date, which is its own "Inspection Date" row. Every report the generic
// cover draws says it except Pre-Purchase / House (left as it was until confirmed separately); the Construction and Pre-Purchase
// Apartment / Commercial covers are their own and unchanged.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { buildReportHeader, formatLongDate } = await server.ssrLoadModule("/src/web/report.ts");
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
  for (const [type, prop] of [["Dilapidation", "Residential House"], ["Dilapidation", "Apartment"], ["Dilapidation", "Commercial Properties"], ["Dilapidation", "Public Assets"], ["Investigations", "Residential House"], ["Investigations", "Apartment"], ["Investigations", "Commercial Properties"]]) {
    it(`${type} / ${prop}: "Report Date: <the day it is produced>", and the inspection date is its own row`, () => {
      const header = buildReportHeader(inspection(type, prop), { name: "I", licenseNumber: "" });
      const html = renderToStaticMarkup(createElement(ReportCover, { header }));
      assert.equal(dateLine(html), `Report Date: ${formatLongDate(new Date().toISOString())}`);
      assert.notEqual(header.reportDate, header.inspectionDate);
      assert.equal(header.inspectionDate, formatLongDate(INSPECTED));
      assert.match(html, new RegExp(`Inspection Date</div><div[^>]*>${header.inspectionDate}<`));
    });
  }

  it("Pre-Purchase / House: unchanged (no label) until confirmed separately", () => {
    const header = buildReportHeader(inspection("Pre-Purchase", "Residential House"), { name: "I", licenseNumber: "" });
    assert.equal(header.reportDateLabel, undefined);
    assert.equal(dateLine(renderToStaticMarkup(createElement(ReportCover, { header }))), header.reportDate);
  });

  it("the cover page itself only adds the label when asked (Construction and the Pre-Purchase covers pass none)", () => {
    const p = { reportDate: "Thursday, 24 December 2026", clientName: "C", references: [], kicker: "K", title: "T", rows: [] };
    assert.equal(dateLine(renderToStaticMarkup(createElement(CoverPage, p))), "Thursday, 24 December 2026");
    assert.equal(dateLine(renderToStaticMarkup(createElement(CoverPage, { ...p, reportDateLabel: "Report Date" }))), "Report Date: Thursday, 24 December 2026");
  });
});
