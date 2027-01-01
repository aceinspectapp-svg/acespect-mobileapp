// Maps DB rows to the exact shapes the acespect-web frontend expects
// (camelCase fields, lowercase-hyphen enum strings from mockData.ts).
import { inspectionFolderUrl } from '../../lib/storage';
import { signMediaLinks } from '../../lib/mediaLinks';
import { storedRevisions } from './assignment.rules';
import { shownStatus } from './shownStatus';
import { storedHeadings } from '../../lib/sectionHeadings';
import { isUnopened, isUntouched } from './officeInspection.rules';
import type { Damage, Inspection, Section, User } from '@prisma/client';

export const INS_STATUS_TO_WEB = {
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  IN_REVIEW: 'in-review',
  APPROVED: 'approved',
  REJECTED: 'rejected',
} as const;
export const WEB_TO_INS_STATUS = {
  draft: 'DRAFT',
  submitted: 'SUBMITTED',
  'in-review': 'IN_REVIEW',
  approved: 'APPROVED',
  rejected: 'REJECTED',
} as const;

const SEC_STATUS_TO_WEB = { COMPLETE: 'complete', PARTIAL: 'partial', PENDING: 'pending' } as const;

export const REV_STATUS_TO_WEB = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REVISION_REQUESTED: 'revision-requested',
} as const;
export const WEB_TO_REV_STATUS = {
  pending: 'PENDING',
  approved: 'APPROVED',
  'revision-requested': 'REVISION_REQUESTED',
} as const;

const ROLE_TO_WEB = {
  ADMIN: 'admin',
  REVIEWER: 'reviewer',
  INSPECTOR: 'inspector',
  CLIENT_SERVICES: 'client-services',
  CLIENT: 'inspector',
  // QC-only field worker -- doesn't participate in this Houspect review
  // flow at all, but needs a value here to keep this map exhaustive.
  FIELD_USER: 'inspector',
} as const;

function initials(name: string | null): string {
  if (!name) return '??';
  return name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();
}

export function serializeUser(u: User) {
  return {
    id: u.id,
    name: u.name ?? u.email,
    email: u.email,
    role: ROLE_TO_WEB[u.role],
    avatar: u.avatar ?? initials(u.name),
    phone: u.phone ?? undefined,
    region: u.region ?? undefined,
    // Inspector's license/registration number (e.g. DBU license) -- shown
    // alongside their name in the reviewer pane and used as the report
    // cover's fallback when the inspection itself doesn't override it.
    licenseNumber: u.licenseNumber ?? undefined,
  };
}

function serializeDamage(d: Damage) {
  return {
    id: d.id,
    type: d.type,
    location: d.location,
    direction: d.direction,
    widthMm: d.widthMm,
    lengthMm: d.lengthMm,
    notes: d.notes,
    photos: d.photos ?? [],
    excludedPhotoUrls: d.excludedPhotoUrls ?? [],
  };
}

/** Photo links inside a section (photos, answers, fields, damage records) are signed, expiring links -- see lib/mediaLinks.ts. */
export function serializeSection(s: Section & { damages: Damage[] }) {
  return signMediaLinks({
    id: s.id,
    key: s.key, // stable slug ("driveway", "job-info", …) — used by the web to group sections
    name: s.name,
    icon: s.icon,
    status: SEC_STATUS_TO_WEB[s.status],
    reviewStatus: REV_STATUS_TO_WEB[s.reviewStatus],
    reviewComment: s.reviewComment,
    reportText: s.reportText,
    fields: s.fields ?? {},
    // Raw answer tree — what the inspector dashboard reopens for editing.
    answers: s.answers ?? null,
    damages: s.damages.map(serializeDamage),
    photos: s.photos ?? [],
    excludedPhotoUrls: s.excludedPhotoUrls ?? [],
    photoMeta: s.photoMeta ?? {},
    textEdits: s.textEdits ?? {},
    // The round in which the inspector changed (or added) this section after a reviewer had it; null = not changed since its review.
    changedInRound: s.changedInRound ?? null,
    // What the reviewer had on it before that change (shown next to the new text; never printed).
    previousReview: s.previousReview ?? null,
  });
}

