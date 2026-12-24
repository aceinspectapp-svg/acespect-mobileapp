// "Move to review": an admin sends an inspection for review when its inspector has not: one that was returned, or one the inspector sent in
// from the phone (which leaves it a draft). Who gets the button, what the confirmation says, how the history and the review page's banner
// tell it afterwards, and the "Sent from phone" mark. The server's part: backend modules/web/moveToReview.flow.test.ts.
//
// Run with: npm test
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
const { canMoveToReview } = await server.ssrLoadModule("/src/web/reviewerQueue.ts");
const { sentFromPhoneAt } = await server.ssrLoadModule("/src/web/mockData.ts");
const { SentFromPhone, SentFromPhoneBanner } = await server.ssrLoadModule("/src/web/components/SentFromPhone.tsx");
const { MoveToReviewDialog, sinceReturned } = await server.ssrLoadModule("/src/web/components/MoveToReviewDialog.tsx");
const { historyLine, latestResubmission, resubmissionText, peopleLines } = await server.ssrLoadModule("/src/web/reviewRound.ts");

const returned = { at: "2026-12-18T01:00:00.000Z", byId: "r1", reason: "Retake photos", revisions: [] };
const ins = (over = {}) => ({
  id: "i", jobNo: "VIC-26-00731", inspectorId: "con", reviewerId: "r1", status: "draft", returned, returnCount: 1, lastSavedAt: "2026-12-18T01:00:00.020Z",
  sections: [{ key: "driveway", name: "Driveway", changedInRound: null }, { key: "roof", name: "Roof", changedInRound: null }], ...over,
});
const html = (el) => renderToStaticMarkup(el).replaceAll("&#x27;", "'").replaceAll("&quot;", '"');

describe("who can move it", () => {
  it("an admin, while it is with the inspector", () => {
    assert.equal(canMoveToReview({ id: "a", role: "admin" }, ins()), true);
    for (const role of ["reviewer", "inspector"]) assert.equal(canMoveToReview({ id: "r1", role }, ins()), false, role);
    assert.equal(canMoveToReview(null, ins()), false);
  });
  it("one the inspector sent in from the phone, which leaves it a draft", () => {
    assert.equal(canMoveToReview({ id: "a", role: "admin" }, ins({ returned: null, submittedFromPhoneAt: "2026-12-19T00:00:00.000Z" })), true);
    assert.equal(canMoveToReview({ id: "r1", role: "reviewer" }, ins({ returned: null, submittedFromPhoneAt: "2026-12-19T00:00:00.000Z" })), false);
  });
  it("not a draft still being done, nor one in review", () => {
    assert.equal(canMoveToReview({ id: "a", role: "admin" }, ins({ returned: null })), false);
    assert.equal(canMoveToReview({ id: "a", role: "admin" }, ins({ status: "in-review", returned: null })), false);
  });
});

describe("what the admin is told first", () => {
  const dialog = (over, props = {}) => html(createElement(MoveToReviewDialog, { inspection: ins(over), inspectorName: "Con", reviewerName: "Rita", onConfirm: async () => undefined, onClose: () => undefined, ...props }));
  it("the return itself is not a save by the inspector", () => {
    assert.deepEqual(sinceReturned(ins()), { savedAt: null, changed: [] });
    const out = dialog({});
    assert.match(out, /Move VIC-26-00731 to review/);
    assert.match(out, /since:<\/b> nothing saved/);
    assert.match(out, /changed since:<\/b> none/);
  });
  it("when they last saved, and what they changed", () => {
    const over = { lastSavedAt: "2026-12-19T03:30:00.000Z", sections: [{ key: "driveway", name: "Driveway", changedInRound: 1 }, { key: "roof", name: "Roof", changedInRound: null }] };
    assert.deepEqual(sinceReturned(ins(over)), { savedAt: over.lastSavedAt, changed: ["Driveway"] });
    const out = dialog(over);
    assert.match(out, /19 Dec 2026, 2:30\s?pm/i);
    assert.match(out, /changed since:<\/b> Driveway</);
  });
  it("changes of an earlier round are not this one's", () => {
    assert.deepEqual(sinceReturned(ins({ returnCount: 2, sections: [{ key: "driveway", name: "Driveway", changedInRound: 1 }] })).changed, []);
  });
  it("where it goes, and that unsaved phone work is not in it", () => {
    assert.match(dialog({}), /to its reviewer, Rita/);
    assert.match(dialog({ reviewerId: null }, { reviewerName: null }), /to the unassigned list for a reviewer to take/);
    assert.match(dialog({}), /Anything still only on Con’s phone will not be included/);
  });
});

