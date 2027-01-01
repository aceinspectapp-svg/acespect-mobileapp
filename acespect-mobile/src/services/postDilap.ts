import { useEffect, useState } from 'react';
import { Image } from 'react-native';
import { api } from './apiClient';
import { withCache } from './qcCache';
import { mediaUri } from '../config/api';
import { PROPERTY_TYPES } from '../constants/inspectionData';
import type { PropertyTypeId } from '../types/inspection';
import type { InspectionSectionGroup, InspectionSectionItem } from '../constants/inspectionSections';
import {
  POST_DILAP_DESCRIPTION_ID,
  POST_DILAP_SECTION_PREFIX,
  type BaselineMeta,
  type BaselineParagraph,
  type BaselinePhoto,
  type BaselineSection,
  type NewObservation,
  type ParagraphAnswer,
  type ParagraphStatus,
  type PostDilapAnswers,
} from '../types/postDilap';
import { missingText, type MissingAnswer } from '../utils/missingAnswers';

/**
 * Post-dilapidation on the phone: the ORIGINAL report the office split and checked, which the inspector walks paragraph by paragraph.
 *
 * It is fetched when the job is picked up (while there is signal) and remembered on the phone, so it is still there on site with no
 * signal. Its photo links are signed for 24 hours; the photos themselves are fetched into the image cache at pickup too.
 */
export interface InspectorOriginal {
  id: string;
  originalJobNo: string | null;
  originalDateText: string | null;
  originalInspector: string | null;
  client: string | null;
  address: string | null;
  owner: string | null;
  meta: BaselineMeta;
  sections: BaselineSection[];
  /** The property type of this job as it is now ("Public Assets"). Older servers do not say it. */
  jobPropertyType?: string | null;
}

const cacheKey = (jobId: string) => `postdilap.original.${jobId}`;
const memory = new Map<string, InspectorOriginal>();

export async function loadOriginal(jobId: string): Promise<{ original: InspectorOriginal; stale: boolean }> {
  const { data, stale } = await withCache(cacheKey(jobId), async () => {
    const res = await api.get<{ original: InspectorOriginal }>(`/inspections/${jobId}/baseline-report`, { timeout: 60000 });
    return res.data.original;
  });
  memory.set(jobId, data);
  return { original: data, stale };
}

/** The office can put a wrong property type right after the phone has fetched the job: what the draft's becomes. Null when it is the same. */
export function typeFromOffice(o: InspectorOriginal | undefined, propertyTypeId: string | undefined): { propertyTypeId: PropertyTypeId; propertyType: string } | null {
  const type = PROPERTY_TYPES.find((p) => p.title === o?.jobPropertyType);
  return type && type.id !== propertyTypeId ? { propertyTypeId: type.id, propertyType: type.title } : null;
}

/** What was loaded already in this run of the app (no waiting). */
export const originalInMemory = (jobId: string | undefined): InspectorOriginal | undefined => (jobId ? memory.get(jobId) : undefined);

export function allOriginalPhotos(o: InspectorOriginal): BaselinePhoto[] {
  return o.sections.flatMap((s) => [...s.photos, ...s.paragraphs.flatMap((p) => p.photos)]);
}

/** Pull every original photo into the image cache, a few at a time, so they show on site without signal. Best effort. */
export async function prefetchOriginalPhotos(o: InspectorOriginal): Promise<void> {
  const urls = allOriginalPhotos(o).map((p) => p.url).filter(Boolean).map((u) => mediaUri(u));
  let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const url = urls[next++]!;
      await Image.prefetch(url).catch(() => false);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

/** The original for this job: from memory at once, then refreshed (or from the phone's copy when there is no signal). */
export function useOriginal(jobId: string | undefined) {
  const [original, setOriginal] = useState<InspectorOriginal | undefined>(() => originalInMemory(jobId));
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!jobId) return;
    let live = true;
    loadOriginal(jobId)
      .then((r) => {
        if (!live) return;
        setOriginal(r.original);
        setStale(r.stale);
        setError(null);
      })
      .catch(() => live && !originalInMemory(jobId) && setError('The original report could not be loaded. Connect to the internet and try again.'));
    return () => {
      live = false;
    };
  }, [jobId]);
  return { original, error, stale };
}

