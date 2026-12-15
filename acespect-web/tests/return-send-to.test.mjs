// Run with: npm test
// "Send to…" on the review page: pass a submitted inspection to another inspector (who changes it and sends it back) or straight to another
// reviewer, with a required reason; "Return to inspector" stays (always the inspector who did it). Who did what is always on the page; the
// inspector it was passed from reads it only; both phone apps treat 409 WITH_OTHER_INSPECTOR as final. (The server side:
// acespect-backend/src/modules/web/sendTo.flow.test.ts.)
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(webRoot, "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true, fs: { strict: false } }, logLevel: "error" });
after(() => server.close());
const round = await server.ssrLoadModule("/src/web/reviewRound.ts");
const dialog = await server.ssrLoadModule("/src/web/components/SendToDialog.tsx");
const { InspectionPeople } = await server.ssrLoadModule("/src/web/components/InspectionPeople.tsx");
const src = (p) => readFileSync(resolve(webRoot, p), "utf8");
const appSrc = (p) => readFileSync(resolve(repo, p), "utf8");
const html = (el) => renderToStaticMarkup(el).replaceAll("&#x27;", "'").replaceAll("&quot;", '"');

const A = { id: "a", name: "Alex Original", role: "INSPECTOR" };
const B = { id: "b", name: "Bea Second", role: "INSPECTOR" };
const R1 = { id: "r1", name: "Rae First", role: "REVIEWER" };
const R2 = { id: "r2", name: "Ray Now", role: "REVIEWER" };
const ev = (id, round, kind, by, to, reason = "", changes = {}) => ({ id, round, kind, by, to, reason, changes, at: `2026-12-0${id}T01:00:00.000Z` });
const history = {
  round: 2,
  people: { originalInspector: A, withInspector: null, originalReviewer: R1, currentReviewer: R2, editors: [
    { round: 1, by: B, changed: ["Fences"], added: [], removed: [], at: "2026-12-02T00:00:00.000Z" },
    { round: 2, by: A, changed: [], added: ["Garage"], removed: ["Pool / Spa"], at: "2026-12-04T00:00:00.000Z" },
  ] },
  events: [
    ev("1", 1, "SENT_TO_INSPECTOR", R1, B, "B knows this site"),
    ev("2", 1, "RESUBMITTED", B, null, "", { changed: [{ key: "fences", name: "Fences" }], added: [], removed: [] }),
    ev("3", 1, "SENT_TO_REVIEWER", R1, R2, "On leave"),
    ev("4", 2, "RETURNED", R2, A, "One more photo"),
    ev("5", 2, "HANDED_BACK", { id: "adm", name: "Ada Admin", role: "ADMIN" }, A, "Bea Second was switched off"),
    ev("6", 2, "RESUBMITTED", A, null, "", { changed: [], added: [{ key: "garage", name: "Garage" }], removed: [{ key: "pool", name: "Pool / Spa" }] }),
  ],
};

describe("who did what, always on the inspection", () => {
  it("the inspector on the report, other inspectors with the sections they changed per round, the first and the current reviewer", () => {
    assert.deepEqual(round.peopleLines(history.people), [
      ["Inspector", "Alex Original (on the report)"],
      ["Other inspectors", "Bea Second, round 1: changed — Fences"],
      ["Reviewer", "Ray Now"],
      ["First reviewer", "Rae First"],
    ]);
    // While another inspector has it.
    assert.deepEqual(round.peopleLines({ ...history.people, withInspector: B, editors: [] }).slice(0, 2), [["Inspector", "Alex Original (on the report)"], ["Now with", "Bea Second (inspector)"]]);
  });

  it("every history entry: round, what, who, to whom, why", () => {
    assert.deepEqual(history.events.map(round.historyLine), [
      "Round 1 · Sent to Bea Second (inspector) by Rae First: B knows this site",
      "Round 1 · Sent back for review by Bea Second: changed — Fences",
      "Round 1 · Passed to Ray Now (reviewer) by Rae First: On leave",
      "Round 2 · Returned to Alex Original by Ray Now: One more photo",
      "Round 2 · Handed back to Alex Original: Bea Second was switched off",
      "Round 2 · Sent back for review by Alex Original: new — Garage; removed — Pool / Spa",
    ]);
  });

  it("the strip shows the people, and the history opens from it", () => {
    const out = html(createElement(InspectionPeople, { history }));
    assert.match(out, /data-inspection-people/);
    assert.match(out, /<b>Inspector:<\/b> Alex Original \(on the report\)/);
    assert.match(out, /<b>First reviewer:<\/b> Rae First/);
    assert.match(out, /data-history-toggle[^>]*>History \(6\)</);
    assert.equal(html(createElement(InspectionPeople, { history: { round: 0, events: [] } })), "");
  });

  it("the round banner ignores a pass to another reviewer, and a send to an inspector starts a round", () => {
    assert.equal(round.latestResubmission(history)?.round, 2);
    const afterReviewerPass = { round: 1, events: history.events.slice(0, 3) };
    assert.equal(round.latestResubmission(afterReviewerPass)?.by, "Bea Second", "still the round-1 resubmission");
    assert.equal(round.latestResubmission({ round: 1, events: history.events.slice(0, 1) }), null, "with inspector B now");
  });
});

describe("the Send to… dialog", () => {
  it("inspectors and reviewers by name and role; what happens next for each", () => {
    assert.equal(dialog.targetLabel({ id: "b", name: "Bea Second", role: "inspector" }), "Bea Second — Inspector");
    assert.equal(dialog.targetLabel({ id: "r", name: "Ray Now", role: "reviewer" }), "Ray Now — Reviewer");
    assert.match(dialog.sendExplanation({ id: "b", name: "Bea Second", role: "inspector" }, "Alex Original"), /Alex Original stays its inspector on the report and can only read it meanwhile\. Only the sections Bea Second changes need reviewing again\./);
    assert.match(dialog.sendExplanation({ id: "r", name: "Ray Now", role: "reviewer" }, "Alex Original"), /moves to Ray Now's queue now \(no need to accept it\), with every approval kept/);
    assert.equal(dialog.sendExplanation(undefined, "A"), "Choose an inspector or a reviewer.");
  });

  it("is a modal with a dropdown and a required reason; nothing can be sent before both are given", () => {
    const out = html(createElement(dialog.SendToDialog, { jobNo: "VIC-1", originalInspector: "Alex", loadTargets: () => new Promise(() => {}), onConfirm: async () => {}, onClose: () => {} }));
    assert.match(out, /role="dialog"/);
    assert.match(out, /aria-modal="true"/);
    assert.match(out, />Send VIC-1 to…</);
    assert.match(out, /<select[^>]*data-send-target/);
    assert.match(out, /<textarea[^>]*data-send-reason/);
    assert.match(out, /<button[^>]*data-send-confirm=""[^>]*disabled=""/);
    const s = src("src/web/components/SendToDialog.tsx");
    assert.match(s, /<optgroup label="Inspectors">/);
    assert.match(s, /<optgroup label="Reviewers">/);
    assert.match(s, /const ready = !!target && !!trimmed && !busy;/);
  });

  it("the review page has Send to… next to Return to inspector, for the same people, and shows who did what", () => {
    const page = src("src/web/pages/reviewer/ReviewerFormView.tsx");
    const ret = page.indexOf("data-return-open");
    const send = page.indexOf("data-send-open");
    assert.ok(ret > 0 && send > ret, "Send to… follows Return to inspector");
    assert.equal((page.slice(ret - 200, send).match(/\{canReturn && \(/g) ?? []).length, 2, "same permission as Return");
    assert.match(page, /api\.sendTo\(inspection\.id, target\.id, reason\)/);
    assert.match(page, /if \(!res\.inspection\) \{ navigate\("\/reviewer\/dashboard"\); return; \}/);
    assert.match(page, /\{history\?\.people && <InspectionPeople history=\{history\} \/>\}/);
    assert.match(page, /inspection\.withInspectorId \? `Sent to \$\{getUser\(inspection\.withInspectorId\)\?\.name \?\? "another inspector"\}` : `Returned to \$\{inspectorName\}`/);
  });
});

describe("the inspectors on the web", () => {
  it("the one it was passed to has it on their dashboard and edits it; the one who did it reads it", () => {
    assert.match(src("src/web/data.tsx"), /inspections\.filter\(\(i\) => i\.inspectorId === inspectorId \|\| i\.withInspectorId === inspectorId\)/);
    const dash = src("src/web/pages/inspector/InspectorDashboard.tsx");
    assert.match(dash, /const canEdit = ins\.status === "draft" && \(!ins\.withInspectorId \|\| ins\.withInspectorId === currentUser\?\.id\);/);
    const editor = src("src/web/pages/inspector/InspectorFormEditor.tsx");
    assert.match(editor, /const passedOn = !!inspection\?\.withInspectorId && inspection\.withInspectorId !== currentUser\?\.id;/);
    assert.match(editor, /const isDraft = inspection\?\.status === "draft" && !passedOn;/);
    assert.match(editor, /data-passed-on-banner/);
    assert.match(editor, /You stay its inspector on the report\./);
  });
});

describe("both phone apps: passed to another inspector is final", () => {
  const both = (p) => [appSrc(`acespect-ios/src/${p}`), appSrc(`acespect-mobile/src/${p}`)];
  it("the same helper, message and code in acespect-mobile and acespect-ios", () => {
    const [ios, android] = both("utils/withOtherInspector.ts");
    assert.equal(ios, android);
    assert.match(ios, /WITH_OTHER_INSPECTOR_MESSAGE = 'This inspection was passed to another inspector\.'/);
    assert.match(ios, /res\?\.status === 409 && res\.data\?\.error\?\.code === WITH_OTHER_INSPECTOR/);
    assert.equal(...both("services/liveSync.ts"));
    assert.equal(...both("screens/inspection/ReturnedInspectionsScreen.tsx"));
  });

  it("the background save stops for good and says so", () => {
    for (const s of both("services/liveSync.ts")) {
      // The draft is marked stopped (that is what the sections screen shows) and the answer is final for it...
      assert.match(s, /if \(isWithOtherInspector\(err\)\) \{ stopped\.set\(d, WITH_OTHER_INSPECTOR_MESSAGE\); return 'final'; \}/);
      assert.match(s, /if \(open && stopped\.has\(open\)\) next = \{ state: 'stopped', savedSections, lastError: stopped\.get\(open\) \};/);
      // ...so everything still waiting for that draft is dropped, never retried (the retry timer is only for a failure that is thrown).
      assert.equal(s.match(/if \(r === 'final'\) \{ delete pending\[d\]; await persist\(\); (break|continue); \}/g)?.length, 2);
      const put = s.slice(s.indexOf("async function put("), s.indexOf("async function run("));
      assert.doesNotMatch(put, /setTimeout/);
    }
    for (const s of both("screens/inspection/InspectionSectionsScreen.tsx")) {
      assert.match(s, /backup\.state === 'stopped' && \([\s\S]*?\{backup\.lastError\}/);
    }
  });

  it("a queued submission is marked final, kept on the phone, never retried (automatically or by Retry now)", () => {
    for (const s of both("services/syncManager.ts")) {
      assert.match(s, /if \(entry\.final\) continue;/);
      assert.match(s, /if \(isWithOtherInspector\(err\)\) \{[\s\S]*?final: WITH_OTHER_INSPECTOR_MESSAGE[\s\S]*?continue;/);
      assert.match(s, /mine\(\)\.filter\(\(e\) => !e\.final && e\.attempts > 0 && e\.attempts < 12\)/);
    }
    for (const s of both("services/offlineStorage.ts")) assert.match(s, /final\?: string;/);
  });

  it("the Returned list says when it was sent to you and whose it is", () => {
    const [s] = both("screens/inspection/ReturnedInspectionsScreen.tsx");
    assert.match(s, /\{item\.originalInspector \? 'Sent to you' : 'Returned'\}/);
    assert.match(s, /Original inspector: \{item\.originalInspector\}/);
  });
});
