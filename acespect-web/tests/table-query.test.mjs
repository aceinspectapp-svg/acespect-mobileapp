// Sorting and filtering the inspections lists by their column headers (tableQuery.ts, components/TableHeaderControls.tsx,
// inspectionColumns.ts): a header click sorts A to Z, then Z to A, then back to the list's own order; each column's filter narrows the rows.
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const Q = await server.ssrLoadModule("/src/web/tableQuery.ts");
const C = await server.ssrLoadModule("/src/web/inspectionColumns.ts");
const H = await server.ssrLoadModule("/src/web/components/TableHeaderControls.tsx");
const { createElement: h } = await import(pathToFileURL(resolve(webRoot, "node_modules/react/index.js")).href);
const { renderToStaticMarkup } = await import(pathToFileURL(resolve(webRoot, "node_modules/react-dom/server.node.js")).href);

const names = { u1: "Dinuke Perera", u2: "Ann Lee", u3: "Zoe Ng" };
const nameOf = (id) => (id ? names[id] ?? id : "Unassigned");
const row = (o) => ({ id: o.jobNo, address: "", suburb: "", client: "", inspectorId: "u1", reviewerId: null, date: "2026-12-01T00:00:00.000Z", submittedAt: null, type: "Dilapidation", status: "submitted", sections: [], ...o });
const rows = [
  row({ jobNo: "V10", address: "12 Smith St", suburb: "Wollert", client: "Acme Builders", inspectorId: "u2", submittedAt: "2026-12-10T02:00:00.000Z", status: "approved", type: "Pre-Purchase" }),
  row({ jobNo: "V2", address: "50 Lovicks Rd", suburb: "Wollert", client: "Zed Homes", inspectorId: "u1", submittedAt: "2026-12-03T23:30:00.000Z", status: "in-review" }),
  row({ jobNo: "V3", address: "7 Café Lane", suburb: "Carlton", client: "acme pty", inspectorId: "u3", submittedAt: null, status: "draft", returned: { at: "2026-12-04T00:00:00.000Z", byId: null, reason: "x" } }),
  row({ jobNo: "V1", address: "1 High St", suburb: "Kew", client: "", inspectorId: "u1", submittedAt: "2026-12-10T05:00:00.000Z", status: "submitted" }),
];
const cols = C.reviewerInspectionColumns(nameOf);
const jobs = (list) => list.map((r) => r.jobNo);
const query = (sort, filters = {}) => ({ sort, filters });
/** The header row as the inspections lists draw it (WebLayout's TableCard puts it in its <thead>). */
const headerRow = (props) => renderToStaticMarkup(h("table", null, h("thead", null, h(H.TableHeaderRow, props))));

describe("a click on a header", () => {
  it("sorts A to Z, then Z to A, then goes back to the list's own order; another column starts at A to Z again", () => {
    let s = null;
    s = Q.nextSort(s, "jobNo");
    assert.deepEqual(s, { key: "jobNo", dir: "asc" });
    s = Q.nextSort(s, "jobNo");
    assert.deepEqual(s, { key: "jobNo", dir: "desc" });
    assert.equal(Q.nextSort(s, "jobNo"), null);
    assert.deepEqual(Q.nextSort({ key: "jobNo", dir: "desc" }, "client"), { key: "client", dir: "asc" });
  });

  it("job numbers sort as people read them (V2 before V10), both ways", () => {
    assert.deepEqual(jobs(Q.applyTableQuery(rows, cols, query({ key: "jobNo", dir: "asc" }))), ["V1", "V2", "V3", "V10"]);
    assert.deepEqual(jobs(Q.applyTableQuery(rows, cols, query({ key: "jobNo", dir: "desc" }))), ["V10", "V3", "V2", "V1"]);
  });

  it("an empty cell goes last whichever way, and rows that sort the same keep the list's own order", () => {
    assert.deepEqual(jobs(Q.applyTableQuery(rows, cols, query({ key: "submitted", dir: "asc" }))), ["V2", "V10", "V1", "V3"]);
    assert.deepEqual(jobs(Q.applyTableQuery(rows, cols, query({ key: "submitted", dir: "desc" }))), ["V1", "V10", "V2", "V3"]);
    assert.deepEqual(jobs(Q.applyTableQuery(rows, cols, query({ key: "client", dir: "asc" }))), ["V10", "V3", "V2", "V1"], "case does not matter; the empty client is last");
    const same = [row({ jobNo: "a", type: "X" }), row({ jobNo: "b", type: "X" }), row({ jobNo: "c", type: "X" })];
    assert.deepEqual(jobs(Q.applyTableQuery(same, cols, query({ key: "type", dir: "desc" }))), ["a", "b", "c"]);
  });

  it("status sorts in its working order, not A to Z: draft, returned, submitted, in review, approved", () => {
    assert.deepEqual(jobs(Q.applyTableQuery(rows, cols, query({ key: "status", dir: "asc" }))), ["V3", "V1", "V2", "V10"]);
    assert.deepEqual([C.statusRank({ status: "draft" }), C.statusRank({ status: "draft", returned: {} }), C.statusRank({ status: "submitted" }), C.statusRank({ status: "in-review" }), C.statusRank({ status: "approved" }), C.statusRank({ status: "rejected" })], [0, 1, 2, 3, 4, 5]);
  });

  it("the Action column does not sort, and a sort of a column the table does not have changes nothing", () => {
    const heads = H.headerControls(cols, rows, fakeTable(query(null)));
    assert.equal(heads.at(-1).onSort, undefined);
    assert.equal(heads.at(-1).filterPanel, undefined);
    assert.deepEqual(jobs(Q.applyTableQuery(rows, cols, query({ key: "nope", dir: "asc" }))), jobs(rows));
  });
});