describe('"Sent from phone"', () => {
  const at = "2026-12-19T03:30:00.000Z";
  it("a draft sent in from the phone, until it is sent for review", () => {
    assert.equal(sentFromPhoneAt(ins({ returned: null, submittedFromPhoneAt: at })), at);
    assert.equal(sentFromPhoneAt(ins({ returned: null, submittedFromPhoneAt: null })), null);
    assert.equal(sentFromPhoneAt(ins({ status: "submitted", returned: null, submittedFromPhoneAt: at })), null);
  });
  it("one returned afterwards has to be sent again", () => {
    assert.equal(sentFromPhoneAt(ins({ submittedFromPhoneAt: "2026-12-17T00:00:00.000Z" })), null);
    assert.equal(sentFromPhoneAt(ins({ submittedFromPhoneAt: at })), at);
  });
  it("is marked in the lists, explained on the review page and in the confirmation", () => {
    assert.match(html(createElement(SentFromPhone, { inspection: ins({ returned: null, submittedFromPhoneAt: at }) })), /Sent from phone/);
    assert.equal(html(createElement(SentFromPhone, { inspection: ins() })), "");
    const banner = (onMove) => html(createElement(SentFromPhoneBanner, { at, inspectorName: "Con", onMove }));
    assert.match(banner(() => undefined), /Con sent it in from the phone<\/strong> on 19 Dec 2026, 2:30\s?pm\. It stays a draft until they send it for review from the website\..*Move to review/i);
    assert.doesNotMatch(banner(null), /Move to review/);
    const dialog = html(createElement(MoveToReviewDialog, { inspection: ins({ returned: null, returnCount: 0, reviewerId: null, submittedFromPhoneAt: at }), inspectorName: "Con", reviewerName: null, onConfirm: async () => undefined, onClose: () => undefined }));
    assert.match(dialog, /Sent in from the phone:<\/b> 19 Dec 2026/);
    assert.doesNotMatch(dialog, /Returned:|changed since/);
  });
});

describe("afterwards", () => {
  const ada = { id: "a", name: "Ada Admin", role: "ADMIN" };
  const con = { id: "con", name: "Con", role: "INSPECTOR" };
  const moved = { id: "2", round: 1, kind: "RESUBMITTED", by: ada, to: null, from: con, reason: "", changes: { changed: [{ key: "driveway", name: "Driveway" }], added: [], removed: [] }, at: "2026-12-24T01:00:00.000Z" };
  const history = {
    round: 1,
    people: { originalInspector: con, withInspector: null, originalReviewer: null, currentReviewer: null, editors: [{ round: 1, by: con, changed: ["Driveway"], added: [], removed: [], at: moved.at }] },
    events: [{ id: "1", round: 1, kind: "RETURNED", by: ada, to: con, from: null, reason: "Retake photos", changes: {}, at: returned.at }, moved],
  };
  it("the history says an admin moved it, and from whom", () => {
    assert.equal(historyLine(moved), "Round 1 · Moved to review by Ada Admin (it was with Con): changed — Driveway");
    assert.equal(historyLine({ ...moved, by: con, from: null }), "Round 1 · Sent back for review by Con: changed — Driveway", "an inspector sending it reads as before");
  });
  it("so does the review page's banner", () => {
    assert.equal(resubmissionText(latestResubmission(history)), "Moved to review by Ada Admin (it was with Con), round 1: changed — Driveway");
  });
  it("the admin is not listed as another inspector who worked on it", () => {
    assert.deepEqual(peopleLines(history.people), [["Inspector", "Con (on the report)"], ["Reviewer", "unassigned"]]);
  });
  it("the button is on the returned banner, for whoever may use it", () => {
    const page = readFileSync(resolve(webRoot, "src/web/pages/reviewer/ReviewerFormView.tsx"), "utf8").replace(/\r\n/g, "\n");
    const banner = page.slice(page.indexOf("data-returned-banner"), page.indexOf("<ResubmittedBanner"));
    assert.match(banner, /canMoveToReview\(currentUser, inspection\) && <MoveToReviewButton /);
  });
});