// ---------------------------------------------------------------- Sections and progress ----------------------------------------

export const sectionKeyFor = (baselineSectionId: string) => `${POST_DILAP_SECTION_PREFIX}${baselineSectionId}`;
export const DESCRIPTION_KEY = sectionKeyFor(POST_DILAP_DESCRIPTION_ID);

/** The original's Description and Overview, shaped as a one-paragraph section so the phone treats it like every other. */
export function descriptionSection(o: InspectorOriginal): BaselineSection {
  return {
    id: POST_DILAP_DESCRIPTION_ID,
    group: 'DESCRIPTION',
    title: 'Description & Overview',
    notInspected: false,
    photos: [],
    pages: [],
    paragraphs: o.meta.descriptionOverview?.trim() || o.meta.descriptionPriorUpdate?.trim()
      ? [{
          id: POST_DILAP_DESCRIPTION_ID,
          text: o.meta.descriptionOverview?.trim() ?? '',
          ...(o.meta.descriptionPriorUpdate?.trim() ? { priorUpdate: o.meta.descriptionPriorUpdate.trim() } : {}),
          kind: 'overview',
          photoRefs: [],
          photos: [],
        }]
      : [],
  };
}

export function findSection(o: InspectorOriginal, baselineSectionId: string): BaselineSection | undefined {
  return baselineSectionId === POST_DILAP_DESCRIPTION_ID ? descriptionSection(o) : o.sections.find((s) => s.id === baselineSectionId);
}

/** The group heading the hub shows a section under, e.g. "INTERNAL · Ground Floor". */
export const groupTitleOf = (s: BaselineSection) => `${s.group}${s.level && !s.levelBelow ? ` · ${s.level}` : ''}`;
/** What a section is called: "Kitchen", or "Warehouse (Ground Floor)" where the floor stands under the area (Commercial). */
export const titleOf = (s: BaselineSection) => (s.level && s.levelBelow ? `${s.title} (${s.level})` : s.title);

/** A line that is only printed again ("The following observations commenced from ...") has nothing to compare, so nothing to answer. */
export const isAsked = (p: BaselineParagraph): boolean => p.kind !== 'info';

/** A section of such lines alone, without photos: there is nothing to do in it, so it is not listed. */
const onlyPrinted = (s: BaselineSection): boolean =>
  s.paragraphs.length > 0 && s.photos.length === 0 && s.paragraphs.every((p) => !isAsked(p) && p.photos.length === 0);

/** The previous report's NOTES: listed beside this inspection's own notes. */
const isNotes = (s: BaselineSection): boolean => /^NOTES?$/i.test(s.group);

/** What a comment has to say for these answers. */
const NEEDS_COMMENT: Partial<Record<ParagraphStatus, string>> = { changed: 'a comment or a new defect', removed: 'a comment', inspected_now: 'what you see now' };

/** What is still missing in one paragraph's answer (empty when done). `newDefects`: how many were recorded with it: they say what has changed. */
export function paragraphGaps(a: ParagraphAnswer | undefined, newDefects = 0): string[] {
  if (!a?.status) return ['an answer'];
  const needs = NEEDS_COMMENT[a.status];
  const told = [a.note, ...(a.moreNotes ?? [])].some((t) => t?.trim()) || (a.status === 'changed' && newDefects > 0);
  return needs && !told ? [needs] : [];
}

/** What a new observation is, as it was picked or typed: '' while "Other" is picked and nothing is typed for it. */
const itemName = (o: NewObservation): string => (o.defectType ?? '').replace(/^(?:__other__:|other$)/i, '').trim();

