import { createReadStream, createWriteStream } from 'fs';
import { mkdir, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { pipeline } from 'stream/promises';
import { isProd } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { azureConfigured, deleteBlob, getBlob, putBlob, putBlobFile } from '../../lib/blobStorage';
import { ApiError } from '../../utils/ApiError';
import { planUpload, samePlan, type CurrentVersion, type UploadMode, type UploadPlan } from './finalReports.rules';

/** One version, with what it is now: the current final, superseded (history only), or expired (its file purged). */
export interface FinalVersionRow {
  id: string;
  inspectionId: string;
  versionNumber: number;
  blobPath: string;
  fileName: string;
  sizeBytes: number;
  contentType: string;
  note: string | null;
  uploadedAt: Date;
  replacedAt: Date | null;
  deletedAt: Date | null;
  supersededAt: Date | null;
  fileExpiredAt: Date | null;
  uploadedBy: { id: string; name: string | null; email: string };
}

/** The one version that may be downloaded: not replaced, deleted, superseded or expired. */
export const isCurrentFinal = (v: Pick<FinalVersionRow, 'replacedAt' | 'deletedAt' | 'supersededAt' | 'fileExpiredAt'>): boolean =>
  !v.replacedAt && !v.deletedAt && !v.supersededAt && !v.fileExpiredAt;

export interface NewVersion {
  id: string;
  inspectionId: string;
  blobPath: string;
  fileName: string;
  sizeBytes: number;
  contentType: string;
  note: string | null;
  uploadedById: string;
}

export interface InspectionInfo {
  jobNo: string | null;
  inspectionType: string | null;
  hasBaseline: boolean;
}

export interface CommitInput {
  plan: UploadPlan;
  mode: UploadMode | undefined;
  /** The current final's version number when the plan was made (0 = none). */
  seenLatest: number;
  row: NewVersion;
}

/** The database side, so a test can stand in for it. */
export interface FinalReportRepo {
  /** Throws 404 when the inspection does not exist, 403 when this reviewer may not open it (the same rule as the review page). */
  assertCanView(inspectionId: string, user: { id: string; role: string }): Promise<InspectionInfo>;
  /** The versions shown (neither replaced nor deleted: the current final and its history), newest first. */
  listListed(inspectionId: string): Promise<FinalVersionRow[]>;
  /** The highest version number this inspection has ever used (replaced and deleted rows included; 0 = none), so a number is never reused. */
  highestVersion(inspectionId: string): Promise<number>;
  /**
   * Soft delete (ADMIN): marks one listed version deleted (deletedAt / deletedById), under the same per-inspection lock as uploads. The row
   * and its file are kept. 404 when it is not a listed version. When it was the current final, the next newest listed version whose file still
   * exists becomes current again (its supersededAt cleared) -- `restored`; with none, `locked` is false (the inspection unlocks).
   */
  softDelete(inspectionId: string, versionId: string, actorId: string): Promise<{ deleted: FinalVersionRow; wasCurrent: boolean; restored: FinalVersionRow | null; locked: boolean }>;
  /** Any version of this inspection (whatever its state), or null. */
  findVersion(inspectionId: string, versionId: string): Promise<FinalVersionRow | null>;
  /**
   * Saves the upload as planned, under a lock per inspection. The plan is worked out again inside the lock; if it is not the one the file was
   * stored for (someone else uploaded in the meantime) nothing is saved and VERSIONS_CHANGED is thrown. "new" marks the previous current final
   * superseded (supersededAt); "replace" marks it replaced (replacedAt / replacedById / replacedByUploadId). No other row is touched.
   */
  commit(input: CommitInput): Promise<{ saved: FinalVersionRow; replaced: FinalVersionRow | null; superseded: FinalVersionRow | null; wasLocked: boolean }>;
}

/** Where the files are kept, so a test can stand in for it. */
export interface FinalReportStore {
  put(path: string, filePath: string, contentType: string): Promise<void>;
  /** A version's cached PDF (made from its .docx on the first view; finalReports.pdf.ts). */
  putBytes(path: string, bytes: Buffer, contentType: string): Promise<void>;
  get(path: string): Promise<{ stream: NodeJS.ReadableStream; length: number } | null>;
  /** Only for a file stored for an upload that was then not saved (never for a saved or replaced version). */
  discard(path: string): Promise<void>;
  /** Purge: the file of a version past its retention period (finalReports.purge.ts). Never the current final. */
  remove(path: string): Promise<void>;
}

/** Listed = neither replaced nor deleted (shown in the list: the current final and its history). */
export const LISTED = { replacedAt: null, deletedAt: null } as const;
/** The current final: listed, not superseded, file not purged. At most one per inspection. */
export const CURRENT = { ...LISTED, supersededAt: null, fileExpiredAt: null } as const;

export const versionSelect = {
  id: true, inspectionId: true, versionNumber: true, blobPath: true, fileName: true, sizeBytes: true, contentType: true, note: true,
  uploadedAt: true, replacedAt: true, deletedAt: true, supersededAt: true, fileExpiredAt: true, uploadedBy: { select: { id: true, name: true, email: true } },
} as const;
const select = versionSelect;

const changed = () => new ApiError(409, 'The versions changed while you were uploading. Reload the list and upload again.', 'VERSIONS_CHANGED');

export function prismaRepo(assertCanViewInspection: (id: string, user: { id: string; role: string }) => Promise<void>): FinalReportRepo {
  return {
    async assertCanView(inspectionId, user) {
      await assertCanViewInspection(inspectionId, user);
      const row = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { jobNo: true, inspectionType: true, baselineInspectionId: true } });
      if (!row) throw ApiError.notFound('Inspection not found');
      return { jobNo: row.jobNo, inspectionType: row.inspectionType, hasBaseline: !!row.baselineInspectionId };
    },
    listListed: (inspectionId) =>
      prisma.reportFinalVersion.findMany({ where: { inspectionId, ...LISTED }, orderBy: { versionNumber: 'desc' }, select }),
    highestVersion: async (inspectionId) =>
      (await prisma.reportFinalVersion.aggregate({ where: { inspectionId }, _max: { versionNumber: true } }))._max.versionNumber ?? 0,
    findVersion: (inspectionId, versionId) =>
      prisma.reportFinalVersion.findFirst({ where: { id: versionId, inspectionId }, select }),
    softDelete: (inspectionId, versionId, actorId) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'final-report:' + inspectionId}))`;
        const before = await tx.reportFinalVersion.findFirst({ where: { id: versionId, inspectionId, ...LISTED }, select });
        if (!before) throw ApiError.notFound('That version was not found');
        const wasCurrent = isCurrentFinal(before);
        await tx.reportFinalVersion.update({ where: { id: versionId }, data: { deletedAt: new Date(), deletedById: actorId } });
        const deleted = (await tx.reportFinalVersion.findUnique({ where: { id: versionId }, select }))!;
        let restored: FinalVersionRow | null = null;
        if (wasCurrent) {
          // The next newest listed version whose file still exists becomes the current final again (an expired one never can).
          const next = await tx.reportFinalVersion.findFirst({
            where: { inspectionId, ...LISTED, fileExpiredAt: null, versionNumber: { lt: deleted.versionNumber } },
            orderBy: { versionNumber: 'desc' },
            select: { id: true },
          });
          if (next) restored = await tx.reportFinalVersion.update({ where: { id: next.id }, data: { supersededAt: null }, select });
        }
        const locked = (await tx.reportFinalVersion.count({ where: { inspectionId, ...CURRENT } })) > 0;
        return { deleted, wasCurrent, restored, locked };
      }),
    commit: ({ plan, mode, seenLatest, row }) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'final-report:' + row.inspectionId}))`;
        const current: CurrentVersion[] = await tx.reportFinalVersion.findMany({ where: { inspectionId: row.inspectionId, ...CURRENT }, select: { id: true, versionNumber: true } });
        const highest = (await tx.reportFinalVersion.aggregate({ where: { inspectionId: row.inspectionId }, _max: { versionNumber: true } }))._max.versionNumber ?? 0;
        if (!samePlan(plan, planUpload(current, mode, seenLatest, highest))) throw changed();
        let replaced: FinalVersionRow | null = null;
        let superseded: FinalVersionRow | null = null;
        const previous = current[0];
        if (plan.kind === 'replace') {
          // Only the current final, and only if it still is (the update matches nothing otherwise).
          const marked = await tx.reportFinalVersion.updateMany({
            where: { id: plan.replaces.id, inspectionId: row.inspectionId, ...CURRENT },
            data: { replacedAt: new Date(), replacedById: row.uploadedById, replacedByUploadId: row.id },
          });
          if (marked.count !== 1) throw changed();
          replaced = await tx.reportFinalVersion.findUnique({ where: { id: plan.replaces.id }, select });
        } else if (previous) {
          // "Yes": the previous current final becomes history (downloadable no more; its file is purged after the retention period).
          const marked = await tx.reportFinalVersion.updateMany({ where: { id: previous.id, inspectionId: row.inspectionId, ...CURRENT }, data: { supersededAt: new Date() } });
          if (marked.count !== 1) throw changed();
          superseded = await tx.reportFinalVersion.findUnique({ where: { id: previous.id }, select });
        }
        const saved = await tx.reportFinalVersion.create({ data: { ...row, versionNumber: plan.versionNumber }, select });
        return { saved, replaced, superseded, wasLocked: current.length > 0 };
      }),
  };
}

