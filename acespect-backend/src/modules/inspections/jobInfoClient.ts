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