const anyPhotos = (after: Record<string, string[]> | undefined): boolean => Object.values(after ?? {}).some((uris) => uris.length > 0);
export const hasNewPhotos = (a: ParagraphAnswer | undefined): boolean => !!a?.photos?.length || anyPhotos(a?.after);

/** `beside`: the paragraph it was recorded with. That one's new photos show the defect too. */
export function observationGaps(o: NewObservation, beside?: ParagraphAnswer): string[] {
  const gaps: string[] = [];
  if (!o.location?.trim()) gaps.push('where it is');
  if (!itemName(o)) gaps.push('what it is');
  if (!o.preExisting) gaps.push('whether it shows in the original photos');
  if (!o.photos?.length && !hasNewPhotos(beside)) gaps.push('a photo');
  return gaps;
}

/** The new defects recorded with one paragraph ("New defect" beside its status), each with its place in the section's list. */
export const recordedWith = (a: PostDilapAnswers | undefined, p: BaselineParagraph): { o: NewObservation; at: number }[] =>
  (a?.newObservations ?? []).map((o, at) => ({ o, at })).filter(({ o }) => o.paragraphId === p.id && isAsked(p));

/** The others, which stand at the end of the section. */
export const recordedAtEnd = (section: BaselineSection, a: PostDilapAnswers | undefined): { o: NewObservation; at: number }[] =>
  (a?.newObservations ?? []).map((o, at) => ({ o, at })).filter(({ o }) => !section.paragraphs.some((p) => p.id === o.paragraphId && isAsked(p)));

/** What each new item is called: "Paragraph 2, new defect 1", or "New observation 1" at the end. The office sees the same names. */
export function newItemTitles(section: BaselineSection, items: NewObservation[]): string[] {
  const counted = new Map<number, number>();
  return items.map((o) => {
    const at = section.paragraphs.findIndex((p) => p.id === o.paragraphId && isAsked(p));
    counted.set(at, (counted.get(at) ?? 0) + 1);
    return at < 0 ? `New observation ${counted.get(at)}` : `Paragraph ${at + 1}, new defect ${counted.get(at)}`;
  });
}

const isDescription = (s: BaselineSection): boolean => s.id === POST_DILAP_DESCRIPTION_ID;

/** Every section but the Description and the previous report's notes is an area, which something can be in the way of. */
export const asksObscured = (s: BaselineSection): boolean => !isDescription(s) && !isNotes(s);
export const NOT_OBSCURED = 'Not obscured';
/** What is in the way now: as picked, or what was typed on app 1.4.0 (shown as "Other"). */
export const obscuredNow = (a: PostDilapAnswers | undefined): string[] =>
  a?.obscuredNow ?? (a?.obscuredBy?.trim() ? ['other', `__other__:${a.obscuredBy}`] : []);
/** The same in words ("Vegetation", "a skip"); none while it is not answered. */
export const obscuredWords = (a: PostDilapAnswers | undefined): string[] =>
  obscuredNow(a).filter((v) => v !== 'other').map((v) => v.replace('__other__:', '').trim()).filter(Boolean);

/** Something of this section has been answered or photographed. */
function touched(a: PostDilapAnswers | undefined): boolean {
  return !!a && (Object.keys(a.paragraphs ?? {}).length > 0 || !!a.newObservations?.length || !!a.sectionPhotos?.length || anyPhotos(a.after)
    || !!a.obscuredNow?.length || !!a.scope || !!a.limitations);
}

/**
 * Everything in a section that is not finished: where it is in the answers, and what it needs. The questions app 1.4.0 did not have (the
 * scope, the limitations, what is in the way now) are not missing from a section that was answered there, until it is changed here (`form`).
 */