/**
 * The private Azure container (lib/blobStorage.ts, managed identity; nothing public, no SAS, no shared key). Files are only ever read back
 * through the API. Local development without Azure keeps them in a folder on this machine instead; production without Azure refuses.
 */
export function defaultStore(): FinalReportStore {
  if (azureConfigured()) {
    return {
      put: (path, filePath, contentType) => putBlobFile(path, filePath, contentType),
      putBytes: (path, bytes, contentType) => putBlob(path, bytes, contentType),
      get: async (path) => {
        const b = await getBlob(path);
        return b ? { stream: b.stream, length: b.length } : null;
      },
      discard: (path) => deleteBlob(path),
      remove: (path) => deleteBlob(path),
    };
  }
  const root = join(tmpdir(), 'acespect-final-reports');
  const local = (path: string) => join(root, path.replace(/\.\./g, ''));
  const unavailable = () => new ApiError(503, 'File storage is not configured, so final reports cannot be stored.', 'STORAGE_UNAVAILABLE');
  return {
    put: async (path, filePath) => {
      if (isProd) throw unavailable();
      await mkdir(dirname(local(path)), { recursive: true });
      await pipeline(createReadStream(filePath), createWriteStream(local(path)));
    },
    putBytes: async (path, bytes) => {
      if (isProd) throw unavailable();
      await mkdir(dirname(local(path)), { recursive: true });
      await writeFile(local(path), bytes);
    },
    get: async (path) => {
      if (isProd) throw unavailable();
      const s = await stat(local(path)).catch(() => null);
      return s ? { stream: createReadStream(local(path)), length: s.size } : null;
    },
    discard: async () => undefined,
    remove: async (path) => {
      if (isProd) throw unavailable();
      await rm(local(path), { force: true });
    },
  };
}
