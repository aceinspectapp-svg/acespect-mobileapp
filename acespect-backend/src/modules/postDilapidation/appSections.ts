import type { AppSectionLink, BaselineSection } from './types';

/**
 * The app's own section that a heading of a prior report most likely is. The app has other sections for each property type, so it depends on
 * the type of the new inspection. The office can choose another one on the page that checks the report; the lists it chooses from are in
 * acespect-web/src/web/postdilap/appSections.ts, whose tests read this file too. Nothing depends on a match being right: on the phone it only
 * picks the usual words for what was in the way.
 */
type Heading = Pick<BaselineSection, 'group' | 'band' | 'title' | 'parent'>;

export const PUBLIC_ASSETS = 'Public Assets';
const COMMERCIAL = 'Commercial Properties';

/** The groups of a street survey: "PART A: FRONTAGE TO PROJECT SITE", or "PUBLIC ASSETS" where the report names no part. */
export const isSurveyPart = (group: string): boolean => /^(?:PART [A-Z0-9]{1,2}\b|PUBLIC ASSETS$)/i.test(group);

export function suggestAppSection(s: Heading, propertyType?: string | null): AppSectionLink | undefined {
  if (/^NOTES?$/i.test(s.group)) return { key: 'notes_defects' };
  // A report uploaded before "New inspection" asked for the type says itself what it is about.
  return (propertyType ? propertyType === PUBLIC_ASSETS : isSurveyPart(s.group)) ? ofStreet(s.title) : ofBuilding(s, propertyType === COMMERCIAL);
}

/** The same sections, each matched anew: what a match was for another property type says nothing. */
export const matched = <T extends BaselineSection>(sections: T[], propertyType: string | null | undefined): T[] =>
  sections.map((s) => {
    const { app: _before, ...rest } = s;
    const app = suggestAppSection(s, propertyType);
    return (app ? { ...rest, app } : rest) as T;
  });

/** Public Assets: the parts of the app's Site Survey, as the template names them ("Footpaths and Crossovers", "Kerbs and Channel" ...). */
function ofStreet(title: string): AppSectionLink | undefined {
  const t = title.toLowerCase();
  if (isSurveyPart(t)) return undefined; // words right under the name of a part
  if (/\bkerb|\bchannel/.test(t)) return { key: 'kerb_channel' };
  if (/\bfenc|\bwalls?\b/.test(t)) {
    const side = /\b(left|right)\b/.exec(t)?.[1];
    return { key: 'fences', ...(side ? { instance: side } : {}) };
  }
  if (/footpath|\bpaths?\b|crossover|crossing|paving/.test(t)) return { key: 'paving_paths' };
  if (/nature strip|light post|\bsign(?:s|age)?\b|\btrees?\b/.test(t)) return { key: 'nature_strip' };
  if (/\blane/.test(t)) return { key: 'laneway' };
  if (/\broads?\b|parking|car ?park/.test(t)) return { key: 'road_surface' };
  return undefined;
}

function ofBuilding(s: Heading, commercial: boolean): AppSectionLink | undefined {
  const t = `${s.parent ?? ''} ${s.title}`.toLowerCase();
  const inside = /^internal/i.test(s.band ?? s.group);
  const elevation = t.match(/\b(front|left|rear|right|back|side)\b[^]*\belevation/);
  if (elevation) return { key: 'elevations', instance: elevation[1] === 'back' ? 'rear' : elevation[1] };
  if (/drive ?way/.test(t)) return { key: 'driveway' };
  if (/parking|car ?park|courtyard/.test(t)) return { key: 'paving_paths' };
  if (!inside && /paving|path|basketball/.test(t)) return { key: 'paving_paths' };
  if (!inside && /fenc/.test(t)) return { key: 'fences' };
  if (!inside && /retaining/.test(t)) return { key: 'retaining_walls' };
  if (/garage|carport|\bsheds?\b|loading (?:bay|dock)/.test(t)) return { key: 'garage_carport_sheds' };
  // (The app's Commercial form has no pool: there `pool_spa` is where it keeps "Offices & Staff Facilities".)
  if (!commercial && /\bpool|\bspa\b/.test(t)) return { key: 'pool_spa' };
  if (commercial && inside && /\boffices?\b|\bstaff\b/i.test(`${s.group} ${t}`)) return { key: 'pool_spa' };
  // Whatever else is inside is a room, also "WAREHOUSE ROOF UNDERSIDE AND FRAME".
  if (inside) return { key: 'internal_areas', instance: s.title };
  if (/roof|chimney|gutter/.test(t)) return { key: 'roof_chimneys' };
  return undefined;
}
