-- Additive only: "use this job number again" (modules/jobNumbers): who asked, for which job, and which admin approved or declined it.
CREATE TABLE "job_number_requests" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "jobNo" TEXT NOT NULL,
    "numberKey" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "job" JSONB,
    "inspectionId" TEXT,
    "baselineReportId" TEXT,
    "askedById" TEXT NOT NULL,
    "askedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "note" TEXT NOT NULL DEFAULT '',
    "seenAt" TIMESTAMP(3),

    CONSTRAINT "job_number_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "job_number_requests_status_askedAt_idx" ON "job_number_requests"("status", "askedAt");
CREATE INDEX "job_number_requests_askedById_idx" ON "job_number_requests"("askedById");
CREATE INDEX "job_number_requests_inspectionId_idx" ON "job_number_requests"("inspectionId");
CREATE INDEX "job_number_requests_baselineReportId_idx" ON "job_number_requests"("baselineReportId");

ALTER TABLE "job_number_requests" ADD CONSTRAINT "job_number_requests_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "inspections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "job_number_requests" ADD CONSTRAINT "job_number_requests_baselineReportId_fkey" FOREIGN KEY ("baselineReportId") REFERENCES "baseline_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;
