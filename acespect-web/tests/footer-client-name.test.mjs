// Run with: npm test
// The PDF and Word footers print the client name the first page prints: the Job Information "Client name", else the inspection's client
// (acespect-backend modules/inspections/jobInfoClient.ts, used for every report type; the first page: report.ts buildReportHeader).
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot, server: { fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{}}' } });
after(() => server.close());
const { buildReportHeader } = await server.ssrLoadModule("/src/web/report.ts");
const { reportClientNameFrom } = await server.ssrLoadModule(resolve(webRoot, "../acespect-backend/src/modules/inspections/jobInfoClient.ts").replaceAll("\\", "/"));

const inspection = (client, fields) => ({
  id: "i", jobNo: "V1", address: "1 Test St", suburb: "", client, date: "2026-12-01", type: "Pre-Purchase", propertyType: "Residential House",
  inspectorId: "u", status: "approved", sections: fields === undefined ? [] : [{ id: "s", key: "job-info", name: "Job Information", fields, reviewStatus: "approved", reportText: "" }],
});

describe("the footer's client name is the first page's", () => {
  for (const [why, client, fields] of [
    ["edited in Job Information", "Old Name", { clientName: "New Name Pty Ltd" }],
    ["not answered in Job Information", "Old Name", {}],
    ["no Job Information section", "Old Name", undefined],
    ["answered as a list", null, { clientName: ["A", "B"] }],
    ["cleared in Job Information", "Old Name", { clientName: "" }],
  ]) {
    it(why, () => assert.equal(reportClientNameFrom(fields, client), buildReportHeader(inspection(client, fields)).clientName));
  }

  it("the PDF and Word footers are given that name for every report type (not the inspection's own client)", () => {
    // The report job's details are worked out in reportStart.ts (shared by the downloads and the background report); the direct PDF and Word
    // downloads in the controller.
    const backend = (path) => readFileSync(resolve(webRoot, "../acespect-backend/src/modules/inspections", path), "utf8");
    const controller = backend("inspections.controller.ts") + backend("reportStart.ts");
    assert.equal((controller.match(/clientName: await inspectionsService\.reportClientName\(id, inspection\.client\)/g) ?? []).length, 3, "the report job, the PDF and the Word download");
    assert.doesNotMatch(controller, /clientName: inspection\.client/);
  });
});
