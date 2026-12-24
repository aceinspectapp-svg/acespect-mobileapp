// The statuses on the inspections lists and the counts on the dashboards: the same inspections behind both, and a count opens its list.
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(resolve(webRoot, p), "utf8").replace(/\r\n/g, "\n");
// The router the pages themselves use: importing it here directly would be a second copy, which the pages' links and address know nothing of.
const pagesRouter = { name: "pages-router", resolveId: (id) => (id === "virtual:pages-router" ? id : null), load: (id) => (id === "virtual:pages-router" ? 'export { MemoryRouter } from "react-router";' : null) };
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error", plugins: [pagesRouter] });
after(() => server.close());
const status = await server.ssrLoadModule("/src/web/inspectionStatus.ts");
const { matchesStatus, withStatus, countStatus, statusListPath, statusFromAddress, ADMIN_TABS, REVIEWER_TABS, INSPECTOR_TABS } = status;
const { splitReviewerQueue } = await server.ssrLoadModule("/src/web/reviewerQueue.ts");
const { StatusTabs, useStatusTab } = await server.ssrLoadModule("/src/web/components/StatusTabs.tsx");
const { StatCard } = await server.ssrLoadModule("/src/web/components/WebLayout.tsx");
const { MemoryRouter } = await server.ssrLoadModule("virtual:pages-router");

const section = (reviewStatus) => ({ key: "driveway", reviewStatus });
const job = (id, st, extra = {}) => ({ id, status: st, reviewerId: null, returned: null, sections: [section("pending")], ...extra });
const returned = { at: "2026-12-01T00:00:00.000Z", by: "Rita", reason: "Check the driveway", round: 1 };
const JOBS = [
  job("draft", "draft"),
  job("returned", "draft", { reviewerId: "me", returned }),
  job("returned-nobody", "draft", { returned }),
  job("submitted", "submitted"),
  job("mine", "in-review", { reviewerId: "me" }),
  job("mine-revision", "in-review", { reviewerId: "me", sections: [section("approved"), section("revision-requested")] }),
  job("theirs", "in-review", { reviewerId: "other" }),
  job("approved", "approved", { reviewerId: "me", sections: [section("approved")] }),
  job("approved-nobody", "approved", { sections: [section("approved")] }),
];
const ids = (list) => list.map((i) => i.id);

describe("which inspections a status holds", () => {
  it("a returned inspection is Returned, not Draft", () => {
    assert.deepEqual(ids(withStatus(JOBS, "draft")), ["draft"]);
    assert.deepEqual(ids(withStatus(JOBS, "returned")), ["returned", "returned-nobody"]);
  });
  it("submitted, in review and approved are the status the server gives", () => {
    assert.deepEqual(ids(withStatus(JOBS, "submitted")), ["submitted"]);
    assert.deepEqual(ids(withStatus(JOBS, "in-review")), ["mine", "mine-revision", "theirs"]);
    assert.deepEqual(ids(withStatus(JOBS, "approved")), ["approved", "approved-nobody"]);
  });
  it("needs revision: a section is marked for revision", () => assert.deepEqual(ids(withStatus(JOBS, "revision")), ["mine-revision"]));
  it("the admin's statuses split the whole list: every inspection is in exactly one", () => {
    const tabs = ADMIN_TABS.map((t) => t.key).filter((k) => k !== "all");
    for (const j of JOBS) assert.equal(tabs.filter((k) => matchesStatus(j, k)).length, 1, j.id);
    assert.equal(tabs.reduce((n, k) => n + countStatus(JOBS, k), 0), countStatus(JOBS, "all"));
  });
  it("the reviewer's Unassigned is the dashboard's Unassigned, and nothing a reviewer holds is only under a status they have no tab for", () => {
    const { mine, unassigned } = splitReviewerQueue(JOBS, "me");
    assert.deepEqual(ids(withStatus(JOBS, "unassigned")), ids(unassigned));
    const tabs = REVIEWER_TABS.map((t) => t.key).filter((k) => !["all", "unassigned", "revision"].includes(k));
    for (const j of mine) assert.equal(tabs.filter((k) => matchesStatus(j, k)).length, 1, j.id);
  });
});

