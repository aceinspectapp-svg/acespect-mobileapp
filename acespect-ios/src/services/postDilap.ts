import { useEffect, useState } from 'react';
import { Image } from 'react-native';
import { api } from './apiClient';
import { withCache } from './qcCache';
import { mediaUri } from '../config/api';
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
export const groupTitleOf = (s: BaselineSection) => `${s.group}${s.level ? ` · ${s.level}` : ''}`;

/** A line that is only printed again ("The following observations commenced from ...") has nothing to compare, so nothing to answer. */
export const isAsked = (p: BaselineParagraph): boolean => p.kind !== 'info';

/** A section of such lines alone, without photos: there is nothing to do in it, so it is not listed. */
const onlyPrinted = (s: BaselineSection): boolean =>
  s.paragraphs.length > 0 && s.photos.length === 0 && s.paragraphs.every((p) => !isAsked(p) && p.photos.length === 0);

/** The previous report's NOTES: listed beside this inspection's own notes. */
const isNotes = (s: BaselineSection): boolean => /^NOTES?$/i.test(s.group);

const NEEDS_NOTE = new Set(['changed', 'removed', 'inspected_now']);

/** What is still missing in one paragraph's answer (empty when done). */
export function paragraphGaps(a: ParagraphAnswer | undefined): string[] {
  if (!a?.status) return ['an answer'];
  if (NEEDS_NOTE.has(a.status) && !a.note?.trim()) return [a.status === 'inspected_now' ? 'what you see now' : 'a note'];
  return [];
}

/** What a new observation is, as it was picked or typed: '' while "Other" is picked and nothing is typed for it. */
const itemName = (o: NewObservation): string => (o.defectType ?? '').replace(/^(?:__other__:|other$)/i, '').trim();

export function observationGaps(o: NewObservation): string[] {
  const gaps: string[] = [];
  if (!o.location?.trim()) gaps.push('where it is');
  if (!itemName(o)) gaps.push('what it is');
  if (!o.preExisting) gaps.push('whether it shows in the original photos');
  if (!o.photos?.length) gaps.push('a photo');
  return gaps;
}

/** Every paragraph and new observation of a section that is not finished: where it is in the answers, and what it needs. */
export function unfinishedIn(section: BaselineSection, a: PostDilapAnswers | undefined): MissingAnswer[] {
  const out: MissingAnswer[] = [];
  const add = (steps: string[], name: string, gaps: string[]) => gaps.length && out.push({ steps, also: [], where: [name], label: gaps.join(', '), kind: 'answer' });
  section.paragraphs.forEach((p, i) => {
    if (isAsked(p)) add(['paragraphs', p.id], `Paragraph ${i + 1}`, paragraphGaps(a?.paragraphs?.[p.id]));
  });
  (a?.newObservations ?? []).forEach((o, i) => {
    add(['newObservations', String(i)], `New observation ${i + 1}`, observationGaps(o));
  });
  return out;
}

/** The same in plain words, for the "not finished" message. */
export const sectionGaps = (section: BaselineSection, a: PostDilapAnswers | undefined): string[] => unfinishedIn(section, a).map(missingText);

export function sectionStatus(section: BaselineSection, a: PostDilapAnswers | undefined): 'complete' | 'partial' | 'pending' {
  const touched = !!a && (Object.keys(a.paragraphs ?? {}).length > 0 || (a.newObservations?.length ?? 0) > 0 || (a.sectionPhotos?.length ?? 0) > 0);
  if (sectionGaps(section, a).length === 0 && (touched || !section.paragraphs.some(isAsked))) return 'complete';
  return touched ? 'partial' : 'pending';
}

/**
 * The hub for a post-dilapidation job: Job Information, the original's Description & Overview, then the original's own sections in its
 * own order and groups (each opens PostDilapSection), then Report Summary. Extra structures / rooms are the hub's usual custom sections.
 */
export function postDilapGroups(o: InspectorOriginal): InspectionSectionGroup[] {
  let n = 1;
  const item = (s: BaselineSection): InspectionSectionItem => {
    n += 1;
    return { id: sectionKeyFor(s.id), number: n, title: s.title, route: 'PostDilapSection', routeParams: { baselineSectionId: s.id, title: s.title, order: n } };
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
