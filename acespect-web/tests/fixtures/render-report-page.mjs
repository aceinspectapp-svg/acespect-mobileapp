// Prints the whole report page (pages/ReportView.tsx, as the PDF / Word printer sees it: navigator.webdriver) for one inspection, from
// templates and answers, for the tests that need what the page itself adds to the sections (the pool and spa disclaimer, the photo
// numbers across the whole report). The page's data hooks are replaced by the inspection given; nothing else is.
//
// `webRoot` is the acespect-web folder to print with, so the same answers can be printed with another commit (to make a fixture).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createTestServer } from "./vite-test-server.mjs";

const TITLES = { dilapidation: "Dilapidation", investigations: "Investigations", pre_purchase: "Pre-Purchase" };
const PROPS = { residential_house: "Residential House", apartment: "Apartment", commercial_properties: "Commercial Properties", public_assets: "Public Assets" };

export async function reportPageRenderer(webRoot) {
  const { createServer } = await import(pathToFileURL(resolve(webRoot, "node_modules/vite/dist/node/index.js")).href);
  const stub = {
    name: "report-page-stubs",
    enforce: "pre",
    async resolveId(id, importer) {
      if (id === "virtual:report-page") return "\0report-page";
      if (id === "../data" && importer?.includes("/pages/ReportView")) return "\0stub-data";
    },
    async load(id) {
      if (id === "\0report-page") {
        return `import { createElement } from "react"; import { MemoryRouter, Routes, Route } from "react-router";
          import { ReportBody, ReportView } from ${JSON.stringify(resolve(webRoot, "src/web/pages/ReportView.tsx"))};
          export const page = () => createElement(MemoryRouter, { initialEntries: ["/report/i"] }, createElement(Routes, null, createElement(Route, { path: "/report/:id", element: createElement(ReportView) })));
          export const body = (props) => createElement(MemoryRouter, null, createElement(ReportBody, props));
          export { renderToStaticMarkup } from "react-dom/server";`;
      }
      if (id === "\0stub-data") {
        const real = (await this.resolve("../data", resolve(webRoot, "src/web/pages/ReportView.tsx"))).id;
        return `export * from ${JSON.stringify(real)};
          export const useAppData = () => ({ getUser: () => undefined, loading: false, currentUser: null });
          export const useInspectionDetail = () => ({ inspection: globalThis.__REPORT_PAGE_INSPECTION__, loadingDetail: false });`;
      }
    },
  };
  const server = await createTestServer({ root: webRoot, plugins: [stub] }, createServer);
  const { flattenSectionToDraft } = await server.ssrLoadModule("/src/web/templateFields.ts");
  const { page, body, renderToStaticMarkup } = await server.ssrLoadModule("virtual:report-page");

  const latest = new Map();
  for (const t of JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"))) {
    const k = `${t.inspectionType}|${t.propertyType}|${t.sectionKey}`;
    if (!latest.has(k) || latest.get(k).version < t.version) latest.set(k, t);
  }
  /** The latest published form of each section of a report type, by key. */
  const formsOf = (inspectionType, propertyType) =>
    new Map([...latest].filter(([k]) => k.startsWith(`${inspectionType}|${propertyType}|`)).map(([k, t]) => [k.split("|")[2], t]));

  /**
   * The inspection as the server sends it, for these sections' answers (by section key; `photos` by section key: the photos uploaded in it,
   * as the server lists them). `extra`: more of the inspection (e.g. `deletedPhotoIds`); `extra.sectionExtra[key]`: more of that section
   * (e.g. `excludedPhotoUrls`).
   */
  function inspectionOf({ inspectionType, propertyType }, answersByKey, photosByKey = {}, { sectionExtra = {}, ...extra } = {}) {
    const forms = formsOf(inspectionType, propertyType);
    const keys = [...forms.keys()].sort();
    const sections = keys.map((key, i) => {
      const t = forms.get(key);
      const answers = answersByKey[key] ?? {};
      const d = key === "job-info" ? { reportText: "", damages: [], fields: answers } : flattenSectionToDraft(t.fields, answers, key, { inspectionType, propertyType });
      return { id: `s${i}`, key, name: t.name, reviewStatus: "approved", reportText: d.reportText, answers, fields: d.fields, photos: photosByKey[key] ?? [], damages: d.damages.map((x, j) => ({ id: `s${i}-d${j}`, ...x })), ...sectionExtra[key] };
    });
    return { id: "i", jobNo: "R", address: "1 Test St", suburb: "Testville", client: "C", inspectorId: "u", reviewerId: null, date: "2026-11-01", submittedAt: null, type: TITLES[inspectionType], propertyType: PROPS[propertyType], status: "approved", overallProgress: 100, sections, notes: "", photoArchiveUrl: null, ...extra };
  }

  /** The page's HTML for an inspection. Printed as of one fixed day, in UTC, so it is the same on any day. */
  function renderInspection(inspection) {
    const RealDate = globalThis.Date, realTz = process.env.TZ, realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const FIXED = new RealDate("2026-11-01T12:00:00Z").getTime();
    process.env.TZ = "UTC";
    globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [FIXED])); } static now() { return FIXED; } };
    Object.defineProperty(globalThis, "navigator", { value: { webdriver: true, userAgent: "node" }, configurable: true });
    globalThis.__REPORT_PAGE_INSPECTION__ = inspection;
    // (React says useLayoutEffect does nothing when printed on a server: true, and not this page's concern.)
    const realError = console.error;
    console.error = (...a) => { if (!/useLayoutEffect does nothing on the server/.test(String(a[0]))) realError(...a); };
    try {
      return renderToStaticMarkup(page());
    } finally {
      console.error = realError;
      globalThis.Date = RealDate;
      if (realTz === undefined) delete process.env.TZ; else process.env.TZ = realTz;
      if (realNavigator) Object.defineProperty(globalThis, "navigator", realNavigator); else delete globalThis.navigator;
      delete globalThis.__REPORT_PAGE_INSPECTION__;
    }
  }
  const render = (...answers) => renderInspection(inspectionOf(...answers));
  /** What stands on the page, for props of its own (a post-dilapidation's report needs the report it is compared with). */
  const renderBody = (props) => renderToStaticMarkup(body(props));
  return { render, renderInspection, renderBody, inspectionOf, formsOf, server, close: () => server.close() };
}

