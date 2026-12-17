#!/usr/bin/env node
// BEFORE / AFTER / AFTER-NEW sample PDFs for the Construction Stage form changes of December 17 2026
// (acespect-backend/src/scripts/align-construction-form-dec17-2026.ts): Frame and PCI/Handover, House and Apartment, through the real
// report pipeline. Run it against a running backend + web app on an EMPTY scratch database whose templates are the published snapshot:
//
//   SMOKE_SCRIPT=scripts/construction-form-dec17-pdfs.mjs SAMPLES_OUT=<folder> \
//   DATABASE_URL=postgresql://user:pass@localhost:5432/scratch?schema=public scripts/ci/report-e2e.sh
//
//   1. The changed sections are put back as they were (tests/fixtures/construction-pre-dec17.json) and one fully answered inspection per
//      stage is submitted on them (every question answered, Plans & specifications, Client list of issues and the neighbour photos too).
//      Its report is BEFORE.
//   2. The template script is run with --apply, the same inspection is saved again as a reviewer would, and its report is AFTER: an old
//      inspection after the change. Its text must be the same as BEFORE.
//   3. A new inspection on the new forms: every section's Photos and Notes filled, the roof's "Other" answered as a defect with its
//      "Describe" text, Safety issues Yes. Its report is AFTER-NEW.
// The checks are written to compare.md.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { photosOf as shapePhotos, startPhotoServer } from "./lib/placeholder-photos.mjs";
import { makeFiller } from "./lib/form-filler.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const backend = resolve(here, "../../acespect-backend");
const API = (process.env.ACESPECT_API ?? "http://localhost:4000/api/v1").replace(/\/$/, "");
const EMAIL = process.env.SMOKE_EMAIL;
const PASSWORD = process.env.SMOKE_PASSWORD;
const OUT = resolve(process.env.SAMPLES_OUT ?? tmpdir());
const PHOTO_PORT = Number(process.env.PHOTO_PORT ?? 5198);
if (!EMAIL || !PASSWORD) throw new Error("SMOKE_EMAIL and SMOKE_PASSWORD are required");
const photoServer = await startPhotoServer(PHOTO_PORT);

const SNAP = JSON.parse(readFileSync(join(backend, "prisma/templates-snapshot.json"), "utf8"));
const PRE = JSON.parse(readFileSync(resolve(here, "../tests/fixtures/construction-pre-dec17.json"), "utf8")).sections;
const latestOf = (profile, key) =>
  SNAP.filter((t) => t.inspectionType === "construction_stage" && t.propertyType === profile && t.sectionKey === key).sort((a, b) => b.version - a.version)[0];
const nowOf = (profile, key) => latestOf(profile, key);
const oldOf = (profile, key) => {
  const t = latestOf(profile, key);
  const pre = PRE[`construction_stage|${profile}|${key}`];
  return pre ? { ...t, fields: pre.fields } : t;
};
const photosFor = () => shapePhotos("L P", "site", PHOTO_PORT);
const oldFiller = makeFiller({ tplOf: oldOf, photosFor });
const newFiller = makeFiller({ tplOf: nowOf, photosFor });

const PLAN = [
  { profile: "residential_house", title: "Residential House", short: "House" },
  { profile: "apartment", title: "Apartment", short: "Apartment" },
];
const STAGES = [["fr", "Frame", "fr_roof_frame"], ["pci", "PCI-Handover", "pci_roof"]];
const ROOF_NOTES = "Roof checked from the ceiling space and from a ladder at the eaves only; the upper roof was not walked.";
const OTHER_TEXT = "Whirlybird loose at the ridge cap and rattling in the wind";
const SECTION_NOTE = (key) => `Inspector's note for this section (${key}).`;

async function api(path, init = {}, token) {
  const res = await fetch(`${API}${path}`, { ...init, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers } });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path} -> ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res;
}
const login = await (await api("/auth/login", { method: "POST", body: JSON.stringify({ email: EMAIL, password: PASSWORD }) })).json();
const token = login.accessToken ?? login.tokens?.accessToken ?? login.token;

// ---- the templates in the scratch database -----------------------------------------------------------------------------------------
const { PrismaClient } = createRequire(join(backend, "package.json"))("@prisma/client");
const prisma = new PrismaClient();
async function publishOldForms() {
  const admin = await prisma.user.findFirst({ where: { role: "ADMIN" }, orderBy: { createdAt: "asc" } });
  for (const [k, old] of Object.entries(PRE)) {
    const [inspectionType, propertyType, sectionKey] = k.split("|");
    const where = { inspectionType, propertyType, sectionKey };
    const now = await prisma.inspectionTemplate.findFirst({ where: { ...where, status: "PUBLISHED" } });
    const latest = await prisma.inspectionTemplate.findFirst({ where, orderBy: { version: "desc" } });
    await prisma.inspectionTemplate.updateMany({ where: { ...where, status: "PUBLISHED" }, data: { status: "ARCHIVED" } });
    await prisma.inspectionTemplate.create({ data: { ...where, name: now.name, version: latest.version + 1, status: "PUBLISHED", publishedAt: new Date(), fields: old.fields, createdById: admin.id } });
  }
}
function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, env: { ...process.env, ACESPECT_API: API, ACESPECT_TOKEN: token }, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

