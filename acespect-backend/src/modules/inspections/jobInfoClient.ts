import type { Prisma } from '@prisma/client';

/**
 * The client name of an inspection as its report prints it: the Job Information "Client name" when it has been answered, else the
 * inspection's own client. The same rule as the cover / first page (acespect-web report.ts, buildReportHeader: str(f.clientName,
 * inspection.client)), so the PDF and Word footers always print what the first page prints.
 */
export function reportClientNameFrom(jobInfoFields: unknown, inspectionClient: string | null | undefined): string {
  const v = (jobInfoFields as Record<string, unknown> | null | undefined)?.clientName;
  if (v === null || v === undefined) return inspectionClient ?? '';
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
}

/** The Job Information client name, when one is typed (blank says nothing: the inspection's client is then kept). */
export function typedClientName(jobInfoFields: unknown): string | null {
  const v = (jobInfoFields as Record<string, unknown> | null | undefined)?.clientName;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/**
 * Keeps the inspection's own client (lists, search, the dashboard) the same as the Job Information client name, after a save of that
 * section from the phone or the website. Nothing changes when the name is blank or already the same.
 */
export async function syncClientFromJobInfo(tx: Prisma.TransactionClient, inspectionId: string): Promise<void> {
  const jobInfo = await tx.section.findFirst({ where: { inspectionId, key: { startsWith: 'job-info' } }, select: { fields: true } });
  const typed = typedClientName(jobInfo?.fields);
  if (!typed) return;
  await tx.inspection.updateMany({ where: { id: inspectionId, NOT: { client: typed } }, data: { client: typed } });
}

/**
 * The same for the job number, address and inspection date of an inspection the office made (web/officeInspection.service.ts), after its
 * inspector saved Job Information on the website: what they put right there, or the date the office left for them, is what the lists and
 * the report show. (The phone sends these with every save. One started on the website keeps what was typed when it was started, whose
 * suburb is on its own.) An empty answer says nothing.
 */
export async function syncJobFromJobInfo(tx: Prisma.TransactionClient, inspectionId: string): Promise<void> {
  const jobInfo = await tx.section.findFirst({ where: { inspectionId, key: { startsWith: 'job-info' } }, select: { answers: true } });
  const answers = (jobInfo?.answers ?? {}) as Record<string, unknown>;
  const typed = (key: string) => (typeof answers[key] === 'string' ? (answers[key] as string).trim() : '');
  const day = typed('inspectionDate');
  const data = {
    ...(typed('jobNumber') ? { jobNo: typed('jobNumber') } : {}),
    ...(typed('inspectionAddress') ? { address: typed('inspectionAddress') } : {}),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) ? { date: new Date(day) } : {}),
  };
  if (Object.keys(data).length) await tx.inspection.update({ where: { id: inspectionId }, data });
}
