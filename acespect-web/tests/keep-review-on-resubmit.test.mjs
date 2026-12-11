// Run with: npm test
// Keep the review on resubmit, on the web side: only the sections the inspector changed (or added) in the current round need the reviewer
// again. The review page shows "Resubmitted by X, round N: changed — …; new — …; removed — …", a "Changed in round N" / "New in round N"
// badge on those sections, and for a changed section the text from the inspector's new answers next to the reviewer's previous text; the
// lists show "N changed". (The server side: acespect-backend/src/modules/inspections/sectionMerge*.test.ts.)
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
const round = await server.ssrLoadModule("/src/web/reviewRound.ts");
const { ResubmittedBanner, ChangedBadge, ChangedCount, ChangedSectionCompare } = await server.ssrLoadModule("/src/web/components/ReviewRound.tsx");
const src = (p) => readFileSync(resolve(webRoot, p), "utf8");
const html = (el) => renderToStaticMarkup(el).replaceAll("&#x27;", "'").replaceAll("&quot;", '"');

const history = {
  round: 2,
  events: [
    { id: "1", round: 1, kind: "RETURNED", by: { id: "r", name: "Rae Reviewer", role: "REVIEWER" }, to: null, reason: "Gate", changes: {}, at: "2026-12-01T00:00:00.000Z" },
    { id: "2", round: 1, kind: "RESUBMITTED", by: { id: "i", name: "Sam Lee", role: "INSPECTOR" }, to: null, reason: "", changes: { changed: [{ key: "fences", name: "Fences" }], added: [], removed: [] }, at: "2026-12-02T00:00:00.000Z" },
    { id: "3", round: 2, kind: "RETURNED", by: { id: "r", name: "Rae Reviewer", role: "REVIEWER" }, to: null, reason: "Again", changes: {}, at: "2026-12-03T00:00:00.000Z" },
    { id: "4", round: 2, kind: "RESUBMITTED", by: { id: "i", name: "Sam Lee", role: "INSPECTOR" }, to: null, reason: "", changes: { changed: [{ key: "fences", name: "Fences" }, { key: "elevations", name: "Elevations" }], added: [{ key: "garage", name: "Garage" }], removed: [{ key: "pool", name: "Pool / Spa", reviewStatus: "APPROVED" }] }, at: "2026-12-04T03:30:00.000Z" },
  ],
};

describe("the round's banner", () => {
  it("names who sent it back, the round, and the changed / new / removed sections", () => {
    const r = round.latestResubmission(history);
    assert.equal(round.resubmissionText(r), "Resubmitted by Sam Lee, round 2: changed — Fences, Elevations; new — Garage; removed — Pool / Spa");
    const out = html(createElement(ResubmittedBanner, { resubmission: r }));
    assert.match(out, /data-resubmitted-banner/);
    assert.match(out, /role="status"/);
    assert.match(out, /Only those sections need reviewing again; the rest keep their review\./);
  });

  it("nothing changed says so", () => {
    const r = round.latestResubmission({ round: 1, events: [{ ...history.events[1], changes: { changed: [], added: [], removed: [] } }] });
    assert.equal(round.resubmissionText(r), "Resubmitted by Sam Lee, round 1: no sections changed");
    assert.match(html(createElement(ResubmittedBanner, { resubmission: r })), /Every section keeps its review\./);
  });

  it("no banner while it is with the inspector, before any return, or for an older round", () => {
    assert.equal(round.latestResubmission(null), null);
    assert.equal(round.latestResubmission({ round: 0, events: [] }), null);
    assert.equal(round.latestResubmission({ round: 2, events: history.events.slice(0, 3) }), null, "returned again, not yet back");
    assert.equal(round.latestResubmission({ round: 3, events: history.events }), null);
  });
});