describe("a column's filter", () => {
  it("contains: every word typed, in any order, case and accents ignored", () => {
    const f = (text) => jobs(Q.applyTableQuery(rows, cols, query(null, { address: { kind: "text", text } })));
    assert.deepEqual(f("wollert"), ["V10", "V2"]);
    assert.deepEqual(f("wollert lovicks"), ["V2"]);
    assert.deepEqual(f("CAFE"), ["V3"]);
    assert.deepEqual(f("   "), jobs(rows), "only spaces filters nothing");
    assert.deepEqual(jobs(Q.applyTableQuery(rows, cols, query(null, { client: { kind: "text", text: "acme" } }))), ["V10", "V3"]);
  });

  it("a choice: only the rows with one of the ticked values; nothing ticked filters nothing", () => {
    const f = (values) => jobs(Q.applyTableQuery(rows, cols, query(null, { inspector: { kind: "choice", values } })));
    assert.deepEqual(f(["Dinuke Perera"]), ["V2", "V1"]);
    assert.deepEqual(f(["Dinuke Perera", "Zoe Ng"]), ["V2", "V3", "V1"]);
    assert.deepEqual(f([]), jobs(rows));
    assert.deepEqual(jobs(Q.applyTableQuery(rows, cols, query(null, { status: { kind: "choice", values: ["Returned to inspector"] } }))), ["V3"]);
  });

  it("a range of days, both ends included, by the day where the page is used; a row with no date is left out", () => {
    const day = (iso) => Q.localDay(iso);
    const f = (from, to) => jobs(Q.applyTableQuery(rows, cols, query(null, { submitted: { kind: "dates", ...(from ? { from } : {}), ...(to ? { to } : {}) } })));
    const d10 = day("2026-12-10T02:00:00.000Z");
    assert.deepEqual(f(d10, d10).sort(), rows.filter((r) => r.submittedAt && day(r.submittedAt) === d10).map((r) => r.jobNo).sort());
    assert.deepEqual(f(undefined, day("2026-12-03T23:30:00.000Z")), ["V2"], "open start");
    assert.ok(!f(day("2026-12-01T00:00:00.000Z")).includes("V3"), "no submitted date: left out once a range is set");
    assert.equal(Q.localDay("not a date"), null);
    assert.match(Q.localDay("2026-12-10T02:00:00.000Z"), /^\d{4}-\d{2}-\d{2}$/);
  });

  it("filters of several columns all apply, together with the sort", () => {
    const out = Q.applyTableQuery(rows, cols, query({ key: "jobNo", dir: "desc" }, { address: { kind: "text", text: "wollert" }, type: { kind: "choice", values: ["Dilapidation"] } }));
    assert.deepEqual(jobs(out), ["V2"]);
    assert.equal(Q.activeFilterCount(query(null, { address: { kind: "text", text: "wollert" }, type: { kind: "choice", values: [] }, submitted: { kind: "dates" } })), 1);
  });

  it("a choice list offers each value with its count, A to Z, or a status in its working order", () => {
    assert.deepEqual(Q.choicesOf(rows, cols.find((c) => c.key === "inspector")), [{ value: "Ann Lee", count: 1 }, { value: "Dinuke Perera", count: 2 }, { value: "Zoe Ng", count: 1 }]);
    assert.deepEqual(Q.choicesOf(rows, cols.find((c) => c.key === "status")).map((c) => c.value), ["Returned to inspector", "Submitted", "In Review", "Approved"]);
  });

  it("a choice list counts only the rows the other columns' filters leave", () => {
    const table = fakeTable(query(null, { address: { kind: "text", text: "wollert" } }));
    const heads = H.headerControls(cols, rows, table);
    const inspector = heads.find((x) => x.label === "Inspector");
    const html = renderToStaticMarkup(inspector.filterPanel(() => undefined));
    assert.match(html, /Ann Lee/);
    assert.match(html, /Dinuke Perera/);
    assert.doesNotMatch(html, /Zoe Ng/, "Zoe Ng has no inspection in Wollert");
  });
});

