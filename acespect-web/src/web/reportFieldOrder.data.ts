// GENERATED from acespect-backend/prisma/templates-snapshot.json at main b730755 -- the order each of these lists had on the form before
// align-dilap-form-dec2026-2.ts put the form in its standard order. Do not edit by hand.
export const REPORT_FIELD_ORDER: Record<string, Record<string, string[]>> = {
 "dilapidation|residential_house|elevations": {
  "sides": [
   "inScope",
   "orientation",
   "orientationOther",
   "partyWall",
   "partyWallNumber",
   "partialInspection",
   "partialInspectionOther",
   "photos",
   "condition",
   "noDefects",
   "damages",
   "obscuredBy",
   "obscuredByOther",
   "damageSummary",
   "downpipesGutters",
   "downpipesGuttersPhotos",
   "notes"
  ]
 },
 "dilapidation|residential_house|fences": {
  "items": [
   "present",
   "material",
   "materialOther",
   "photos",
   "condition",
   "noDefects",
   "conditionDetails",
   "damages",
   "obscuredBy",
   "obscuredByOther",
   "notes"
  ]
 },
 "dilapidation|residential_house|garage_carport_sheds": {
  "structures": [
   "structureName",
   "present",
   "attachment",
   "position",
   "walls",
   "photos",
   "wallsCondition",
   "noDefects",
   "damages",
   "roof",
   "floor",
   "obscuredBy",
   "obscuredByOther",
   "cladding",
   "claddingPhotos",
   "windowsDoors",
   "windowsDoorsPhotos",
   "eaves",
   "eavesPhotos",
   "downpipesGutters",
   "downpipesGuttersPhotos",
   "notes"
  ]
 },
 "dilapidation|residential_house|internal_areas": {
  "": [
   "renovationsInProgress",
   "renovationsRooms",
   "renovationsPhotos",
   "safetyAdvisories",
   "safetyAdvisoryTypes",
   "safetyAdvisoryTypesOther",
   "safetyAdvisoryNotes",
   "roomsNotAccessed",
   "movementObserved",
   "movementWhere",
   "generalConditionComments",
   "generalConditionCommentsOther",
   "rooms"
  ],
  "rooms": [
   "roomName",
   "present",
   "floorLevel",
   "withEnsuite",
   "obscuredBy",
   "obscuredByOther",
   "photos",
   "generalCondition",
   "noDefects",
   "damages",
   "damageSummary",
   "notes"
  ]
 },
 "dilapidation|residential_house|pool_spa": {
  "": [
   "present",
   "poolKind",
   "position",
   "constructed",
   "constructedOther",
   "photos",
   "paving",
   "pavingCondition",
   "pavingOther",
   "poolFence",
   "poolFenceOther",
   "fenceSafety",
   "fenceCondition",
   "condition",
   "noDefects",
   "damages",
   "obscuredBy",
   "obscuredByOther",
   "notes"
  ]
 },
 "dilapidation|residential_house|retaining_walls": {
  "items": [
   "location",
   "materials",
   "materialsOther",
   "photos",
   "condition",
   "noDefects",
   "conditionDetails",
   "damages",
   "obscuredBy",
   "obscuredByOther",
   "notes"
  ]
 },
 "dilapidation|residential_house|roof_chimneys": {
  "sections": [
   "inScope",
   "inspectionStatus",
   "coveringType",
   "photos",
   "condition",
   "noDefects",
   "generalCondition",
   "chimneyMaterial",
   "chimneyCondition",
   "damages",
   "notes"
  ]
 },
 "dilapidation|commercial_properties|elevations": {
  "sides": [
   "elevationName",
   "inScope",
   "orientation",
   "orientationOther",
   "partyWall",
   "partyWallNumber",
   "partyWallConstruction",
   "partialInspection",
   "partialInspectionOther",
   "condition",
   "damages",
   "obscuredBy",
   "obscuredByOther",
   "damageSummary",
   "photos",
   "cladding",
   "claddingPhotos",
   "windowsDoors",
   "windowsDoorsPhotos",
   "downpipesGutters",
   "downpipesGuttersPhotos",
   "notes"
  ]
 },
 "dilapidation|commercial_properties|fences": {
  "items": [
   "fenceName",
   "present",
   "material",
   "materialOther",
   "condition",
   "conditionDetails",
   "damages",
   "obscuredBy",
   "obscuredByOther",
   "worstItem",
   "photos"
  ]
 },
 "dilapidation|commercial_properties|garage_carport_sheds": {
  "structures": [
   "structureName",
   "present",
   "attachment",
   "position",
   "walls",
   "wallsCondition",
   "damages",
   "roof",
   "floor",
   "obscuredBy",
   "obscuredByOther",
   "photos",
   "cladding",
   "claddingPhotos",
   "windowsDoors",
   "windowsDoorsPhotos",
   "downpipesGutters",
   "downpipesGuttersPhotos",
   "notes"
  ]
 },
 "dilapidation|commercial_properties|internal_areas": {
  "": [
   "gen_renovationsInProgress",
   "gen_renovationsRooms",
   "gen_renovationsPhotos",
   "gen_safetyAdvisories",
   "gen_safetyAdvisoryTypes",
   "gen_safetyAdvisoryTypesOther",
   "gen_safetyAdvisoryNotes",
   "gen_roomsNotAccessed",
   "gen_movementObserved",
   "gen_movementWhere",
   "wh_floorLevel",
   "wh_obscuredBy",
   "wh_obscuredByOther",
   "wh_generalCondition",
   "wh_damages",
   "wh_damageSummary",
   "wh_photos",
   "wh_notes",
   "prod_floorLevel",
   "prod_obscuredBy",
   "prod_obscuredByOther",
   "prod_generalCondition",
   "prod_damages",
   "prod_damageSummary",
   "prod_photos",
   "prod_notes",
   "hard_floorLevel",
   "hard_obscuredBy",
   "hard_obscuredByOther",
   "hard_scuffMarks",
   "hard_lineMarkings",
   "hard_generalCondition",
   "hard_damages",
   "hard_damageSummary",
   "hard_photos",
   "hard_notes",
   "pfl_floorLevel",
   "pfl_obscuredBy",
   "pfl_obscuredByOther",
   "pfl_scuffMarks",
   "pfl_lineMarkings",
   "pfl_generalCondition",
   "pfl_damages",
   "pfl_damageSummary",
   "pfl_photos",
   "pfl_notes",
   "roofin_coveringOf",
   "roofin_coveringOfOther",
   "roofin_sarking",
   "roofin_frameOf",
   "roofin_generalCondition",
   "roofin_damages",
   "roofin_damageSummary",
   "roofin_photos",
   "roofin_notes"
  ]
 },
 "dilapidation|commercial_properties|paving_paths": {
  "areas": [
   "areaName",
   "present",
   "material",
   "condition",
   "damages",
   "obscuredBy",
   "obscuredByOther",
   "photos",
   "notes"
  ]
 },
 "dilapidation|commercial_properties|pool_spa": {
  "areas": [
   "areaName",
   "present",
   "floorLevel",
   "generalCondition",
   "damages",
   "damageSummary",
   "photos",
   "notes"
  ]
 },
 "dilapidation|commercial_properties|retaining_walls": {
  "items": [
   "wallName",
   "location",
   "materials",
   "materialsOther",
   "condition",
   "conditionDetails",
   "damages",
   "obscuredBy",
   "obscuredByOther",
   "worstItem",
   "photos"
  ]
 },
 "dilapidation|commercial_properties|roof_chimneys": {
  "": [
   "inspectionStatus",
   "coveringType",
   "generalCondition",
   "generalObservations",
   "damages",
   "photos",
   "notes"
  ]
 },
 "dilapidation|apartment|custom_structure": {
  "": [
   "description",
   "locatedAt",
   "material",
   "materialOther",
   "photos",
   "condition",
   "significantDamage",
   "damages"
  ]
 },
 "dilapidation|apartment|driveway": {
  "": [
   "present",
   "location",
   "material",
   "condition",
   "obscuredBy",
   "damages",
   "photos"
  ]
 },
 "dilapidation|apartment|elevations": {
  "sides": [
   "present",
   "orientation",
   "partyWall",
   "partyWallNo",
   "partyWallMaterial",
   "condition",
   "alsoNoted",
   "damages",
   "photos"
  ]
 },
 "dilapidation|apartment|fences": {
  "items": [
   "present",
   "material",
   "condition",
   "obscuredBy",
   "damages",
   "photos"
  ]
 },
 "dilapidation|apartment|garage_carport_sheds": {
  "structures": [
   "present",
   "locatedAt",
   "walls",
   "roof",
   "condition",
   "significantDamage",
   "obscuredBy",
   "damages",
   "photos"
  ]
 },
 "dilapidation|apartment|internal_areas": {
  "rooms": [
   "roomName",
   "present",
   "floorLevel",
   "condition",
   "obscuredBy",
   "damages",
   "photos"
  ]
 },
 "dilapidation|apartment|paving_paths": {
  "areas": [
   "present",
   "material",
   "condition",
   "obscuredBy",
   "damages",
   "photos"
  ]
 },
 "dilapidation|apartment|pool_spa": {
  "items": [
   "name",
   "available",
   "poolType",
   "construction",
   "fenceType",
   "fenceSafety",
   "condition",
   "damages",
   "obstructions",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "dilapidation|apartment|retaining_walls": {
  "items": [
   "side",
   "of",
   "runningFrom",
   "runningTo",
   "material",
   "condition",
   "details",
   "damages",
   "photos"
  ]
 },
 "dilapidation|apartment|roof_chimneys": {
  "": [
   "status",
   "covering",
   "condition",
   "with",
   "lowerCondition",
   "chimney",
   "chimneyMaterial",
   "chimneyCondition",
   "chimneyWith",
   "damages",
   "photos"
  ]
 },
 "dilapidation|public_assets|driveway": {
  "items": [
   "location",
   "material",
   "condition",
   "damages",
   "obstructions",
   "notableDamage",
   "safetyHazard",
   "notes",
   "photos"
  ]
 },
 "dilapidation|public_assets|elevations": {
  "parts": [
   "partName",
   "roadName",
   "startEndPhotos",
   "runsDirection",
   "surveyStart",
   "startRef",
   "surveyDirection",
   "surveyEnd",
   "endRef",
   "endPhotos",
   "otherDescription",
   "itemsPresent",
   "footpaths_material",
   "footpaths_condition",
   "footpaths_damages",
   "footpaths_widePhotos",
   "footpaths_summary",
   "footpaths_summaryOther",
   "footpaths_assets",
   "footpaths_obscuredBy",
   "naturestrip_material",
   "naturestrip_condition",
   "naturestrip_damages",
   "naturestrip_widePhotos",
   "naturestrip_summary",
   "naturestrip_summaryOther",
   "naturestrip_assets",
   "naturestrip_obscuredBy",
   "kerbs_material",
   "kerbs_condition",
   "kerbs_damages",
   "kerbs_widePhotos",
   "kerbs_summary",
   "kerbs_summaryOther",
   "kerbs_assets",
   "kerbs_obscuredBy",
   "roadsurface_material",
   "roadsurface_condition",
   "roadsurface_damages",
   "roadsurface_widePhotos",
   "roadsurface_summary",
   "roadsurface_summaryOther",
   "roadsurface_assets",
   "roadsurface_lineMarkings",
   "guardRails",
   "guardRailsDamages",
   "guardRailsPhotos",
   "retainingWalls",
   "retainingWallsDamages",
   "retainingWallsPhotos",
   "bridges",
   "bridgesDamages",
   "bridgesPhotos",
   "other",
   "roadsurface_obscuredBy",
   "fenceleft_material",
   "fenceleft_condition",
   "fenceleft_damages",
   "fenceleft_widePhotos",
   "fenceleft_summary",
   "fenceleft_summaryOther",
   "fenceleft_assets",
   "fenceleft_obscuredBy",
   "fenceright_material",
   "fenceright_condition",
   "fenceright_damages",
   "fenceright_widePhotos",
   "fenceright_summary",
   "fenceright_summaryOther",
   "fenceright_assets",
   "fenceright_obscuredBy",
   "lanesurface_material",
   "lanesurface_condition",
   "lanesurface_damages",
   "lanesurface_widePhotos",
   "lanesurface_summary",
   "lanesurface_summaryOther",
   "lanesurface_assets",
   "lanesurface_lineMarkings",
   "lanesurface_obscuredBy"
  ]
 },
 "dilapidation|public_assets|fences": {
  "items": [
   "location",
   "structureType",
   "material",
   "condition",
   "cracks",
   "obstructions",
   "notableDamage",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "dilapidation|public_assets|garage_carport_sheds": {
  "structures": [
   "name",
   "available",
   "attachment",
   "position",
   "wallConstruction",
   "roofConstruction",
   "floorType",
   "condition",
   "damages",
   "obstructions",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "dilapidation|public_assets|internal_areas": {
  "rooms": [
   "available",
   "floorLevel",
   "obstruction",
   "generalCondition",
   "damages",
   "hasDamage",
   "moistureObservations",
   "notes",
   "photos"
  ]
 },
 "dilapidation|public_assets|paving_paths": {
  "areas": [
   "name",
   "pathType",
   "condition",
   "cracks",
   "defects",
   "drainage",
   "drainageNote",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "dilapidation|public_assets|pool_spa": {
  "items": [
   "name",
   "available",
   "poolType",
   "construction",
   "fenceType",
   "fenceSafety",
   "condition",
   "damages",
   "obstructions",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "dilapidation|public_assets|retaining_walls": {
  "items": [
   "location",
   "structureType",
   "material",
   "condition",
   "cracks",
   "obstructions",
   "notableDamage",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "dilapidation|public_assets|roof_chimneys": {
  "sections": [
   "available",
   "accessibility",
   "coveringType",
   "generalCondition",
   "generalObservations",
   "notes",
   "photos"
  ]
 },
 "investigations|residential_house|driveway": {
  "items": [
   "location",
   "material",
   "condition",
   "damages",
   "obstructions",
   "notableDamage",
   "safetyHazard",
   "notes",
   "photos"
  ]
 },
 "investigations|residential_house|elevations": {
  "sides": [
   "available",
   "orientation",
   "condition",
   "damages",
   "generalDamage",
   "claddingObs",
   "windowDoorObs",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "investigations|residential_house|fences": {
  "items": [
   "location",
   "structureType",
   "material",
   "condition",
   "cracks",
   "obstructions",
   "notableDamage",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "investigations|residential_house|garage_carport_sheds": {
  "structures": [
   "name",
   "available",
   "attachment",
   "position",
   "wallConstruction",
   "roofConstruction",
   "floorType",
   "condition",
   "damages",
   "obstructions",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "investigations|residential_house|internal_areas": {
  "rooms": [
   "available",
   "floorLevel",
   "obstruction",
   "generalCondition",
   "damages",
   "hasDamage",
   "moistureObservations",
   "notes",
   "photos"
  ]
 },
 "investigations|residential_house|paving_paths": {
  "areas": [
   "name",
   "pathType",
   "condition",
   "cracks",
   "defects",
   "drainage",
   "drainageNote",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "investigations|residential_house|pool_spa": {
  "items": [
   "name",
   "available",
   "poolType",
   "construction",
   "fenceType",
   "fenceSafety",
   "condition",
   "damages",
   "obstructions",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "investigations|residential_house|retaining_walls": {
  "items": [
   "location",
   "structureType",
   "material",
   "condition",
   "cracks",
   "obstructions",
   "notableDamage",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "investigations|residential_house|roof_chimneys": {
  "sections": [
   "available",
   "accessibility",
   "coveringType",
   "generalCondition",
   "generalObservations",
   "notes",
   "photos"
  ]
 },
 "investigations|apartment|driveway": {
  "items": [
   "location",
   "material",
   "condition",
   "damages",
   "obstructions",
   "notableDamage",
   "safetyHazard",
   "notes",
   "photos"
  ]
 },
 "investigations|apartment|elevations": {
  "sides": [
   "available",
   "orientation",
   "condition",
   "damages",
   "generalDamage",
   "claddingObs",
   "windowDoorObs",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "investigations|apartment|fences": {
  "items": [
   "location",
   "structureType",
   "material",
   "condition",
   "cracks",
   "obstructions",
   "notableDamage",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "investigations|apartment|garage_carport_sheds": {
  "structures": [
   "name",
   "available",
   "attachment",
   "position",
   "wallConstruction",
   "roofConstruction",
   "floorType",
   "condition",
   "damages",
   "obstructions",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "investigations|apartment|internal_areas": {
  "rooms": [
   "available",
   "floorLevel",
   "obstruction",
   "generalCondition",
   "damages",
   "hasDamage",
   "moistureObservations",
   "notes",
   "photos"
  ]
 },
 "investigations|apartment|paving_paths": {
  "areas": [
   "name",
   "pathType",
   "condition",
   "cracks",
   "defects",
   "drainage",
   "drainageNote",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "investigations|apartment|pool_spa": {
  "items": [
   "name",
   "available",
   "poolType",
   "construction",
   "fenceType",
   "fenceSafety",
   "condition",
   "damages",
   "obstructions",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "investigations|apartment|retaining_walls": {
  "items": [
   "location",
   "structureType",
   "material",
   "condition",
   "cracks",
   "obstructions",
   "notableDamage",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "investigations|apartment|roof_chimneys": {
  "sections": [
   "available",
   "accessibility",
   "coveringType",
   "generalCondition",
   "generalObservations",
   "notes",
   "photos"
  ]
 },
 "investigations|commercial_properties|driveway": {
  "items": [
   "location",
   "material",
   "condition",
   "damages",
   "obstructions",
   "notableDamage",
   "safetyHazard",
   "notes",
   "photos"
  ]
 },
 "investigations|commercial_properties|elevations": {
  "sides": [
   "available",
   "orientation",
   "condition",
   "damages",
   "generalDamage",
   "claddingObs",
   "windowDoorObs",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "investigations|commercial_properties|fences": {
  "items": [
   "location",
   "structureType",
   "material",
   "condition",
   "cracks",
   "obstructions",
   "notableDamage",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "investigations|commercial_properties|garage_carport_sheds": {
  "structures": [
   "name",
   "available",
   "attachment",
   "position",
   "wallConstruction",
   "roofConstruction",
   "floorType",
   "condition",
   "damages",
   "obstructions",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "investigations|commercial_properties|internal_areas": {
  "rooms": [
   "available",
   "floorLevel",
   "obstruction",
   "generalCondition",
   "damages",
   "hasDamage",
   "moistureObservations",
   "notes",
   "photos"
  ]
 },
 "investigations|commercial_properties|paving_paths": {
  "areas": [
   "name",
   "pathType",
   "condition",
   "cracks",
   "defects",
   "drainage",
   "drainageNote",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "investigations|commercial_properties|pool_spa": {
  "items": [
   "name",
   "available",
   "poolType",
   "construction",
   "fenceType",
   "fenceSafety",
   "condition",
   "damages",
   "obstructions",
   "hasDamage",
   "notes",
   "photos"
  ]
 },
 "investigations|commercial_properties|retaining_walls": {
  "items": [
   "location",
   "structureType",
   "material",
   "condition",
   "cracks",
   "obstructions",
   "notableDamage",
   "notableCracking",
   "notes",
   "photos"
  ]
 },
 "investigations|commercial_properties|roof_chimneys": {
  "sections": [
   "available",
   "accessibility",
   "coveringType",
   "generalCondition",
   "generalObservations",
   "notes",
   "photos"
  ]
 }
};
