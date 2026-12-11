#!/usr/bin/env node
// End-to-end smoke test of report generation, run by CI (.github/workflows/report-checks.yml)
// -- and runnable locally -- against a running backend + web app:
//
//   ACESPECT_API=http://localhost:4010/api/v1 ACESPECT_WEB=http://localhost:5190 \
//   SMOKE_EMAIL=... SMOKE_PASSWORD=... node scripts/ci-report-smoke.mjs
//
// It signs in, submits a realistic Dilapidation / Residential House inspection built
// from the REAL published templates (prisma/templates-snapshot.json) -- including the
// answer shapes the forms can produce ("Other" typed inline, defects with photos, absent
// items, fixed slots) -- re-derives the report text exactly as the web editor does,
// finalizes it (sends it for review), approves every section, returns it and resubmits it unchanged (every approval must survive),
// downloads the PDF through the real Puppeteer path and checks
// what a reader would see. Exit code 1 on any failed expectation.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { photosOf, startPhotoServer } from "./lib/placeholder-photos.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const API = (process.env.ACESPECT_API ?? "http://localhost:4000/api/v1").replace(/\/$/, "");
const WEB = (process.env.ACESPECT_WEB ?? "http://localhost:5173").replace(/\/$/, "");
const EMAIL = process.env.SMOKE_EMAIL;
const PASSWORD = process.env.SMOKE_PASSWORD;
if (!EMAIL || !PASSWORD) {
  console.error("SMOKE_EMAIL and SMOKE_PASSWORD are required");
  process.exit(1);
}