/**
 * What a list needs to know about a section (name, completion, review state) and nothing else. The answers, photos and damage records can
 * be very large (hundreds of photo links), and a list of every inspection with all of that was tens of megabytes. Same shape as a full
 * section, with the heavy parts empty; `detail: false` on the inspection tells the web app to fetch the real thing when one is opened.
 */
type SectionSummaryRow = Pick<Section, 'id' | 'key' | 'name' | 'icon' | 'status' | 'reviewStatus' | 'reviewComment' | 'updatedAt' | 'changedInRound'>;
export function serializeSectionSummary(s: SectionSummaryRow) {
  return {
    id: s.id,
    key: s.key,
    name: s.name,
    icon: s.icon,
    status: SEC_STATUS_TO_WEB[s.status],
    reviewStatus: REV_STATUS_TO_WEB[s.reviewStatus],
    reviewComment: s.reviewComment,
    reportText: '',
    fields: {},
    answers: null,
    damages: [],
    photos: [],
    excludedPhotoUrls: [],
    photoMeta: {},
    textEdits: {},
    changedInRound: s.changedInRound ?? null,
    previousReview: null,
  };
}

/** What a post-dilapidation inspection is compared with, fetched with it (web.service.ts PRIOR_REPORT). */
interface WithPriorReport {
  baselineReport?: { id: string; originalJobNo: string | null; originalDateText: string | null } | null;
  /** The older way of making one (review.service.ts): straight from an inspection done in the app. */
  baselineInspection?: { jobNo: string | null } | null;
}
type InspectionWithSections = Inspection & WithPriorReport & { sections: (Section & { damages: Damage[] })[] };
type InspectionWithSectionSummaries = Inspection & WithPriorReport & WithOfficeAnswers & { sections: SectionSummaryRow[] };

/** The prior report of a post-dilapidation inspection, as its line in the lists says it; null for any other inspection. */
function priorReportOf(i: Inspection & WithPriorReport): { id: string | null; jobNo: string | null; dateText: string | null } | null {
  if (!i.baselineReportId && !i.baselineInspectionId) return null;
  return { id: i.baselineReportId, jobNo: i.baselineReport?.originalJobNo ?? i.baselineInspection?.jobNo ?? null, dateText: i.baselineReport?.originalDateText ?? null };
}

/**
 * An inspection the office made ("New inspection", officeInspection.service.ts), until its inspector has saved something in it; null for any
 * other. `notStarted`: they have not opened it, so the office can still change or cancel it. `dateSet`: the office chose the inspection
 * date; if not, `date` is only the day it was made. `stageId`: a Construction Stage's stage. The last two are read from its Job Information,
 * which the lists' rows do not carry: `officeAnswers` is fetched for them (web.service.ts).
 */
interface WithOfficeAnswers { officeAnswers?: unknown }
function officeJobOf(i: Inspection & WithOfficeAnswers & { sections?: { key: string; answers?: unknown }[] }): { byId: string; notStarted: boolean; dateSet: boolean; stageId: string | null } | null {
  if (!isUntouched(i)) return null;
  const answers = (i.officeAnswers ?? i.sections?.find((s) => s.key === 'job-info')?.answers ?? {}) as { inspectionDate?: unknown; constructionStage?: unknown };
  return { byId: i.preparedById!, notStarted: isUnopened(i), dateSet: !!answers.inspectionDate, stageId: typeof answers.constructionStage === 'string' ? answers.constructionStage : null };
}

/** The latest change to an inspection or any of its sections, so a client can ask for "what changed since I last looked". */
function lastChange(i: Inspection, sections: { updatedAt: Date }[]): string {
  let t = i.updatedAt.getTime();
  for (const s of sections) if (s.updatedAt.getTime() > t) t = s.updatedAt.getTime();
  return new Date(t).toISOString();
}

export function serializeInspectionSummary(i: InspectionWithSectionSummaries) {
  return {
    ...serializeInspection({ ...i, sections: [] } as unknown as InspectionWithSections, false),
    status: INS_STATUS_TO_WEB[shownStatus(i)], // from the sections, which the line above leaves out
    sections: i.sections.map(serializeSectionSummary),
    detail: false,
    updatedAt: lastChange(i, i.sections),
  };
}

