import type { DraftSection } from '../context/InspectionDraftContext';
import type { AnswerTree } from '../components/inspection/fieldRenderers/types';
import { INSPECTION_TYPES, PROPERTY_TYPES } from '../constants/inspectionData';
import { CONSTRUCTION_STAGE_BY_ID } from '../constants/constructionStages';
import type { DraftSnapshot } from '../services/offlineStorage';
import type { ReturnedInspectionFull } from '../services/inspectionApi';

/**
 * The pure part of opening a returned inspection on the phone (services/returnedInspection.ts does the downloading): find its photos, point
 * them at local files, and turn it into a draft snapshot. No network or file access here, so it is tested directly.
 */

// One of this backend's photo links, relative or absolute, signed or not.
const MEDIA = /^(?:https?:\/\/[^/\s]+)?\/api\/v1\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\?[^\s]*)?$/i;

function mapStrings<T>(value: T, f: (s: string) => string): T {
  if (typeof value === 'string') return f(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, f)) as unknown as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, f)])) as T;
  return value;
}

/** Every photo the inspection points at: its id, the signed link to download it from, and the first section it appears in. */
export function photosOf(inspection: Pick<ReturnedInspectionFull, 'sections'>): Map<string, { link: string; sectionKey: string }> {
  const found = new Map<string, { link: string; sectionKey: string }>();
  for (const s of inspection.sections) {
    mapStrings([s.answers, s.photos, s.damages], (str) => {
      const m = MEDIA.exec(str);
      if (m && !found.has(m[1]!.toLowerCase())) found.set(m[1]!.toLowerCase(), { link: str, sectionKey: s.key });
      return str;
    });
  }
  return found;
}

/** The inspection with every photo link replaced by its local file (links with no local file are left as they are). */
export function withLocalPhotos<T>(value: T, localById: Map<string, string>): T {
  return mapStrings(value, (str) => {
    const m = MEDIA.exec(str);
    return (m && localById.get(m[1]!.toLowerCase())) || str;
  });
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/** Today on this phone, as a date question holds it: "2026-12-29". */
export function todayIso(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * One the office made without a date is dated the day it is started on this phone, as an inspection begun here is
 * (JobInformationScreen.tsx): also when the inspector never opens Job Information. One with a date keeps it.
 */
export function withStartDate(inspection: ReturnedInspectionFull, today = todayIso()): ReturnedInspectionFull {
  if (!inspection.fromOffice || inspection.returnedAt) return inspection;
  return {
    ...inspection,
    sections: inspection.sections.map((s) =>
      s.key !== 'job-info' || !s.answers || s.answers.inspectionDate !== undefined
        ? s
        : { ...s, answers: { ...s.answers, inspectionDate: today }, fields: { ...s.fields, inspectionDate: today } }),
  };
}

/** Turns the server's copy (with local photo files already swapped in) into a draft this phone can resume. */
export function snapshotFromReturned(inspection: ReturnedInspectionFull): DraftSnapshot {
  const inspectionTypeId = INSPECTION_TYPES.find((t) => t.title === inspection.inspectionType)?.id ?? 'dilapidation';
  const propertyTypeId = PROPERTY_TYPES.find((p) => p.title === inspection.propertyType)?.id ?? 'residential_house';
  const jobAnswers = (inspection.sections.find((s) => s.key === 'job-info')?.answers ?? {}) as Record<string, unknown>;
  const stageId = inspectionTypeId === 'construction_stage' ? str(jobAnswers.constructionStage) : undefined;
  const sections: Record<string, DraftSection> = {};
  const answers: Record<string, AnswerTree> = {};
  for (const s of inspection.sections) {
    sections[s.key] = {
      key: s.key, name: s.name, icon: s.icon || undefined, order: s.order, status: s.status, reportText: s.reportText, fields: s.fields,
      photos: s.photos,
      damages: s.damages.map((d) => ({ type: d.type, location: d.location, direction: d.direction, widthMm: d.widthMm, lengthMm: d.lengthMm, notes: d.notes, photos: d.photos })),
    };
    if (s.answers) answers[s.key] = s.answers as AnswerTree;
  }
  return {
    top: {
      draftId: inspection.id,
      // A Post-Dilapidation job reads its baseline (or its original report) through its own (assigned) id.
      ...(inspection.baselineInspectionId ? { assignmentId: inspection.id, baselineInspectionId: inspection.baselineInspectionId } : {}),
      ...(inspection.baselineReportId ? { assignmentId: inspection.id, baselineReportId: inspection.baselineReportId } : {}),
      ...(inspection.fromOffice ? { fromOffice: true } : {}),
      inspectionType: inspection.inspectionType,
      propertyType: inspection.propertyType,
      inspectionTypeId,
      propertyTypeId,
      ...(stageId ? { stageId, stage: CONSTRUCTION_STAGE_BY_ID[stageId]?.title ?? stageId } : {}),
      jobNo: inspection.jobNo ?? undefined,
      address: inspection.address ?? undefined,
      suburb: inspection.suburb ?? undefined,
      client: inspection.client ?? undefined,
      date: inspection.date,
      notes: inspection.notes,
      overallProgress: inspection.overallProgress,
      ...(inspection.returnedAt ? { returned: { reason: inspection.reason, returnedAt: inspection.returnedAt, returnedBy: inspection.returnedBy, revisions: inspection.revisions } } : {}),
    },
    sections,
    photos: {},
    answers,
    templates: {},
    photoNumbers: {},
    // The next photo taken gets nextPhotoNumber.
    photoSeq: Math.max(0, inspection.nextPhotoNumber - 1),
  };
}