// ---- inspections and their reports ----------------------------------------------------------------------------------------------------
const stageKeys = (plan, stage) => ["job-info", ...[...new Set(SNAP.filter((t) => t.inspectionType === "construction_stage" && t.propertyType === plan.profile && t.sectionKey.startsWith(`${stage}_`)).map((t) => t.sectionKey))]];
async function submit(plan, stage, filler, jobNo, extra = () => ({})) {
  const ctx = { jobNo, client: "Sample Builder Pty Ltd" };
  const sections = stageKeys(plan, stage).map((key, i) => {
    const s = filler.fillSection(plan.profile, key, ctx);
    return { key, name: s.name, icon: "", order: i, status: "complete", reportText: "", fields: {}, answers: { ...s.answers, ...extra(key, s.answers) }, photos: s.photos, damages: [] };
  });
  const out = await (await api("/inspections/submit", { method: "POST", body: JSON.stringify({ inspectionType: "Construction Stage", propertyType: plan.title, jobNo, address: "1 Sample Street", suburb: "Box Hill VIC 3128", client: ctx.client, date: "2026-12-17", sections }) }, token)).json();
  const id = out.inspection?.id ?? out.id ?? out.inspectionId;
  if (!id) throw new Error(`submit returned no id: ${JSON.stringify(out).slice(0, 300)}`);
  await api(`/inspections/${id}/finalize`, { method: "POST" }, token);
  return id;
}
async function print(id, file) {
  run("node", [join(here, "regenerate-report-text.mjs"), "--inspection", id, "--apply"]);
  const { inspection } = await (await api(`/web/inspections/${id}`, {}, token)).json();
  for (const s of inspection.sections) if (s.key !== "job-info") await api(`/web/sections/${s.id}`, { method: "PATCH", body: JSON.stringify({ reviewStatus: "approved" }) }, token);
  const res = await fetch(`${API}/inspections/${id}/report.pdf`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status !== 200) throw new Error(`report.pdf returned ${res.status}`);
  writeFileSync(join(OUT, file), Buffer.from(await res.arrayBuffer()));
  console.log(`  saved ${file}`);
}
const text = (file) => run("pdftotext", ["-layout", join(OUT, file), "-"]);

mkdirSync(OUT, { recursive: true });
console.log("== 1. BEFORE: the forms as they were");
await publishOldForms();
const olds = [];
let n = 0;
for (const plan of PLAN) for (const [stage, stageName, roofKey] of STAGES) {
  n += 1;
  const base = `${n}-${plan.short}-${stageName}`;
  const jobNo = `HV-26-CF0${n}`;
  const id = await submit(plan, stage, oldFiller, jobNo);
  await print(id, `${base}-BEFORE.pdf`);
  olds.push({ plan, stage, base, jobNo, id, roofKey });
}

console.log("\n== 2. AFTER: the template script changes the forms; the same inspections printed again");
console.log(run("npx", ["tsx", "src/scripts/align-construction-form-dec17-2026.ts", "--apply"], backend).split("\n").slice(-2).join("\n"));
for (const o of olds) await print(o.id, `${o.base}-AFTER.pdf`);

console.log("\n== 3. AFTER-NEW: new inspections on the new forms");
for (const o of olds) {
  const extra = (key) => {
    const t = nowOf(o.plan.profile, key);
    const out = {};
    if (t?.fields.some((f) => f.key === "sectionNotes")) out.sectionNotes = key === o.roofKey ? ROOF_NOTES : SECTION_NOTE(key);
    if (key === o.roofKey) {
      const other = t.fields.find((f) => f.key === "roof_other");
      out.roof_other = [other.defectOn].flat()[0];
      out.roof_other_note = OTHER_TEXT;
    }
    if (key.endsWith("_description")) { out.safetyIssues = "yes"; out.safetyDescribe = "Open trench at the front boundary without barricades."; }
    return out;
  };
  o.newId = await submit(o.plan, o.stage, newFiller, o.jobNo, extra);
  await print(o.newId, `${o.base}-AFTER-NEW.pdf`);
}

// ---- the checks -------------------------------------------------------------------------------------------------------------------------
const md = ["# Construction Stage form changes (December 17 2026) -- sample PDFs", "", "Text compared with pdftotext.", ""];
let bad = 0;
const check = (ok, what) => { if (!ok) bad += 1; md.push(`- ${ok ? "OK" : "**WRONG**"}: ${what}`); };
const flat = (s) => s.replace(/\s+/g, " ");
for (const o of olds) {
  md.push(`## ${o.base}`, "");
  const before = text(`${o.base}-BEFORE.pdf`), after = text(`${o.base}-AFTER.pdf`), neu = flat(text(`${o.base}-AFTER-NEW.pdf`));
  check(before === after, `${o.base}-BEFORE.pdf = ${o.base}-AFTER.pdf (an old inspection prints exactly as before)`);
  check(neu.includes(`Notes: ${ROOF_NOTES}`), "AFTER-NEW: the roof section's Notes print under its heading");
  check(neu.includes(SECTION_NOTE(`${o.stage}_site_facilities`)) || !nowOf(o.plan.profile, `${o.stage}_site_facilities`), "AFTER-NEW: another section's Notes print too");
  check(/whirlybird loose at the ridge cap/i.test(neu), "AFTER-NEW: the roof's Other prints as a defect, in the inspector's words");
  check(!/Inspector's note for this section \(\w+_description\)/.test(neu), "AFTER-NEW: Description has no Notes of its own");
  check(/Safety issues were noted on site/i.test(neu), "AFTER-NEW: Safety issues Yes still prints its sentence");
  md.push("");
}
writeFileSync(join(OUT, "compare.md"), md.join("\n"));
console.log(`\n${bad ? `${bad} check(s) FAILED` : "every check passed"}; wrote compare.md and the PDFs to ${OUT}`);
await prisma.$disconnect();
photoServer.close();
if (bad) process.exit(1);
