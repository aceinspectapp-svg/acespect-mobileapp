import type { BaselineSection } from "../postDilapTypes";
import { isNotes } from "./wording";

/**
 * "Matches app section" on the page that checks a prior report: the sections of the app its parts can be matched to. The app has other ones
 * for each property type, under the names of its own forms; a report can hold more than today's form asks for (an apartment building's
 * driveway). The server suggests one for each part (backend modules/postDilapidation/appSections.ts).
 */
export interface AppSection {
  key: string;
  label: string;
  /** Which one of several. */
  instances?: string[];
}

const NOTES: AppSection = { key: "notes_defects", label: "Notes / Other" };
const ELEVATIONS: AppSection = { key: "elevations", label: "Elevations", instances: ["front", "left", "rear", "right"] };
const HOUSE = "Residential House";
export const PUBLIC_ASSETS = "Public Assets";

const SECTIONS: Record<string, AppSection[]> = {
  [HOUSE]: [
    { key: "driveway", label: "Driveway" },
    { key: "paving_paths", label: "Paving & Paths" },
    { key: "fences", label: "Fences" },
    { key: "retaining_walls", label: "Retaining Walls" },
    { key: "garage_carport_sheds", label: "Garage / Carport / Sheds" },
    { key: "pool_spa", label: "Pool / Spa" },
    ELEVATIONS,
    { key: "roof_chimneys", label: "Roof Covering & Chimneys" },
    { key: "internal_areas", label: "Internal Areas (room)" },
    NOTES,
  ],
  Apartment: [
    { key: "driveway", label: "Driveway" },
    { key: "paving_paths", label: "Paving & Parking Areas" },
    { key: "fences", label: "Fences" },
    { key: "retaining_walls", label: "Retaining Walls" },
    { key: "garage_carport_sheds", label: "Garage / Carport / Loading Bay / Shed" },
    { key: "pool_spa", label: "Pool / Spa" },
    ELEVATIONS,
    { key: "roof_chimneys", label: "Roof Covering" },
    { key: "internal_areas", label: "Internal (rooms by floor)" },
    NOTES,
  ],
  "Commercial Properties": [
    { key: "driveway", label: "Driveway" },
    { key: "paving_paths", label: "Paving / Car Park" },
    { key: "fences", label: "Fences" },
    { key: "retaining_walls", label: "Retaining Walls" },
    { key: "garage_carport_sheds", label: "Garage & Other Structures" },
    ELEVATIONS,
    { key: "roof_chimneys", label: "Roof & Chimneys" },
    { key: "internal_areas", label: "Warehouse & Production" },
    { key: "pool_spa", label: "Offices & Staff Facilities" },
    NOTES,
  ],
  // The parts of its one section, "Site Survey".
  [PUBLIC_ASSETS]: [
    { key: "paving_paths", label: "Footpaths and Crossovers" },
    { key: "nature_strip", label: "Nature Strip, Light Posts, Signage, Trees" },
    { key: "kerb_channel", label: "Kerbs and Channel" },
    { key: "road_surface", label: "Road Surface and Parking Bays" },
    { key: "fences", label: "Fencing / Walls along the laneway", instances: ["left", "right"] },
    { key: "laneway", label: "Laneway Surface" },
    NOTES,
  ],
};

/** The groups of a street survey: "PART A: FRONTAGE TO PROJECT SITE", or "PUBLIC ASSETS" where the report names no part. */
const isSurveyPart = (s: Pick<BaselineSection, "group">): boolean => /^(?:PART [A-Z0-9]{1,2}\b|PUBLIC ASSETS$)/i.test(s.group);

/** The sections to choose from. A report uploaded before "New inspection" asked for the property type says itself what it is about. */
export const appSectionsFor = (propertyType: string | null, parts: readonly Pick<BaselineSection, "group">[]): AppSection[] =>
  SECTIONS[propertyType ?? ""] ?? SECTIONS[parts.some(isSurveyPart) ? PUBLIC_ASSETS : HOUSE]!;

/** What a section is called in the form of any type: for a match that is not in the list (the property type was another one then). */
export const appSectionName = (key: string): string => Object.values(SECTIONS).flat().find((a) => a.key === key)?.label ?? key;

/** A property type in a sentence. */
const IN_WORDS: Record<string, string> = { [HOUSE]: "a residential house", Apartment: "an apartment", "Commercial Properties": "a commercial property", [PUBLIC_ASSETS]: "public assets" };
export const typeInWords = (propertyType: string): string => IN_WORDS[propertyType] ?? propertyType;

/**
 * The prior report is of another type of property than was chosen for the new inspection: that, in a sentence. Null when they go together,
 * or when it cannot be told. An inspection done in the app says itself what it was; of a PDF only the headings tell a street from a building.
 */
export function otherTypeOfReport(propertyType: string | null, prior: { originalPropertyType: string | null; sections: readonly Pick<BaselineSection, "group">[] }): string | null {
  if (!propertyType) return null;
  const parts = prior.sections.filter((s) => !isNotes(s));
  const street = parts.some(isSurveyPart);
  const found = prior.originalPropertyType ?? (!parts.length || street === (propertyType === PUBLIC_ASSETS) ? propertyType : street ? PUBLIC_ASSETS : "a building");
  return found === propertyType ? null : `This prior report is of ${typeInWords(found)}, but the new inspection is of ${typeInWords(propertyType)}.`;
}