export function unfinishedIn(section: BaselineSection, a: PostDilapAnswers | undefined): MissingAnswer[] {
  const out: MissingAnswer[] = [];
  const add = (steps: string[], where: string[], label: string) => { if (label) out.push({ steps, also: [], where, label, kind: 'answer' }); };
  const asksNew = a?.form === 2 || !touched(a);
  if (isDescription(section) && asksNew) {
    add(['scope'], [], !a?.scope ? 'Is the scope of this inspection the same?' : a.scope === 'different' && !a.scopeNote?.trim() ? 'What is different about the scope' : '');
    add(['limitations'], [], !a?.limitations ? 'Are there any limitations?' : a.limitations === 'yes' && !a.limitationsNote?.trim() ? 'What the limitations are' : '');
    return out;
  }
  section.paragraphs.forEach((p, i) => {
    if (isAsked(p)) add(['paragraphs', p.id], [`Paragraph ${i + 1}`], paragraphGaps(a?.paragraphs?.[p.id], recordedWith(a, p).length).join(', '));
  });
  const titles = newItemTitles(section, a?.newObservations ?? []);
  (a?.newObservations ?? []).forEach((o, i) => {
    add(['newObservations', String(i)], [titles[i]!], observationGaps(o, o.paragraphId ? a?.paragraphs?.[o.paragraphId] : undefined).join(', '));
  });
  if (asksObscured(section) && asksNew && obscuredWords(a).length === 0) add(['obscuredNow'], [], 'Is the area obscured now?');
  return out;
}

/** The same in plain words, for the "not finished" message. */
export const sectionGaps = (section: BaselineSection, a: PostDilapAnswers | undefined): string[] => unfinishedIn(section, a).map(missingText);

export function sectionStatus(section: BaselineSection, a: PostDilapAnswers | undefined): 'complete' | 'partial' | 'pending' {
  if (sectionGaps(section, a).length === 0 && (touched(a) || !section.paragraphs.some(isAsked))) return 'complete';
  return touched(a) ? 'partial' : 'pending';
}

// ---------------------------------------------------------------- Wording that follows the property type ----------------------------------------

const GROUNDS = ['Vegetation', 'Stored goods'];
const WALLS = ['Vegetation', 'Appliances', 'Trailer', 'Caravan', 'Sheds', 'Stored goods'];
const WORKS = ['Shelving', 'Bench', 'Equipment / machinery', 'Pallets', 'Stored goods', 'Appliances'];
const PUBLIC = ['Overgrown grass', 'Parked vehicles', 'Stored goods', 'Vegetation'];
/** The "Obscured by" buttons of the ordinary Dilapidation forms and what the templates name, by property type and area (`outside`: any other area outside). */
const OBSCURED_BY: Record<string, Record<string, string[]>> = {
  residential_house: {
    driveway: ['Vegetation', 'Leaf litter', 'Parked car', 'Trailer', 'Caravan', 'Stored goods'],
    paving_paths: ['Vegetation', 'Leaf litter', 'Parked car', 'Stored goods'],
    elevations: WALLS,
    garage_carport_sheds: ['Shelving', 'Stored goods', 'Parked car/s'],
    internal_areas: ['Furniture', 'Stored goods', 'Appliances'],
    outside: GROUNDS,
  },
  apartment: {
    driveway: ['A parked vehicle', 'Vegetation', 'Stored goods'],
    paving_paths: ['Parked vehicles', 'Vegetation', 'Stored goods'],
    garage_carport_sheds: ['Shelving', 'Stored goods', 'A parked car'],
    internal_areas: ['Furniture', 'Shelving', 'Work benches', 'Equipment', 'Machinery', 'Stored goods', 'Pallets', 'Appliances'],
    outside: GROUNDS,
  },
  commercial_properties: {
    driveway: ['Vegetation', 'Parked cars', 'Trailer', 'Caravan', 'Stored goods'],
    paving_paths: ['Vegetation', 'Parked cars', 'Stored goods'],
    elevations: WALLS,
    garage_carport_sheds: ['Shelving', 'Stored goods', 'Parked car/s', 'Parked vehicles'],
    internal_areas: WORKS,
    pool_spa: WORKS, // where this form has its offices and staff facilities
    outside: GROUNDS,
  },
  public_assets: { paving_paths: [...PUBLIC, 'Leaf litter'], outside: PUBLIC },
};
/** What else can be in the way in one kind of area, by its heading. */
const ALSO: [RegExp, string[]][] = [
  [/\bpool|\bspa\b/i, ['Water']],
  [/\bdeck|balcon|\bveranda|\bpergola|\bpatio|\bterrace/i, ['Pot plants', 'Outdoor furniture']],
  [/\boffice|\breception|\bstaff\b/i, ['Furniture']],
  [/roof underside/i, ['Sarking']],
];
export function obscuredOptions(propertyTypeId: string | undefined, s: BaselineSection): string[] {
  const areas = OBSCURED_BY[propertyTypeId ?? ''] ?? OBSCURED_BY.residential_house!;
  const usual = areas[s.app?.key ?? ''] ?? areas[/^INTERNAL/i.test(s.band ?? s.group) ? 'internal_areas' : 'outside'] ?? areas.outside!;
  return [...new Set([...usual, ...ALSO.flatMap(([heading, words]) => (heading.test(`${s.group} ${s.title}`) ? words : []))])];
}