/**
 * What a reviewer sees of an inspection held by another reviewer: enough to recognise it and see who has it, none of the content
 * (client, notes, property details, answers, photos, Egnyte link). `restricted: true` tells the web app not to open it.
 */
export function restrictSerialized<T extends ReturnType<typeof serializeInspection>>(s: T) {
  return {
    id: s.id,
    jobNo: s.jobNo,
    address: s.address,
    suburb: s.suburb,
    client: '',
    inspectorId: s.inspectorId,
    reviewerId: s.reviewerId,
    date: s.date,
    submittedAt: s.submittedAt,
    type: s.type,
    // That it is a post-dilapidation belongs to its type; what it is compared with does not.
    priorReport: s.priorReport ? { id: null, jobNo: null, dateText: null } : null,
    propertyType: '',
    status: s.status,
    returned: s.returned ? { at: s.returned.at, byId: s.returned.byId, reason: '', revisions: [] } : null,
    returnCount: s.returnCount,
    overallProgress: 0,
    notes: '',
    photoArchiveUrl: '',
    egnyte: null,
    officeJob: null,
    sections: [] as T['sections'],
    detail: false,
    restricted: true,
    updatedAt: s.updatedAt,
  };
}

export function serializeInspection(i: InspectionWithSections, withSections = true) {
  return {
    id: i.id,
    jobNo: i.jobNo ?? '',
    address: i.address ?? '',
    suburb: i.suburb ?? '',
    client: i.client ?? '',
    inspectorId: i.inspectorId,
    reviewerId: i.reviewerId,
    date: i.date.toISOString().slice(0, 10),
    createdAt: i.createdAt.toISOString(),
    submittedAt: i.submittedAt ? i.submittedAt.toISOString() : null,
    type: i.inspectionType,
    propertyType: i.propertyType,
    // Draft, submitted, in review or approved: from what has happened to it (shownStatus.ts), not only from the stored status.
    status: INS_STATUS_TO_WEB[shownStatus(i)],
    overallProgress: i.overallProgress,
    notes: i.notes,
    // The reviewer's own report headings (item 13): printed in place of the template's.
    sectionHeadings: storedHeadings(i.sectionHeadings),
    // Where this job's photos are saved (Egnyte folder named by job number) -- the report's "Click here" link.
    photoArchiveUrl: inspectionFolderUrl(i.jobNo, i.id, i.egnytePath),
    // Where the photos were placed in Egnyte and whether the office needs to look at it (null before any placement).
    egnyte: i.egnyteStatus
      ? { status: i.egnyteStatus, path: i.egnytePath ?? null, message: i.egnyteMessage ?? null, checkedAt: i.egnyteCheckedAt ? i.egnyteCheckedAt.toISOString() : null }
      : null,
    sections: withSections ? i.sections.map(serializeSection) : [],
    // Sent back to the inspector to be corrected (a draft again, with its reviewer kept); null otherwise.
    returned: i.returnedAt ? { at: i.returnedAt.toISOString(), byId: i.returnedById ?? null, reason: i.returnReason ?? '', revisions: storedRevisions(i.returnRevisions) } : null,
    returnCount: i.returnCount ?? 0,
    // Passed to another inspector with "Send to…" (holds it while it is a draft); null = with the inspector who did it.
    withInspectorId: i.withInspectorId ?? null,
    originalReviewerId: i.originalReviewerId ?? null,
    // Which copy of the draft this is (inspections/saveNumber.ts): the web editor saves on top of it, so it never overwrites newer work
    // saved on the inspector's phone. When and where it was last saved; when it was sent for review from the phone.
    saveNumber: i.saveNumber ?? 0,
    lastSavedAt: i.lastSavedAt ? i.lastSavedAt.toISOString() : null,
    submittedFromPhoneAt: i.submittedFromPhoneAt ? i.submittedFromPhoneAt.toISOString() : null,
    // Made by the office for its inspector, who has done nothing in it yet; null for any other.
    officeJob: officeJobOf(i),
    // Post-dilapidation made from an original report: the review page and the report fetch it from /web/inspections/:id/original-report.
    baselineReportId: i.baselineReportId ?? null,
    priorReport: priorReportOf(i),
    // True when the sections above are complete (see serializeInspectionSummary for the list form).
    detail: withSections,
    updatedAt: lastChange(i, withSections ? i.sections : []),
  };
}