const SNAP = JSON.parse(readFileSync(resolve(here, "../../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const HOUSE = { inspectionType: "dilapidation", propertyType: "residential_house" };
const PUBLIC_ASSETS = { inspectionType: "dilapidation", propertyType: "public_assets" };
const COMMERCIAL = { inspectionType: "dilapidation", propertyType: "commercial_properties" };
const APARTMENT = { inspectionType: "dilapidation", propertyType: "apartment" };
const tpl = (k, p = HOUSE) => SNAP.find((t) => t.inspectionType === p.inspectionType && t.propertyType === p.propertyType && t.sectionKey === k);

// Photos are served by the web app itself, so the test needs no network access.
const P1 = `${WEB}/houspect-logo.png`;
const P2 = `${WEB}/houspect-signature.png`;

// PHOTO_COMBOS=1: instead of the same two logos everywhere, every section and defect gets labelled placeholder photos in a different mix of
// shapes (two portraits and a landscape, two landscapes and a portrait, ...) -- the sample reports for checking the photo layout.
// SAMPLES_OUT=<folder> keeps the PDFs there. PHOTO_PORT (default 5198) is where the placeholders are served from.
const COMBO_MODE = process.env.PHOTO_COMBOS === "1";
const PHOTO_PORT = Number(process.env.PHOTO_PORT ?? 5198);
const photoServer = COMBO_MODE ? await startPhotoServer(PHOTO_PORT) : null;
const MIXES = ["P P L", "L L P", "P P P", "L L L", "P L P L P", "P", "P P P P", "L P", "S W T", "L P P L L P", "L L", "L", "P L L"];
// Each report draws from the same cycle of mixes, in order, for every photo spot it has (sections, then defects), so that each one
// shows every mix at least once.
const mixCounter = {};
let currentCase = "House";
const comboPhotos = (what) => {
  const n = (mixCounter[currentCase] = (mixCounter[currentCase] ?? 0) + 1) - 1;
  const shapes = MIXES[n % MIXES.length];
  return photosOf(shapes, `${what} (${shapes})`, PHOTO_PORT);
};
/** A defect's own photos: the usual ones, or in combo mode the next mix of shapes. */
const defectPhotos = (fallback) => (COMBO_MODE ? comboPhotos("Defect photos") : fallback);
/** Extra defects (combo mode only) to give a report with few photo spots enough of them to show every mix. */
const extraDefects = (n) => (COMBO_MODE ? Array.from({ length: n }, (_, i) => crack(`extra defect ${i + 1}`, { notes: "" })) : []);
/** A section's general photos. */
const sectionPhotos = (c, key) => (c.photoSections.includes(key) ? (COMBO_MODE ? ((currentCase = c.propertyTitle), comboPhotos(`${c.propertyTitle}: ${key}`)) : [P1, P2]) : []);

const OTHER = "__other__:";
function valueOf(field, label) {
  if (label.startsWith(OTHER)) return label; // a typed Other, stored as the form stores it
  const l = String(label).toLowerCase();
  const o = field.options.find((x) => x.label.toLowerCase() === l) ?? field.options.find((x) => x.label.toLowerCase().startsWith(l));
  // The forms team renamed or removed this option: skip it rather than fail -- the fixture, not the report, is stale.
  if (!o) { console.warn(`  note: no option "${label}" in ${field.key} any more -- left out`); return undefined; }
  return o.value;
}
// readable labels -> stored option values, recursively, driven by the template
function convert(fields, answers) {
  const out = {};
  for (const [key, val] of Object.entries(answers)) {
    const f = fields.find((x) => x.key === key);
    if (!f) { console.warn(`  note: the template no longer has field "${key}" -- left out of the test inspection`); continue; }
    if (f.options && typeof val === "string") { const v = valueOf(f, val); if (v !== undefined) out[key] = v; }
    else if (f.options && Array.isArray(val)) out[key] = val.map((v) => valueOf(f, v)).filter((v) => v !== undefined);
    else if (f.type === "damage-list") out[key] = val.map((d) => convert(f.itemFields, d));
    else if (f.type === "repeating-group") {
      out[key] = Array.isArray(val) ? val.map((d) => convert(f.itemFields, d)) : Object.fromEntries(Object.entries(val).map(([k, d]) => [k, convert(f.itemFields, d)]));
    } else out[key] = val;
  }
  return out;
}

const crack = (location, extra = {}) => ({ location, damageType: "Cracking", sub_cracking: "Fine", direction: "Vertical", widthMm: 2, lengthMm: 300, notes: "", photos: defectPhotos([P1, P2]), ...extra });

currentCase = "Residential House";
const houseAnswers = {
  "job-info": { jobNumber: "HV-26-CI01", inspectionDate: "2026-10-03", assignedInspector: "CI Inspector", clientName: "CI Smoke Client", inspectionAddress: "1 Smoke Test Road, Box Hill VIC 3128", weather: ["Dry"] },
  description: {
    front_elevation: [P1],
    constructionIs: "Double storey house", constructedYear: "1998", streetFrontage: "North", blockSlope: "Gently sloping",
    wallCladdingGround: ["Brick veneer", `${OTHER}Fibre cement sheeting`], foundations: `${OTHER}Raft slab`,
    roofDesign: "Pitched", roofCovering: ["Tile", `${OTHER}Terracotta shingle`], windows: ["Aluminium", `${OTHER}uPVC`],
    proposedWorksType: "Residential property", projectSiteAddress: "3 Smoke Test Road", siteSide: "Left-hand side", siteDirection: "North",
    scopeForInspection: "External and internal to all structures",
  },
  driveway: {
    present: "yes", locatedAt: "Front left", material: "Concrete", condition: "Fair", crackingSummary: "Several minor cracks", obscuredBy: ["Vegetation"],
    damages: [
      crack("centre of the driveway near the garage entrance", { element: "slab", sub_cracking: "Moderate", crackStartLocation: "the garage entrance", direction: "Horizontal", widthMm: 6, lengthMm: 850, notes: "Likely caused by tree root movement nearby." }),
      { location: "kerb", damageType: `${OTHER}Rotting edge`, widthMm: 4, photos: defectPhotos([P1]) },
    ],
  },
  paving_paths: {
    areas: {
      front: { present: "yes", material: ["Concrete", "Pavers"], condition: "Satisfactory", obscuredBy: ["Vegetation"], damages: [crack("edge of the courtyard path", { notes: "Minor, cosmetic only." })] },
      left: { present: "no" },
      rear: { present: "yes", material: ["Grass only"], condition: "New" },
      right: { present: "no" },
    },
  },
  fences: {
    items: {
      front: { present: "yes", material: ["Timber palings", `${OTHER}Hardwood sleepers`], condition: "Poor", obscuredBy: [`${OTHER}Parked trailer`], damages: [{ location: "base of the fence, third panel from the gate", damageType: "Movement / Displacement", sub_movement: "Leaning", notes: "Posts have rotted at ground level.", photos: defectPhotos([P1]) }] },
      left: { present: "yes", material: ["Brick"], condition: "Fair" },
      rear: { present: "yes", material: ["Metal sheets"], condition: "Satisfactory" },
      right: { present: "no" },
    },
  },
  retaining_walls: {
    present: "yes",
    items: [{ location: "Left", materials: ["Brick"], condition: "Fair", obscuredBy: ["Vegetation"], damages: [crack("mid-span of the wall", { element: "wall face", sub_cracking: "Moderate", widthMm: 4, lengthMm: 600 })] }],
  },
  garage_carport_sheds: {
    structures: {
      garage: { present: "yes", attachment: "Attached to house", position: "Front", walls: ["Brick"], wallsCondition: "Fair", roof: ["Colorbond"], floor: ["Concrete"], obscuredBy: ["Stored goods"], cladding: ["Paint is weathered"], damages: [crack("support post footing", { sub_cracking: "Moderate", widthMm: 5, lengthMm: 620, notes: "Likely settlement-related." })] },
      carport: { present: "no" },
      shed: { present: "yes", attachment: "Separate to house", position: "Rear", walls: ["Metal"], wallsCondition: "Poor", roof: ["Metal"], floor: ["Gravel"] },
      granny_flat: { present: "no" },
    },
  },
  pool_spa: {
    present: "yes", position: "Rear", constructed: ["Fibreglass"], paving: ["Tiles"], poolFence: ["Glass panels"], fenceSafety: "Appears to be okay",
    condition: "Satisfactory", obscuredBy: ["Vegetation"],
    damages: [{ location: "spa deck edge", element: "tiles", damageType: "Surface Damage", sub_surface: "Chips", notes: "Surface chip, non-structural.", photos: defectPhotos([P1, P2]) }],
  },
  elevations: {
    sides: {
      front: { orientation: "South", condition: "Fair", damageSummary: "Several minor gaps and cracks", cladding: ["Paint is flaking from sections"], damages: [crack("above the front window", { element: "render", sub_cracking: "Fine", direction: "Diagonal", widthMm: 3, lengthMm: 400, notes: "Consistent with seasonal movement." })] },
      left: { orientation: "West", partyWall: "yes", partyWallNumber: "Unit 2", partialInspection: ["Rear"], condition: "Poor", damageSummary: "Multiple items of damage throughout" },
      rear: { orientation: "North", condition: "New", damageSummary: "No visible significant damage" },
      right: { orientation: "East", condition: "Satisfactory", damageSummary: "No visible significant damage", obscuredBy: ["Vegetation", "Sheds"] },
    },
  },
  roof_chimneys: {
    sections: {
      upper: { inspectionStatus: ["Inspected partly from upstairs windows"], coveringType: ["Colorbond"], condition: "Fair" },
      lower: { coveringType: ["Tile"], condition: "Poor", damages: [crack("ridge capping", { sub_cracking: "Moderate", widthMm: 5, lengthMm: 400 })] },
    },
  },
  internal_areas: {
    renovationsInProgress: "yes", renovationsRooms: "kitchen", safetyAdvisories: "no", roomsNotAccessed: "Roof space (no manhole access)", movementObserved: "no",
    rooms: {
      living_room: { present: "yes", floorLevel: "Ground floor", obscuredBy: ["Furniture"], generalCondition: "Fair", damageSummary: "Several minor gaps and cracks", damages: [crack("ceiling cornice, southwest corner", { element: "cornice", widthMm: 1, lengthMm: 600, notes: "Consistent with seasonal movement." })] },
      kitchen: { present: "yes", floorLevel: "Ground floor", generalCondition: "Poor", damageSummary: "Multiple items of damage throughout" },
      bedroom: { present: "yes", roomName: "Bedroom 1", floorLevel: "1st floor", generalCondition: "Satisfactory", damageSummary: "No visible significant damage" },
      bathroom: { present: "yes", floorLevel: "1st floor", generalCondition: "Fair", damages: [{ location: "shower base grout line", damageType: "Moisture-Related Evidence", sub_moisture: "Mould", photos: defectPhotos([P1]) }] },
      stairwell: { present: "no" },
    },
  },
  notes: {
    movement: { bouncy_floors: { value: "yes", note: "the hallway near the kitchen" }, doors_binding: { value: "no" }, loose_bricks: { value: "yes", note: "the rear chimney" } },
    noAccess: [{ area: "roof space", reason: "no manhole access" }],
    additionalNotes: "Owner mentioned recent storm damage to the rear fence, unrelated to project works.",
    damages: [crack("garden wall", { notes: "" })],
  },
};


async function api(path, init = {}, token) {
  const res = await fetch(`${API}${path}`, { ...init, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers } });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path} -> ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res;
}

const failures = [];
const expect = (ok, what) => { console.log(`${ok ? "  ok  " : " FAIL "} ${what}`); if (!ok) failures.push(what); };

const login = await (await api("/auth/login", { method: "POST", body: JSON.stringify({ email: EMAIL, password: PASSWORD }) })).json();
const token = login.accessToken ?? login.tokens?.accessToken ?? login.token;
if (!token) throw new Error(`login returned no access token: ${Object.keys(login)}`);


// A Public Assets survey: no building, just the description and two survey parts (frontage, laneway).
currentCase = "Public Assets";
const publicAssetsAnswers = {
  "job-info": { jobNumber: "HV-26-CI02", inspectionDate: "2026-10-03", assignedInspector: "CI Inspector", clientName: "CI Public Assets Client", inspectionAddress: "1 Smoke Test Road, Box Hill VIC 3128", weather: ["Dry"] },
  description: {
    proposedWorksType: "Development site", projectSiteAddress: "3 Smoke Test Road", siteSide: "Front", siteDirection: "North",
    scopeConfirmed: ["Footpaths, utility pit covers", "Kerb and channel", "Road surfaces"], safetyAssessed: "yes", safetyAssessedNotes: "All assessed", scopeLimitations: "no",
  },
  elevations: {
    parts: [
      {
        partName: "Part A: Frontage to project site", surveyStart: "South end", startRef: "3m past the boundary of no. 5", surveyDirection: "North", surveyEnd: "North end", endRef: "the corner of Smith Street",
        itemsPresent: ["Footpaths and Crossovers", "Kerb and Channel", "Road Surface & Parking Bays"],
        footpaths_material: ["Concrete"], footpaths_condition: "Fair", footpaths_summary: "Several minor cracks", footpaths_obscuredBy: ["Overgrown grass"],
        footpaths_damages: [crack("outside no. 7", { crackStartLocation: "the kerb", direction: "Horizontal", widthMm: 6, lengthMm: 850 })],
        footpaths_assets: [{ assetType: "Utility pit cover", count: "1", condition: "Satisfactory with typical wear and tear", location: "the driveway of no. 7" }],
        kerbs_material: ["Concrete"], kerbs_condition: "Poor", kerbs_summary: "Numerous cracking throughout", kerbs_damages: [crack("outside no. 6", { widthMm: 5, lengthMm: 400 })],
        roadsurface_material: ["Asphalt"], roadsurface_condition: "Satisfactory with typical wear and tear", roadsurface_summary: "No significant cracking/damage", roadsurface_lineMarkings: "Worn",
        guardRails: "no", retainingWalls: "no", bridges: "no",
      },
      {
        partName: "Part B: Laneway", surveyStart: "West end", startRef: "the project boundary", surveyDirection: "East", surveyEnd: "East end", endRef: "the lane entry",
        itemsPresent: ["Fencing / Walls — Left Side", "Laneway Surface"],
        fenceleft_material: ["Timber palings", "__other__:Hardwood sleepers"], fenceleft_condition: "Fair", fenceleft_summary: "No significant cracking/damage", fenceleft_obscuredBy: ["__other__:Stacked pallets"],
        lanesurface_material: ["Concrete"], lanesurface_condition: "Average", lanesurface_summary: "Several minor cracks", lanesurface_lineMarkings: "NA",
        lanesurface_damages: [crack("centre of the lane", { widthMm: 4, lengthMm: 700 })],
        lanesurface_assets: [{ assetType: "Stormwater cover", count: "1", condition: "Fair", location: "the lane entry" }],
      },
    ],
  },
};

// A commercial / industrial site: the House-style sentences, offices and warehouse areas.
const SAT = "Satisfactory with typical wear and tear";
currentCase = "Commercial Properties";
const commercialAnswers = {
  "job-info": { jobNumber: "HV-26-CI03", inspectionDate: "2026-10-03", assignedInspector: "CI Inspector", clientName: "CI Commercial Client", inspectionAddress: "1 Smoke Test Road, Box Hill VIC 3128", weather: ["Dry"] },
  description: {
    constructionIs: ["Warehouse"], constructedYear: "1990", streetFrontage: "North", blockSlope: "Mostly flat", wallCladdingGround: ["Concrete panels"], foundations: "Concrete slab",
    roofDesign: "Pitched", roofCovering: ["Colorbond"], windows: "Aluminium", proposedWorksType: "Development site", projectSiteAddress: "3 Smoke Test Road", siteSide: "Front", siteDirection: "North",
  },
  driveway: { present: "yes", locatedAt: "Front left", material: "Concrete", condition: "Fair", crackingSummary: "Several minor cracks", obscuredBy: ["Vegetation"], damages: [crack("near the gate", { notes: "" })] },
  paving_paths: { areas: { front: { present: "yes", material: ["Concrete"], condition: SAT, obscuredBy: ["Vegetation"] }, left: { present: "no" }, rear: { present: "yes", material: ["Pavers"], condition: "Poor", damages: [crack("the loading apron", { notes: "" })] } } },
  fences: { items: { front: { present: "no" }, left: { present: "yes", material: ["Brick"], condition: SAT, obscuredBy: ["Vegetation"] }, rear: { present: "yes", material: ["Metal sheets"], condition: "Poor", worstItem: "Rusted posts and leaning panels near the gate" } } },
  garage_carport_sheds: { structures: { garage: { present: "yes", attachment: "Separate to building", position: "Front", walls: ["Brick"], wallsCondition: SAT, roof: ["Metal"], floor: ["Concrete hardstand"], obscuredBy: ["Shelving", "Stored goods"] }, loading_dock: { present: "no" } } },
  elevations: { sides: { front: { orientation: "North", condition: SAT, damageSummary: "No visible significant damage", obscuredBy: ["Vegetation"] }, left: { orientation: "West", partyWall: "yes", partyWallNumber: "12", condition: "Fair", damageSummary: "Several minor gaps and cracks", damages: [crack("above the window", { notes: "" })] } } },
  pool_spa: { areas: { reception_foyer: { present: "yes", floorLevel: "Ground floor", generalCondition: SAT, damageSummary: "No visible significant damage" }, offices: { present: "yes", floorLevel: "1st floor", generalCondition: "Fair", damageSummary: "Several minor cracks and gaps", damages: [crack("ceiling cornice", { notes: "" })] } } },
  notes: { postProject: "yes", additionalNotes: "", damages: [crack("rear loading bay", { notes: "" })] },
  internal_areas: {
    gen_renovationsInProgress: "no", gen_safetyAdvisories: "no", gen_roomsNotAccessed: "Plant room (locked)", gen_movementObserved: "no",
    wh_floorLevel: "Ground floor", wh_obscuredBy: ["Shelving", "Pallets"], wh_generalCondition: "Fair", wh_damageSummary: "Several minor gaps and cracks", wh_damages: [crack("north wall, grid C", { notes: "" })],
    prod_floorLevel: "Ground floor", prod_generalCondition: SAT, prod_damageSummary: "No visible significant damage",
    hard_floorLevel: "Ground floor", hard_generalCondition: "Poor", hard_damageSummary: "Multiple items of damage throughout", hard_damages: [crack("slab", { widthMm: 8, lengthMm: 2000, notes: "" })],
    roofin_generalCondition: SAT, roofin_damageSummary: ["Water stains"], roofin_sarking: "yes",
  },
};

// An apartment: the Multi Level Office Building template's form -- items with their own photos, rooms by floor.
currentCase = "Apartment";
/** A crack as the Apartment form records it: where it starts and runs to, and its size (no severity or direction). */
const aptCrack = (location, start, end, extra = {}) => ({ location, damageType: "Cracking", crackStartLocation: start, crackEndLocation: end, widthMm: 2, lengthMm: 300, photos: defectPhotos([P1, P2]), ...extra });
const itemPhotos = () => (COMBO_MODE ? comboPhotos("Apartment: item photos") : [P1, P2]);
const apartmentAnswers = {
  "job-info": { jobNumber: "HV-26-CI04", inspectionDate: "2026-10-03", assignedInspector: "CI Inspector", clientName: "CI Apartment Client", inspectionAddress: "1 Smoke Test Road, Box Hill VIC 3128", weather: ["Dry"] },
  description: {
    buildingType: "Apartment Block", constructedYear: "2010", storeys: "4", signedAs: "Unit 7", facing: "North", slope: "Flat", design: "Contemporary",
    cladding: "Brick veneer", foundations: "Concrete slab", roofDesign: "Flat", roofCovering: "Membrane", windows: "Aluminium frame", extension: "no",
    overviewPhotos: [P1],
    projectAddr: "3 Smoke Test Road", direction: "Left", directionCompass: "East", scopeType: "External & Internal (full)",
  },
  driveway: { present: "Yes", location: "Front", material: "Concrete", condition: "Fair", obscuredBy: ["A parked vehicle"], damages: [aptCrack("the driveway", "the ramp", "the kerb")], photos: itemPhotos() },
  elevations: {
    sides: {
      front: { present: "yes", orientation: "North", condition: "Fair", damages: [aptCrack("the east wall", "the window sill", "the slab edge")], photos: itemPhotos() },
      left: { present: "yes", orientation: "West", partyWall: "yes", partyWallNo: "12", partyWallMaterial: "brick", condition: "Fair", photos: itemPhotos() },
    },
  },
  internal_areas: {
    rooms: {
      living_room: { present: "yes", floorLevel: `${OTHER}Level 7`, condition: "Satisfactory with typical wear and tear", obscuredBy: ["Furniture"], damages: [aptCrack("the living room", "the top of the skirting board", "the ceiling line")], photos: itemPhotos() },
      kitchen: { present: "yes", floorLevel: `${OTHER}Level 7`, condition: "Fair", photos: itemPhotos() },
    },
  },
  notes: { noAccess: [{ area: "the plant room", reason: "it being locked" }], squeakyFloors: "no", unlevelFloors: "no", photosRestricted: "no" },
};

// Combo mode: pad each report with a few more defects so it has enough photo spots to show every mix.
currentCase = "Residential House";
houseAnswers.driveway.damages.push(...extraDefects(6));
currentCase = "Public Assets";
publicAssetsAnswers.elevations.parts[0].footpaths_damages.push(...extraDefects(9));
currentCase = "Commercial Properties";
commercialAnswers.driveway.damages.push(...extraDefects(12));
currentCase = "Apartment";
apartmentAnswers.elevations.sides.front.damages.push(...extraDefects(9).map((d, i) => aptCrack(`extra defect ${i + 1}`, "the corner", "the sill", { photos: d.photos })));

// One report type, end to end: submit, compose the wording, approve, download the PDF, read what the reader would see.
async function runCase(c) {
  console.log(`\n== ${c.name}`);
  const sections = Object.entries(c.answers).map(([key, a], i) => ({
    key,
    name: tpl(key, c.profile).name,
    icon: "",
    order: i,
    status: "complete",
    reportText: "",
    fields: {},
    answers: convert(tpl(key, c.profile).fields, a),
    photos: sectionPhotos(c, key),
    damages: [],
  }));
  const submitted = await (await api("/inspections/submit", {
    method: "POST",
    body: JSON.stringify({ inspectionType: c.inspectionTitle, propertyType: c.propertyTitle, jobNo: c.jobNo, address: "1 Smoke Test Road", suburb: "Box Hill VIC 3128", client: c.client, date: "2026-10-03", sections }),
  }, token)).json();
  const id = submitted.inspection?.id ?? submitted.id ?? submitted.inspectionId;
  if (!id) throw new Error(`submit returned no id: ${JSON.stringify(submitted).slice(0, 300)}`);
  console.log(`submitted inspection ${id}`);
  // The phone's submit leaves it a draft with the inspector; no report while it is (409 REPORT_NOT_REVIEWED, lib/reportReviewGuard.ts).
  const asDraft = await fetch(`${API}/inspections/${id}/report.pdf`, { headers: { Authorization: `Bearer ${token}` } });
  const asDraftBody = await asDraft.json().catch(() => ({}));
  expect(asDraft.status === 409 && asDraftBody?.error?.details?.reason === "with-inspector", `report.pdf is refused while the inspection is with the inspector (got ${asDraft.status} ${asDraftBody?.error?.details?.reason ?? ""})`);
  // Then the inspector sends it for review (Finalize on their dashboard), as in real use.
  const fin = await api(`/inspections/${id}/finalize`, { method: "POST" }, token);
  expect(fin.ok, `finalize sends it for review (got ${fin.status})`);

  // Compose the saved wording the way the web editor does on save, then approve every section.
  const regen = spawnSync("node", [join(here, "regenerate-report-text.mjs"), "--inspection", id, "--apply"], { env: { ...process.env, ACESPECT_API: API, ACESPECT_TOKEN: token }, encoding: "utf8" });
  process.stdout.write(regen.stdout ?? "");
  if (regen.status !== 0) { process.stderr.write(regen.stderr ?? ""); throw new Error("regenerate-report-text.mjs failed"); }
  const { inspection } = await (await api(`/web/inspections/${id}`, {}, token)).json();
  // Not reviewed yet: no report (409 REPORT_NOT_REVIEWED, lib/reportReviewGuard.ts) until every section except Job Information is approved.
  const early = await fetch(`${API}/inspections/${id}/report.pdf`, { headers: { Authorization: `Bearer ${token}` } });
  const earlyBody = await early.json().catch(() => ({}));
  expect(early.status === 409 && earlyBody?.error?.code === "REPORT_NOT_REVIEWED" && earlyBody?.error?.details?.reason === "sections", `report.pdf is refused before the review (got ${early.status} ${earlyBody?.error?.code ?? ""} ${earlyBody?.error?.details?.reason ?? ""})`);
  for (const s of inspection.sections) {
    if (["job-info"].includes(s.key)) continue;
    await api(`/web/sections/${s.id}`, { method: "PATCH", body: JSON.stringify({ reviewStatus: "approved" }) }, token);
  }

  // Keep the review on resubmit: returned to the inspector and sent back with NO changes -- the phone's submit of the returned copy (its
  // links come back unsigned), then Finalize -- leaves every section approved with the same report text, so the report below prints
  // without approving anything again.
  const reviewedCopy = (await (await api(`/web/inspections/${id}`, {}, token)).json()).inspection;
  await api(`/web/inspections/${id}/return-to-inspector`, { method: "POST", body: JSON.stringify({ reason: "Smoke check: sent back with no changes" }) }, token);
  const returnedCopy = await (await api(`/inspections/${id}/returned-edit`, {}, token)).json();
  const backSections = JSON.parse(JSON.stringify((returnedCopy.inspection ?? returnedCopy).sections).replace(/(\/api\/v1\/media\/[0-9a-f-]{36})\?[^"]*/g, "$1"));
  await api("/inspections/submit", { method: "POST", body: JSON.stringify({ id, inspectionType: c.inspectionTitle, propertyType: c.propertyTitle, jobNo: c.jobNo, address: "1 Smoke Test Road", suburb: "Box Hill VIC 3128", client: c.client, date: "2026-10-03", sections: backSections }) }, token);
  await api(`/inspections/${id}/finalize`, { method: "POST" }, token);
  const resubmitted = (await (await api(`/web/inspections/${id}`, {}, token)).json()).inspection;
  const lost = resubmitted.sections.filter((s) => {
    const was = reviewedCopy.sections.find((r) => r.id === s.id);
    return !was || s.reviewStatus !== was.reviewStatus || s.reportText !== was.reportText || s.changedInRound;
  }).map((s) => s.name);
  expect(lost.length === 0 && resubmitted.sections.length === reviewedCopy.sections.length, `returned and resubmitted with no changes: every section keeps its review and text (${lost.join(", ") || "all kept"})`);

  const res = await fetch(`${API}/inspections/${id}/report.pdf`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status === 200, `report.pdf returns HTTP 200 (got ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  expect(buf.subarray(0, 5).toString() === "%PDF-", "the response is a PDF");
  const dir = mkdtempSync(join(tmpdir(), "report-smoke-"));
  const pdfPath = join(dir, "report.pdf");
  writeFileSync(pdfPath, buf);
  console.log(`saved ${pdfPath}`);

  const info = execFileSync("pdfinfo", [pdfPath], { encoding: "utf8" });
  const pages = Number(/Pages:\s+(\d+)/.exec(info)?.[1] ?? 0);
  expect(pages >= c.minPages, `the PDF has a plausible page count (${pages})`);
  const text = execFileSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8" });
  const flat = text.replace(/\s+/g, " ");

  for (const heading of c.headings) expect(flat.toLowerCase().includes(heading.toLowerCase()), `contains "${heading}"`);
  // what the answers must read as
  for (const phrase of c.phrases) expect(flat.toLowerCase().includes(phrase.toLowerCase()), `prints "${phrase}"`);
  // things a reader must never see
  const banned = [/__other__/, /DEFECT::/, /COND::/, /ROOMHEAD::/, /\bitem\d+\b/, /\bundefined\b/, /\[object Object\]/, /\bNaN\b/, /of \./, /[a-z]\.\.(?!\.)/, /\bother\b\s*\./i];
  for (const re of banned) expect(!re.test(flat), `does not contain ${re}`);
  // every defect photo and section photo should have made it in as an image
  let images = 0;
  try { images = execFileSync("pdfimages", ["-list", pdfPath], { encoding: "utf8" }).split("\n").filter((l) => /^\s*\d+\s+\d+\s+image/.test(l)).length; } catch { /* poppler build without pdfimages */ }
  if (!COMBO_MODE) expect(images >= c.minImages, `the PDF embeds the photographs (${images} images)`);

  // The same report as a Word file: a real .docx (a zip with the document inside), holding the same headings and sentences and the photographs.
  const wres = await fetch(`${API}/inspections/${id}/report.docx`, { headers: { Authorization: `Bearer ${token}` } });
  expect(wres.status === 200, `report.docx returns HTTP 200 (got ${wres.status})`);
  expect((wres.headers.get("content-type") ?? "").includes("wordprocessingml.document"), "the Word response is a .docx");
  const wbuf = Buffer.from(await wres.arrayBuffer());
  expect(wbuf.subarray(0, 2).toString() === "PK", "the Word file is a zip package");
  const docxPath = join(dir, "report.docx");
  writeFileSync(docxPath, wbuf);
  console.log(`saved ${docxPath}`);
  const xml = execFileSync("unzip", ["-p", docxPath, "word/document.xml"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const wtext = xml
    .replace(/<\/w:p>/g, " ")
    .replace(/<w:tab\/>|<w:br\/>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .toLowerCase();
  for (const heading of c.headings) expect(wtext.includes(heading.toLowerCase()), `the Word file contains "${heading}"`);
  for (const phrase of c.phrases) expect(wtext.includes(phrase.toLowerCase()), `the Word file prints "${phrase}"`);
  for (const re of banned) expect(!re.test(wtext.replace(/\s+/g, " ")), `the Word file does not contain ${re}`);
  const pictures = (xml.match(/<w:drawing>/g) ?? []).length;
  expect(pictures >= Math.min(c.minImages, 4), `the Word file holds the photographs (${pictures} pictures)`);
  const footer = execFileSync("unzip", ["-p", docxPath, "word/footer1.xml"], { encoding: "utf8" });
  expect(footer.includes("Client:") && footer.includes("PAGE"), "the Word file has the report's footer with page numbers");
  return pdfPath;
}

const pdfs = [];
pdfs.push(await runCase({
  name: "Dilapidation / Residential House",
  profile: HOUSE, inspectionTitle: "Dilapidation", propertyTitle: "Residential House", jobNo: "HV-26-CI01", client: "CI Smoke Client",
  answers: houseAnswers, photoSections: ["driveway", "paving_paths", "fences", "retaining_walls", "garage_carport_sheds", "pool_spa", "elevations", "roof_chimneys"],
  headings: ["Description and Overview", "Condition Summary", "Driveway", "Fences", "Internal Areas", "Residential House"],
  phrases: ["raft slab", "terracotta shingle", "uPVC", "hardwood sleepers", "parked trailer", "rotting edge"],
  minPages: 8, minImages: 10,
}));
pdfs.push(await runCase({
  name: "Dilapidation / Public Assets",
  profile: PUBLIC_ASSETS, inspectionTitle: "Dilapidation", propertyTitle: "Public Assets", jobNo: "HV-26-CI02", client: "CI Public Assets Client",
  answers: publicAssetsAnswers, photoSections: ["elevations"],
  headings: ["Description and Overview", "Part A: Frontage to project site", "Footpaths and Crossovers", "Kerbs and Channel", "Road surface and Parking bays", "Laneway surface", "Public Assets"],
  phrases: [
    "The purpose of the inspection is to identify any defects or cracking to public assets and environs",
    "The inspection is for Public Assets to 3 Smoke Test Road.",
    "The scope for inspection is public assets including footpaths, utility pit covers, kerb and channel and road surfaces to the following two areas",
    "commenced from the south end at 3m past the boundary of no. 5 and proceeded north",
    "The footpath and crossovers are constructed of concrete and in fair condition",
    "The most significant items are",
    "There is a utility pit cover at the driveway of no. 7",
    "hardwood sleepers", "stacked pallets",
  ],
  minPages: 4, minImages: 4,
}));

pdfs.push(await runCase({
  name: "Dilapidation / Commercial Properties",
  profile: COMMERCIAL, inspectionTitle: "Dilapidation", propertyTitle: "Commercial Properties", jobNo: "HV-26-CI03", client: "CI Commercial Client",
  answers: commercialAnswers, photoSections: ["driveway", "paving_paths", "fences", "garage_carport_sheds", "elevations", "pool_spa", "internal_areas"],
  // Laid out as the Industrial-Commercial template: its headings, each area's floor as a sub-heading ("Ground Floor"), no Condition Summary page.
  headings: ["Description and Overview", "Reception / Foyer", "Ground Floor", "Warehouse", "Warehouse Roof Underside and Frame", "Commercial Properties"],
  phrases: [
    "The property is a warehouse, facing north on a mostly flat block of land",
    "The driveway is to the front left of the block and is constructed of concrete.",
    "It is in fair condition. Several minor cracks observed. Sections of the driveway were obscured by vegetation.",
    "The left-hand fence is constructed of brick and is in satisfactory condition with typical weathering.",
    "There is no paving to the left-hand side of property.",
    "There is no front fence.",
    "Sections of the walls and hardstand were obscured by shelving and stored goods.",
    "The left elevation is a party wall abutting the next property at No. 12. It is in fair condition.",
    "Several minor gaps and cracks observed.",
    "the roof underside appears to be in satisfactory and in typical condition. Water stains observed.",
  ],
  minPages: 6, minImages: 4,
}));

pdfs.push(await runCase({
  name: "Dilapidation / Apartment",
  profile: APARTMENT, inspectionTitle: "Dilapidation", propertyTitle: "Apartment", jobNo: "HV-26-CI04", client: "CI Apartment Client",
  answers: apartmentAnswers, photoSections: ["driveway", "elevations", "internal_areas"],
  // The Nov 2026 Multi Level Office Building template's wording only (the form's Pre-Purchase checklist answers print nothing).
  // Laid out under the template's headings, in its order (no Condition Summary page).
  headings: ["Description and Overview", "Driveway", "Main structure", "Front Elevation (north)", "Left Elevation (west)", "Level 7", "Living Room", "Kitchen", "Apartment"],
  phrases: [
    "The property is a unit in a 4-storey apartment block signed as Unit 7, facing north on a flat block of land.",
    "It is of a contemporary design and estimated to have been constructed around the 2010s.",
    "which is at the left - approximately east - of the site of this inspection.",
    "The scope for inspection is external and internal to all structures.",
    "The driveway is to the front of the block and is constructed of concrete. It is in fair condition. Sections of the driveway were obscured by a parked vehicle.",
    "At the driveway, there is a crack starting at the ramp and running to the kerb. The crack is 2 millimetres wide and 300 millimetres long.",
    "The left elevation is a party wall abutting the next property at No. 12. It is constructed of brick which is in fair condition.",
    "Satisfactory condition with typical wear and tear. Sections were obscured by furniture.",
    "The crack is approximately 2 millimetres wide and approximately 300 millimetres long.",
    "There was no access to the plant room due to it being locked.",
  ],
  minPages: 6, minImages: 4,
}));

if (process.env.SAMPLES_OUT) {
  // Keep the PDFs (and the Word versions beside them), named for the report type, for a person to look at.
  const out = resolve(process.env.SAMPLES_OUT);
  mkdirSync(out, { recursive: true });
  const names = ["1-Dilapidation-Residential-House", "4-Dilapidation-Public-Assets", "2-Dilapidation-Commercial-Properties", "3-Dilapidation-Apartment"]; // the order they are run in
  pdfs.forEach((pdf, i) => {
    copyFileSync(pdf, join(out, `${names[i]}.pdf`));
    copyFileSync(pdf.replace(/report\.pdf$/, "report.docx"), join(out, `${names[i]}.docx`));
  });
  console.log(`kept the sample reports in ${out}`);
}
photoServer?.close();

if (failures.length) {
  console.error(`\n${failures.length} expectation(s) failed. The PDFs are at ${pdfs.join(", ")}`);
  process.exit(1);
}
console.log("\nreport smoke test passed");
