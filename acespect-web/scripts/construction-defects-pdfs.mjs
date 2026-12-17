#!/usr/bin/env node
// BEFORE / AFTER / AFTER-NEW sample PDFs for "Any defects identified at this stage?" on the Construction Stage Defects forms
// (acespect-backend/src/scripts/align-construction-defects-dec2026.ts), two stages per property type, through the real report pipeline.
// Run it against a running backend + web app on an EMPTY scratch database (scripts/ci/report-e2e.sh starts them):
//
//   SMOKE_SCRIPT=scripts/construction-defects-pdfs.mjs SAMPLES_OUT=<folder> \
//   DATABASE_URL=postgresql://user:pass@localhost:5432/scratch?schema=public scripts/ci/report-e2e.sh
//
//   1. The Defects forms are put back as they were before the question (tests/fixtures/construction-defects-pre-question.json) and two
//      inspections per stage are submitted on them: one with defects, one with none. Their reports are BEFORE.
//   2. The template script is run with --apply (the question is added), the same two inspections are saved again as a reviewer would, and
//      their reports are AFTER: an old inspection after the change.
//   3. Two new inspections on the new form: "Yes" with the same defects and "No". Their reports are AFTER-NEW.
// The text of each pair that must match is compared (pdftotext) and written to compare.md.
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
const tplOf = (profile, key) => SNAP.find((t) => t.inspectionType === "construction_stage" && t.propertyType === profile && t.sectionKey === key);
const PRE = JSON.parse(readFileSync(resolve(here, "../tests/fixtures/construction-defects-pre-question.json"), "utf8")).sections;
const { fillSection } = makeFiller({ tplOf, photosFor: () => shapePhotos("L P", "site", PHOTO_PORT) });

const PLAN = [
  { profile: "residential_house", title: "Residential House", short: "House", stages: [["fr", "Frame"], ["pci", "PCI-Handover"]] },
  { profile: "apartment", title: "Apartment", short: "Apartment", stages: [["sd", "Slab-Down"], ["lf", "Lock-up-and-Fixing"]] },
];
const DEFECTS = [
  { location: "Front left corner of the slab", description: "Crack in the slab edge, approximately 2 mm wide", photos: shapePhotos("L P", "defect-1", PHOTO_PORT) },
  { location: "Kitchen", description: "Wall frame out of plumb by 12 mm over 2.4 m", photos: shapePhotos("L", "defect-2", PHOTO_PORT) },
];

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
/** A checklist answer that raises a defect of its own ("Refer defects", or one listed in `defectOn` such as "Leaking") is swapped for the first answer that does not, so the stage's
 *  only defects are those of its Defects list and "No" can print that none were identified. */