/** The page as plain text, one line per paragraph / cell. */
export function pageText(html) {
  return html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<(br|\/p|\/div|\/h\d|\/li|\/tr|\/td|\/th|\/span)[^>]*>/g, "\n").replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, " ")
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/**
 * Answers that walk through the options (3 sets, `v` 0 to 2), picked by each question's position. `skip`: questions left unanswered
 * (added later, so every other answer stays where it was). Photo answers are photo addresses /api/v1/media/<key>-<v>-a.
 */
export function walkingAnswers(fields, v, skip = new Set(), depth = 0) {
  const a = {};
  (fields ?? []).filter((f) => !skip.has(f.key)).forEach((f, i) => {
    const opts = (f.options ?? []).map((o) => o.value).filter((x) => x !== "not_obscured" && x !== "not_applicable_item");
    switch (f.type) {
      case "pill-select": case "color-select": case "select-tiles": if (opts.length) a[f.key] = opts[(i + v) % opts.length]; break;
      case "chip-multiselect": case "tile-multiselect": if (opts.length) a[f.key] = opts.slice(v % opts.length, (v % opts.length) + 2); break;
      case "yesno": a[f.key] = (i + v) % 2 ? "yes" : "no"; break;
      case "text": case "textarea": a[f.key] = v === 1 ? "" : `Text ${f.key}`; break;
      case "numeric": a[f.key] = v === 1 ? "" : 100 + i * 7 + v * 40; break;
      case "date": a[f.key] = "2026-11-01"; break;
      case "photos": a[f.key] = v === 1 ? [] : [`/api/v1/media/${f.key}-${v}-a`]; break;
      case "damage-list": if (depth < 3) a[f.key] = [walkingAnswers(f.itemFields, v, skip, depth + 1)]; break;
      case "repeating-group": {
        if (depth >= 3) break;
        const repeat = f.repeat ?? { presentation: "strip" };
        if (repeat.presentation === "strip") a[f.key] = [walkingAnswers(f.itemFields, v, skip, depth + 1), walkingAnswers(f.itemFields, v + 2, skip, depth + 1)];
        else a[f.key] = Object.fromEntries((repeat.fixedInstances ?? []).map((fi, j) => [fi.key, walkingAnswers(f.itemFields, v + j, skip, depth + 1)]));
        break;
      }
    }
  });
  return a;
}
