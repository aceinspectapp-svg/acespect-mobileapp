// Job Information "Attention Name" / "Attention Email" (Dec 2026): optional people at the client, as many as the reviewer adds. Each prints
// "Attn: <name>" then "Via email: <email>" under the client's name on the report's cover -- the office template's
// "Client : <name> / Attn: / Via email:", with "Via email:" in italics. The Word file copies the cover's lines (reportDocxExtract.ts).
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const report = await server.ssrLoadModule("/src/web/report.ts");
const { ReportCover } = await server.ssrLoadModule("/src/web/components/ReportCover.tsx");
const { Cover: ConstructionCover } = await server.ssrLoadModule("/src/web/construction/ConstructionReport.tsx");
const { PrePurchaseCover } = await server.ssrLoadModule("/src/web/prepurchase/PrePurchaseCover.tsx");
const { jobInfoFieldsFor } = await server.ssrLoadModule("/src/web/pages/reviewer/jobInfoFields.ts");

const PEOPLE = [
  { name: "Jane Smith", email: "jane@example.com" },
  { name: "Raj Patel", email: "raj@example.com" },
];

describe("attention people from Job Information", () => {
  it("reads the list, trimmed, and drops a pair left blank", () => {
    assert.deepEqual(
      report.attentionContacts({ attention: [{ name: " Jane Smith ", email: "jane@example.com " }, { name: "", email: "  " }, { name: "Raj Patel", email: "" }] }),
      [{ name: "Jane Smith", email: "jane@example.com" }, { name: "Raj Patel", email: "" }],
    );
    assert.deepEqual(report.attentionContacts({}), []);
    assert.deepEqual(report.attentionContacts(undefined), []);
  });

  it("an older single Attn still reads; once the list is saved (even emptied) the list is what counts", () => {
    assert.deepEqual(report.attentionContacts({ clientAttn: "Sarah Mitchell" }), [{ name: "Sarah Mitchell", email: "" }]);
    assert.deepEqual(report.attentionContacts({ clientAttn: "Sarah Mitchell", attention: [] }), []);
  });

  it("the lines under the client: the client's own email first, then each person's Attn and Via email", () => {
    assert.deepEqual(report.clientNoteLines(undefined, PEOPLE), ["Attn: Jane Smith", "Via email: jane@example.com", "Attn: Raj Patel", "Via email: raj@example.com"]);
    assert.deepEqual(report.clientNoteLines("office@client.com", PEOPLE.slice(0, 1)), ["Via email: office@client.com", "Attn: Jane Smith", "Via email: jane@example.com"]);
    // a name without an email, or an email without a name: just the line that has something
    assert.deepEqual(report.clientNoteLines(undefined, [{ name: "No Email", email: "" }, { name: "", email: "only@example.com" }]), ["Attn: No Email", "Via email: only@example.com"]);
    assert.deepEqual(report.clientNoteLines(undefined, []), []);
    assert.deepEqual(report.clientNoteLines("office@client.com"), ["Via email: office@client.com"], "no attention people: as before");
  });

  it("the report header takes them from the Job Information section", () => {
    const inspection = {
      type: "Dilapidation", propertyType: "Residential House", client: "Susie Glass", jobNo: "VIC-1", address: "1 Test St", suburb: "Box Hill", date: "2026-11-23",
      sections: [{ id: "j", key: "job-info", fields: { attention: PEOPLE } }],
    };
    const h = report.buildReportHeader(inspection, { name: "Joe Briffa", licenseNumber: "DBU 58070" });
    assert.deepEqual(h.attention, PEOPLE);
    assert.equal(h.clientName, "Susie Glass");
  });

  it("Job Information offers them right after Client Email, on every report type", () => {
    for (const type of ["Dilapidation", "Pre-Purchase", "Construction"]) {
      const fields = jobInfoFieldsFor({ type });
      const at = fields.findIndex((f) => f.key === "clientEmail");
      assert.deepEqual(fields[at + 1], { key: "attention", label: "Attention", type: "contacts" }, type);
    }
  });
});

const HEADER = {
  reportDate: "Monday, 23 November 2026", clientName: "Susie Glass", yourReference: "VIC-ldkdilap1", ourReference: "VIC-ldkdilap1", property: "1 Test St, Box Hill",
  inspectionDate: "Monday, 23 November 2026", weather: "Dry", inspector: "Joe Briffa", inspectorRegistration: "DBU 58070", purpose: "The purpose text.",
  reportTitle: "Dilapidation Report", reportType: "Residential House", signatureName: "Dinuke De Coonghe", signatureTitle: "Director – Houspect Victoria",
};
const COVERS = {
  Dilapidation: (r) => createElement(ReportCover, { header: r }),
  Construction: (r) => createElement(ConstructionCover, { r, model: { stageLabel: "Lock-up", purpose: "P", general: "G", coverTitle: "Lock-up Stage" }, inspection: { sections: [] } }),
  "Pre-Purchase": (r) => createElement(PrePurchaseCover, { r, inspection: { type: "Pre-Purchase", propertyType: "Apartment", sections: [] } }),
};
/** The client block of the (first) cover: its name, then each line under it, marked "i" when in italics. */
function clientBlock(html) {
  const start = html.indexOf('data-cover="client"');
  const block = html.slice(start, html.indexOf('data-cover="refs"', start));
  const name = /data-cover="value"[^>]*>([^<]*)</.exec(block)[1];
  const lines = [...block.matchAll(/data-cover="note" style="([^"]*)">([^<]*)</g)].map(([, style, text]) => `${style.includes("font-style:italic") ? "i" : "-"} ${text}`);
  return { name, lines };
}

for (const [type, cover] of Object.entries(COVERS)) {
  describe(`${type} cover`, () => {
    it("each attention person, as many as were entered, straight after the client's name; Via email in italics", () => {
      const { name, lines } = clientBlock(renderToStaticMarkup(cover({ ...HEADER, attention: PEOPLE })));
      assert.equal(name, "Susie Glass");
      assert.deepEqual(lines, ["- Attn: Jane Smith", "i Via email: jane@example.com", "- Attn: Raj Patel", "i Via email: raj@example.com"]);
    });

    it("with the client's own email too: that stays under the name, then the attention people", () => {
      const { lines } = clientBlock(renderToStaticMarkup(cover({ ...HEADER, clientEmail: "office@client.com", attention: PEOPLE.slice(1) })));
      assert.deepEqual(lines, ["i Via email: office@client.com", "- Attn: Raj Patel", "i Via email: raj@example.com"]);
    });

    it("none entered: nothing more than before", () => {
      assert.deepEqual(clientBlock(renderToStaticMarkup(cover({ ...HEADER, attention: [] }))).lines, []);
      assert.deepEqual(clientBlock(renderToStaticMarkup(cover(HEADER))).lines, []);
    });
  });
}
