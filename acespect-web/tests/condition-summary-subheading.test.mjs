// Run with: npm test
// The line under the "Condition Summary" page title (manager request, Dec 24 2026): "Refer table for condition status and remarks by section",
// in the same place and style as before. The page prints in Dilapidation House and Public Assets, all three Investigations types and
// Pre-Purchase House (whenever a section has condition-graded rows); the PDF and the Word file are both made from this report page.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { ReportConditionSummary } = await server.ssrLoadModule("/src/web/components/ReportConditionSummary.tsx");
const { reportTokens } = await server.ssrLoadModule("/src/web/components/reportKit.tsx");

const NEW = "Refer table for condition status and remarks by section";
const OLD = "Condition summary — grade and any defect noted, by category";
const categories = [{ sectionName: "Driveway", rows: [{ conditionLabel: "Good", conditionColor: "#16a34a" }] }];

describe("the Condition Summary sub-heading", () => {
  it("reads exactly the new words, straight under the page title, in the same muted style", () => {
    const html = renderToStaticMarkup(createElement(ReportConditionSummary, { categories }));
    const title = html.indexOf(">Condition Summary<");
    assert.ok(title > 0);
    const line = html.slice(title).match(/<p style="([^"]*)">([^<]*)<\/p>/);
    assert.equal(line[2], NEW);
    assert.equal(line[1], `text-align:left;color:${reportTokens.inkMuted};font-size:0.85em;margin:0 0 20px`); // as before the change
    for (const props of [{ compact: true }, { nov2026: true }, { legend: false }]) {
      assert.ok(renderToStaticMarkup(createElement(ReportConditionSummary, { categories, ...props })).includes(`>${NEW}</p>`), JSON.stringify(props));
    }
  });
  it("the old words print nowhere in the website's source", () => {
    const files = [];
    const walk = (dir) => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(f)) files.push(p); } };
    walk(resolve(webRoot, "src"));
    assert.ok(files.length > 50);
    for (const f of files) assert.ok(!readFileSync(f, "utf8").includes(OLD), f);
  });
});