describe("marks on the sections and in the lists", () => {
  const added = new Set(["garage"]);
  it("only sections changed or added in the CURRENT round are marked", () => {
    assert.equal(round.changeMark({ id: "a", key: "fences", changedInRound: 2, reviewStatus: "pending" }, 2, added), "changed");
    assert.equal(round.changeMark({ id: "b", key: "garage", changedInRound: 2, reviewStatus: "pending" }, 2, added), "new");
    assert.equal(round.changeMark({ id: "c", key: "fences", changedInRound: 1, reviewStatus: "approved" }, 2, added), null, "an older round");
    assert.equal(round.changeMark({ id: "d", key: "fences", changedInRound: null, reviewStatus: "approved" }, 2, added), null);
    assert.equal(round.changeMark({ id: "e", key: "fences", changedInRound: 0, reviewStatus: "pending" }, 0), null, "a first draft");
  });

  it("the badge reads Changed / New in round N", () => {
    assert.match(html(createElement(ChangedBadge, { mark: "changed", round: 2 })), /data-changed-badge="changed"[^>]*>Changed in round 2</);
    assert.match(html(createElement(ChangedBadge, { mark: "new", round: 2 })), />New in round 2</);
  });

  it("the lists count the changed sections still to review, only once it is back for review", () => {
    const sections = [
      { id: "1", changedInRound: 2, reviewStatus: "pending" },
      { id: "2", changedInRound: 2, reviewStatus: "approved" },
      { id: "3", changedInRound: 1, reviewStatus: "pending" },
      { id: "4", changedInRound: null, reviewStatus: "pending" },
    ];
    assert.equal(round.changedToReview({ status: "submitted", returnCount: 2, sections }), 1);
    assert.equal(round.changedToReview({ status: "draft", returnCount: 2, sections }), 0, "with the inspector");
    assert.equal(round.changedToReview({ status: "submitted", returnCount: 0, sections }), 0);
    assert.match(html(createElement(ChangedCount, { count: 3 })), />3 changed</);
    assert.equal(html(createElement(ChangedCount, { count: 0 })), "");
    for (const p of ["src/web/pages/reviewer/ReviewerInspections.tsx", "src/web/pages/admin/AdminInspections.tsx"]) {
      assert.match(src(p), /<ChangedCount count=\{changedToReview\(ins\)\} \/>/, p);
    }
  });
});

describe("a changed section: the new text next to the reviewer's previous text", () => {
  const previous = { round: 2, reviewStatus: "APPROVED", reviewComment: "Tidied", reportText: "Fences: as the reviewer put it.\n\nGate leaning.", textEdits: {}, at: "2026-12-03T00:00:00.000Z" };
  it("only for a section changed in the current round with what the reviewer had", () => {
    assert.equal(round.previousFor({ changedInRound: 2, previousReview: previous }, 2), previous);
    assert.equal(round.previousFor({ changedInRound: 1, previousReview: { ...previous, round: 1 } }, 2), null);
    assert.equal(round.previousFor({ changedInRound: 2, previousReview: null }, 2), null);
  });

  it("shows both texts and lets the reviewer start from either (or the new text with their edits put back)", () => {
    const used = [];
    const el = createElement(ChangedSectionCompare, { round: 2, previous, newText: "Fences: timber, poor condition.", newWithEdits: "Fences: timber, poor (reviewer).", busy: false, onUse: (t) => used.push(t) });
    const out = html(el);
    assert.match(out, /Changed in round 2 — review it again/);
    assert.match(out, /it was approved\)\. Your comment and text edits are kept\./);
    assert.match(out, /It is not printed until you do\./);
    assert.match(out, /data-compare-column="new".*Fences: timber, poor condition\./s);
    assert.match(out, /data-compare-column="previous".*Fences: as the reviewer put it\..*Gate leaning\./s);
    assert.match(out, /data-use-text="new"[^>]*>Start from the new text</);
    assert.match(out, /data-use-text="new-with-edits"[^>]*>New text with my edits</);
    assert.match(out, /data-use-text="previous"[^>]*>Start from my previous text</);
    // The buttons give the matching text.
    const props = el.props;
    props.onUse(props.newText); props.onUse(props.previous.reportText);
    assert.deepEqual(used, ["Fences: timber, poor condition.", "Fences: as the reviewer put it.\n\nGate leaning."]);
  });

  it("no 'with my edits' button when there are none to put back", () => {
    assert.doesNotMatch(html(createElement(ChangedSectionCompare, { round: 2, previous, newText: "A.", newWithEdits: null, busy: false, onUse: () => {} })), /new-with-edits/);
  });

  it("the review page wires it in: history fetched, banner, badges, compare panel above the approve controls", () => {
    const page = src("src/web/pages/reviewer/ReviewerFormView.tsx");
    assert.match(page, /api\.inspectionHistory\(inspection\.id\)/);
    assert.match(page, /\{!returned && resubmission && <ResubmittedBanner resubmission=\{resubmission\} \/>\}/);
    assert.match(page, /mark=\{changeMark\(s, inspection\.returnCount, resubmission\?\.addedKeys\)\}/);
    assert.match(page, /previousFor\(selectedSection, inspection\.returnCount\)/);
    // The new text is written from the inspector's answers, not taken from anything of the reviewer's.
    assert.match(page, /flattenSectionToDraft\(template\.fields, answers, selectedKey, reportProfileOf\(inspection\.type, inspection\.propertyType\)\)\.reportText/);
    const compare = page.indexOf("<ChangedSectionCompare");
    assert.ok(compare > 0 && compare < page.indexOf("Divider before review controls"));
    assert.match(page, /onUse=\{\(text\) => updateSectionReportText\(selectedSection\.id, text\)\}/);
  });
});