describe("the status in the page's address", () => {
  it("a count's link opens its status, and the page reads the same one back", () => {
    for (const [role, tabs] of [["admin", ADMIN_TABS], ["reviewer", REVIEWER_TABS]]) {
      for (const { key } of tabs) {
        const url = new URL(statusListPath(role, key), "https://portal.example");
        assert.equal(url.pathname, `/${role}/inspections`);
        assert.equal(statusFromAddress(url.searchParams.get("status"), tabs), key);
      }
    }
  });
  it("no status, or one the page has no tab for, shows everything", () => {
    assert.equal(statusFromAddress(null, ADMIN_TABS), "all");
    assert.equal(statusFromAddress("nonsense", ADMIN_TABS), "all");
    assert.equal(statusFromAddress("revision", ADMIN_TABS), "all");
    assert.equal(statusFromAddress("submitted", REVIEWER_TABS), "all");
  });
  it("the page picks its tab from the address", () => {
    const Page = () => createElement("p", null, useStatusTab(ADMIN_TABS)[0]);
    const at = (url) => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [url] }, createElement(Page)));
    assert.equal(at("/admin/inspections?status=in-review"), "<p>in-review</p>");
    assert.equal(at("/admin/inspections"), "<p>all</p>");
  });
});

describe("what is shown", () => {
  it("a count with somewhere to go is one link around the whole card, and says what it opens", () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(StatCard, { label: "In Review", value: 4, sub: "Currently being reviewed", to: "/admin/inspections?status=in-review" })));
    assert.match(html, /^<a [^>]*href="\/admin\/inspections\?status=in-review"/);
    assert.match(html, /aria-label="In Review: 4\. Show these inspections"/);
    assert.match(html, /View →/);
    assert.ok(html.endsWith("</a>"));
  });
  it("a count with nowhere to go stays a plain card (the QC pages)", () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(StatCard, { label: "Open", value: 1 })));
    assert.match(html, /^<div /);
    assert.doesNotMatch(html, /View →|<a /);
  });
  it("the tabs show how many each has, and which is open", () => {
    const html = renderToStaticMarkup(createElement(StatusTabs, { tabs: INSPECTOR_TABS, active: "returned", onSelect: () => undefined, count: (k) => countStatus(JOBS, k) }));
    const tabs = [...html.matchAll(/data-status-tab="([^"]+)" aria-pressed="([^"]+)"[^>]*>([^<]+)(?:<span[^>]*>(\d+)<\/span>)?/g)].map((m) => m.slice(1, 5));
    assert.deepEqual(tabs, [
      ["all", "false", "All", "9"], ["draft", "false", "Draft", "1"], ["returned", "true", "Returned", "2"],
      ["submitted", "false", "Submitted", "1"], ["in-review", "false", "In Review", "3"], ["approved", "false", "Approved", "2"],
    ]);
  });
});

describe("the pages use them", () => {
  const dashboard = src("src/web/pages/admin/AdminDashboard.tsx");
  const lists = { AdminInspections: "ADMIN_TABS", ReviewerInspections: "REVIEWER_TABS" };
  it("the admin dashboard counts every status and links each count", () => {
    assert.match(dashboard, /ADMIN_TABS\.map\(\(tab\) => \(\s*<StatCard/);
    assert.match(dashboard, /to=\{statusListPath\("admin", tab\.key\)\}/);
  });
  it("the lists take their tab from the address and filter by the same rule", () => {
    for (const [page, tabs] of Object.entries(lists)) {
      const text = src(`src/web/pages/${page.startsWith("Admin") ? "admin" : "reviewer"}/${page}.tsx`);
      assert.ok(text.includes(`useStatusTab(${tabs})`), page);
      assert.ok(text.includes("matchesStatus(i, activeTab)"), page);
    }
  });
  it("the review page's Back returns to the list it was opened from", () => {
    for (const page of ["admin/AdminInspections", "reviewer/ReviewerInspections"]) assert.match(src(`src/web/pages/${page}.tsx`), /state: \{ back: here\.pathname \+ here\.search \}/);
    assert.match(src("src/web/pages/reviewer/ReviewerFormView.tsx"), /navigate\(listBefore \?\? "\/reviewer\/dashboard"\)/);
  });
});
