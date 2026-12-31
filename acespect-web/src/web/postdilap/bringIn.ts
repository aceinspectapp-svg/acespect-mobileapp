import { api } from "../api";
import { listFinalVersions } from "../finalReports";
import type { User } from "../mockData";
import { getInspectionOriginal, postDilapApi, type NewJob, type OriginalSummary } from "../postDilapApi";
import { buildReportHeader, reportDateToday } from "../report";
import { priorFromApp } from "./fromApp";
import { shortDate } from "./wording";

/**
 * "New inspection", prior inspection "It was done in this app": reads that inspection the way its report prints it (fromApp.ts) and brings
 * it in as the prior report of `job`. The date of its report is the day the final version was uploaded; with none, the office types it in.
 */
export async function bringInInspection(inspectionId: string, job: NewJob, inspectorOf: (id: string) => User | undefined): Promise<OriginalSummary> {
  const inspection = await api.getInspection(inspectionId);
  const [earlier, final] = await Promise.all([
    inspection.baselineReportId ? getInspectionOriginal(inspectionId) : null,
    listFinalVersions(inspectionId).then((l) => l.versions.find((v) => v.current), () => undefined),
  ]);
  const header = buildReportHeader(inspection, inspectorOf(inspection.inspectorId));
  return postDilapApi.fromInspection(inspectionId, priorFromApp(inspection, header, earlier, final && shortDate(reportDateToday(new Date(final.uploadedAt)))), job);
}
