// Run with: npm test
// Where the inspector left an inspection (phone events inspection.exit / inspection.exit_unexpected, acespect-mobile and acespect-ios
// services/inspectionExit.ts): one readable line in the inspection's Audit timeline and on the Audit log page, and both actions in the
// Audit log's action filter.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true, fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{}}' }, logLevel: "error" });
after(() => server.close());
const { labelOf, extraMessage, EXIT_ACTIONS } = await server.ssrLoadModule("/src/web/auditApi.ts");
const { actionOptions } = await server.ssrLoadModule("/src/web/pages/admin/AdminAuditLog.tsx");

const exit = (metadata) => ({ action: "inspection.exit", message: "Left at elevations (back)", metadata });

describe("where the inspector left an inspection", () => {
  it("reads as one line, with what was not sent yet", () => {
    assert.equal(labelOf(exit({ sectionKey: "elevations", sectionName: "Elevations", screen: "Rear", how: "home_or_other_app", unsentSections: 2, unsentPhotos: 5 })), "Left at Elevations – Rear (app closed) · 2 sections, 5 photos unsent");
    assert.equal(labelOf(exit({ sectionKey: "internal_areas", sectionName: "Internal Areas", how: "back", unsentSections: 0, unsentPhotos: 0 })), "Left at Internal Areas (back button)");
    assert.equal(labelOf(exit({ sectionName: "Internal Areas", how: "back", unsentSections: 1, unsentPhotos: 0 })), "Left at Internal Areas (back button) · 1 section, 0 photos unsent");
  });

  it("says how they left, for every way", () => {
    const how = (h, extra = {}) => labelOf(exit({ sectionName: "Roof", how: h, ...extra }));
    assert.equal(how("back"), "Left at Roof (back button)");
    assert.equal(how("home_or_other_app"), "Left at Roof (app closed)");
    assert.equal(how("camera", { via: "camera" }), "Left at Roof (from the camera)");
    assert.equal(how("camera", { via: "gallery" }), "Left at Roof (from the gallery)");
    assert.equal(how("screen_locked"), "Left at Roof (screen locked)");
    assert.equal(how("switched_inspection"), "Left at Roof (switched to another inspection)");
    assert.equal(how("logout"), "Left at Roof (logged out)");
    assert.equal(how("submit"), "Left at Roof (submitted)");
  });

  it("outside a section it names the screen, or the inspection", () => {
    assert.equal(labelOf(exit({ screen: "Report summary", how: "submit" })), "Left at Report summary (submitted)");
    assert.equal(labelOf(exit({ how: "logout" })), "Left at the inspection (logged out)");
    assert.equal(labelOf({ action: "inspection.exit", metadata: null }), "Left at the inspection");
  });

  it("a crash or forced close says where and when the app was last seen", () => {
    const at = new Date(2026, 11, 22, 10, 41).toISOString(); // 10:41 on this computer's clock
    assert.equal(labelOf({ action: "inspection.exit_unexpected", metadata: { sectionKey: "internal_areas", sectionName: "Internal Areas", lastSeenAt: at } }), "App closed unexpectedly at Internal Areas (last seen 10:41)");
    assert.equal(labelOf({ action: "inspection.exit_unexpected", metadata: {} }), "App closed unexpectedly at the inspection");
  });

  it("the line is not repeated by the phone's own message; other entries keep theirs", () => {
    assert.equal(extraMessage(exit({ how: "back" })), null);
    assert.equal(extraMessage({ action: "submit.queued", message: "kept" }), "kept");
  });

  it("both actions are always in the Audit log's action filter, and there is a preset for them", () => {
    assert.deepEqual([...EXIT_ACTIONS], ["inspection.exit", "inspection.exit_unexpected"]);
    assert.deepEqual(actionOptions([{ value: "app.start", count: 4 }]).map((a) => a.value), ["app.start", "inspection.exit", "inspection.exit_unexpected"]);
    assert.deepEqual(actionOptions([{ value: "inspection.exit", count: 3 }]).map((a) => `${a.value}:${a.count}`), ["inspection.exit:3", "inspection.exit_unexpected:0"]);
    const page = readFileSync(resolve(webRoot, "src/web/pages/admin/AdminAuditLog.tsx"), "utf8");
    assert.match(page, /label: "Where inspectors left", filters: \{ action: EXIT_ACTIONS\.join\(","\) \}/);
    assert.match(page, /actionOptions\(facets\?\.actions \?\? \[\]\)/);
  });

  it("the timeline and the log page both use the line", () => {
    for (const f of ["src/web/components/AuditTimeline.tsx", "src/web/pages/admin/AdminAuditLog.tsx"]) {
      const src = readFileSync(resolve(webRoot, f), "utf8");
      assert.match(src, /labelOf\(e\)/, f);
      assert.match(src, /extraMessage\(e\)/, f);
    }
  });
});