describe("kept for the visit", () => {
  it("a stored sort and filters read back as they were; anything else is dropped", () => {
    const q = query({ key: "submitted", dir: "desc" }, { inspector: { kind: "choice", values: ["Ann Lee"] }, submitted: { kind: "dates", from: "2026-12-01" }, jobNo: { kind: "text", text: "V1" } });
    assert.deepEqual(Q.parseTableQuery(JSON.stringify(q)), q);
    assert.deepEqual(Q.parseTableQuery("{not json"), Q.EMPTY_QUERY);
    assert.deepEqual(Q.parseTableQuery(null), Q.EMPTY_QUERY);
    assert.deepEqual(
      Q.parseTableQuery(JSON.stringify({ sort: { key: "jobNo", dir: "sideways" }, filters: { a: { kind: "dates", from: "yesterday", to: "2026-12-31" }, b: { kind: "magic" }, c: { kind: "choice", values: ["x", 3] } } })),
      { sort: null, filters: { a: { kind: "dates", to: "2026-12-31" }, c: { kind: "choice", values: ["x"] } } },
    );
  });
});

describe("the headers on the page", () => {
  it("say how the table is sorted, offer a filter on each column but Action, and show which are filtered", () => {
    const table = fakeTable(query({ key: "submitted", dir: "asc" }, { inspector: { kind: "choice", values: ["Ann Lee"] } }));
    const html = headerRow({ headers: cols.map((c) => c.label), controls: H.headerControls(cols, rows, table) });
    assert.match(html, /<th[^>]*aria-sort="ascending"[^>]*>.*?Date Submitted/);
    assert.equal((html.match(/aria-sort="none"/g) ?? []).length, 6, "the other sortable columns");
    assert.match(html, /<th(?![^>]*aria-sort)[^>]*>Action<\/th>/, "Action: a plain header");
    for (const label of ["Job No.", "Address &amp; Suburb", "Client", "Inspector", "Date Submitted", "Type", "Status"]) assert.match(html, new RegExp(`aria-label="Filter ${label.replace(".", "\\.")}"`));
    assert.doesNotMatch(html, /aria-label="Filter Action"/);
    assert.equal((html.match(/data-filter-active=""/g) ?? []).length, 1);
    assert.match(html, /data-filter-button="Inspector" data-filter-active=""/);
  });

  it("a table without controls is drawn as before", () => {
    const html = headerRow({ headers: ["Job No.", "Action"] });
    assert.doesNotMatch(html, /aria-sort|data-filter-button|<button/);
    assert.match(html, /<th[^>]*>Job No\.<\/th><th[^>]*>Action<\/th>/);
  });

  it("the admin list has the same, with its Reviewer column (Unassigned included) and its own Date", () => {
    const admin = C.adminInspectionColumns(nameOf);
    assert.deepEqual(admin.map((c) => c.label), ["Job No.", "Address", "Client", "Inspector", "Reviewer", "Date", "Type", "Status", "Actions"]);
    assert.deepEqual(Q.choicesOf([row({ jobNo: "a", reviewerId: null }), row({ jobNo: "b", reviewerId: "u2" })], admin.find((c) => c.key === "reviewer")).map((c) => c.value), ["Ann Lee", "Unassigned"]);
    assert.deepEqual(jobs(Q.applyTableQuery([row({ jobNo: "late", date: "2026-12-09T00:00:00.000Z" }), row({ jobNo: "early", date: "2026-11-01T00:00:00.000Z" })], admin, query({ key: "date", dir: "asc" }))), ["early", "late"]);
  });
});

/** The state useTableQuery gives a page, for a fixed sort and filters. */
function fakeTable(q) {
  return { query: q, filterCount: Q.activeFilterCount(q), changed: q.sort !== null || Q.activeFilterCount(q) > 0, toggleSort() {}, setFilter() {}, clearAll() {} };
}