/** Job Information of a post-dilapidation job: public assets (roads, footpaths) have no business name or signage to record. */
export const postDilapJobFields = <F extends { key: string }>(fields: F[], propertyTypeId: string): F[] =>
  propertyTypeId === 'public_assets' ? fields.filter((f) => !/^business(?:Name|Signage)$/.test(f.key)) : fields;

/** "Where" of a new defect, in the words of the property type. */
const WHERE: Record<string, { label: string; example: string }> = {
  residential_house: { label: 'Where (room or side of the house)', example: 'e.g. North wall, near the window' },
  apartment: { label: 'Where (room, or side of the building)', example: 'e.g. North wall, near the window' },
  commercial_properties: { label: 'Where (area or side of the building)', example: 'e.g. Warehouse, north wall' },
  public_assets: { label: 'Where (street number or side of the road)', example: 'e.g. Outside no. 7' },
};
export const whereWords = (propertyTypeId: string | undefined) => WHERE[propertyTypeId ?? ''] ?? WHERE.residential_house!;

/**
 * The hub for a post-dilapidation job: Job Information, the original's Description & Overview, then the original's own sections in its
 * own order and groups (each opens PostDilapSection), then Report Summary. Extra structures / rooms are the hub's usual custom sections.
 */
export function postDilapGroups(o: InspectorOriginal): InspectionSectionGroup[] {
  let n = 1;
  const item = (s: BaselineSection): InspectionSectionItem => {
    n += 1;
    const title = titleOf(s);
    return { id: sectionKeyFor(s.id), number: n, title, route: 'PostDilapSection', routeParams: { baselineSectionId: s.id, title, order: n } };
  };
  const groups: InspectionSectionGroup[] = [
    { title: 'Job Information', sections: [{ id: 'job_information', number: 1, title: 'Job Information', route: 'JobInformation' }] },
    { title: 'Description & Overview', sections: [item(descriptionSection(o))] },
  ];
  const listed = o.sections.filter((s) => !onlyPrinted(s));
  for (const s of listed.filter((x) => !isNotes(x))) {
    const title = groupTitleOf(s);
    const last = groups[groups.length - 1]!;
    if (groups.length > 2 && last.title === title) last.sections.push(item(s));
    else groups.push({ title, sections: [item(s)] });
  }
  // NOTES, as the template has them (no access to a locked room, the owner limiting photos, ...): the previous report's, then the usual screen.
  const notes = listed.filter(isNotes).map((s) => item({ ...s, title: 'Notes of the previous report' }));
  groups.push({ title: 'Notes & Post Project', sections: [...notes, { id: 'notes_defects', number: n + 1, title: 'Notes / Post Project / Defects', route: 'NotesPostProject' }] });
  groups.push({ title: 'Review & Submit', sections: [{ id: 'report_signoff', number: n + 2, title: 'Report Summary & Sign-Off', route: 'ReportSummary' }] });
  return groups;
}