function withoutRaisedDefects(fields, answers) {
  const out = { ...answers };
  for (const f of fields ?? []) {
    const v = out[f.key];
    const raises = (x) => /defect/i.test(x) || (f.defectOn ?? []).includes(x);
    if (typeof v === "string" && raises(v) && f.options?.length) {
      out[f.key] = f.options.find((o) => !raises(o.value))?.value ?? v;
      delete out[`${f.key}__defect`];
    }
  }
  return out;
}
/** The other sections of a stage, filled once: every inspection of a stage has the same answers outside its Defects list. */
const filled = new Map();
function otherSection(plan, key, jobNo) {
  const k = `${plan.profile}|${key}`;
  if (!filled.has(k)) {
    const s = fillSection(plan.profile, key, { jobNo, client: "Sample Builder Pty Ltd" });
    // PCI's typical defects are defects too: none ticked.
    filled.set(k, { ...s, answers: key.endsWith("_typical_defects") ? {} : withoutRaisedDefects(tplOf(plan.profile, key).fields, s.answers), photos: key.endsWith("_typical_defects") ? [] : s.photos });
  }
  return filled.get(k);
}
async function submit(plan, stage, defectsAnswers, jobNo) {
  const keys = ["job-info", ...SNAP.filter((t) => t.inspectionType === "construction_stage" && t.propertyType === plan.profile && t.sectionKey.startsWith(`${stage}_`)).map((t) => t.sectionKey)];
  const ctx = { jobNo, client: "Sample Builder Pty Ltd" };
  const sections = keys.map((key, i) => {
    const s = key === `${stage}_defects` ? { key, name: tplOf(plan.profile, key).name, answers: defectsAnswers, photos: [] } : otherSection(plan, key, jobNo);
    return { key, name: s.name, icon: "", order: i, status: "complete", reportText: "", fields: {}, answers: s.answers, photos: s.photos, damages: [] };
  });
  const out = await (await api("/inspections/submit", { method: "POST", body: JSON.stringify({ inspectionType: "Construction Stage", propertyType: plan.title, jobNo, address: "1 Sample Street", suburb: "Box Hill VIC 3128", client: ctx.client, date: "2026-12-16", sections }) }, token)).json();
  const id = out.inspection?.id ?? out.id ?? out.inspectionId;
  if (!id) throw new Error(`submit returned no id: ${JSON.stringify(out).slice(0, 300)}`);
  await api(`/inspections/${id}/finalize`, { method: "POST" }, token); // sent for review, as from the dashboard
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
console.log("== 1. BEFORE: the Defects forms as they were before the question");
await publishOldForms();
const olds = [];
let n = 0;
for (const plan of PLAN) for (const [stage, stageName] of plan.stages) {
  n += 1;
  const base = `${n}-${plan.short}-${stageName}`;
  const jobNo = `HV-26-CD0${n}`;
  const withDefects = await submit(plan, stage, { defects: DEFECTS }, jobNo);
  const without = await submit(plan, stage, { defects: [] }, jobNo);
  await print(withDefects, `${base}-BEFORE-with-defects.pdf`);
  await print(without, `${base}-BEFORE-no-defects.pdf`);
  olds.push({ plan, stage, base, jobNo, withDefects, without });
}

console.log("\n== 2. AFTER: the template script adds the question; the same inspections printed again");
console.log(run("npx", ["tsx", "src/scripts/align-construction-defects-dec2026.ts", "--apply"], backend).split("\n").slice(-2).join("\n"));
for (const o of olds) {
  await print(o.withDefects, `${o.base}-AFTER-with-defects.pdf`);
  await print(o.without, `${o.base}-AFTER-no-defects.pdf`);
}

console.log("\n== 3. AFTER-NEW: new inspections answered Yes and No");
for (const o of olds) {
  await print(await submit(o.plan, o.stage, { hasDefects: "yes", defects: DEFECTS }, o.jobNo), `${o.base}-AFTER-NEW-Yes.pdf`);
  await print(await submit(o.plan, o.stage, { hasDefects: "no" }, o.jobNo), `${o.base}-AFTER-NEW-No.pdf`);
}

// ---- what must match --------------------------------------------------------------------------------------------------------------
const md = ["# Construction Stage: \"Any defects identified at this stage?\" -- sample PDFs", "", "Each line compares the text of two PDFs (pdftotext).", ""];
let bad = 0;
const same = (a, b, why) => {
  const ok = text(a) === text(b);
  if (!ok) bad += 1;
  md.push(`- ${ok ? "SAME" : "**DIFFERENT**"}: ${a} = ${b} (${why})`);
};
for (const o of olds) {
  md.push(`## ${o.base}`, "");
  same(`${o.base}-BEFORE-with-defects.pdf`, `${o.base}-AFTER-with-defects.pdf`, "an old inspection with defects, before and after the change");
  same(`${o.base}-BEFORE-no-defects.pdf`, `${o.base}-AFTER-no-defects.pdf`, "an old inspection with no defects, before and after the change");
  same(`${o.base}-BEFORE-with-defects.pdf`, `${o.base}-AFTER-NEW-Yes.pdf`, "Yes prints the defects as before");
  same(`${o.base}-BEFORE-no-defects.pdf`, `${o.base}-AFTER-NEW-No.pdf`, "No prints as an inspection with no defects");
  const yes = text(`${o.base}-AFTER-NEW-Yes.pdf`), no = text(`${o.base}-AFTER-NEW-No.pdf`);
  const checks = [
    [/Crack in the slab edge/.test(yes), "Yes: the defects print"],
    [/No defects were identified at the time of inspection\./.test(no), "No: \"No defects were identified at the time of inspection.\""],
    [!/defects identified at this stage/i.test(yes + no), "the question never prints"],
  ];
  for (const [ok, what] of checks) { if (!ok) bad += 1; md.push(`- ${ok ? "OK" : "**WRONG**"}: ${what}`); }
  md.push("");
}
writeFileSync(join(OUT, "compare.md"), md.join("\n"));
console.log(`\n${bad ? `${bad} check(s) FAILED` : "every check passed"}; wrote compare.md and the PDFs to ${OUT}`);
await prisma.$disconnect();
photoServer.close();
if (bad) process.exit(1);
