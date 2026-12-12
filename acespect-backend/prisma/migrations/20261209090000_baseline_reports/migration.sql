-- Post-Dilapidation: the original report a job is compared against, and the link from the job to it.
CREATE TABLE "baseline_reports" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'processing',
    "message" TEXT,
    "originalJobNo" TEXT,
    "originalDateText" TEXT,
    "originalDate" TIMESTAMP(3),
    "originalInspector" TEXT,
    "client" TEXT,
    "address" TEXT,
    "owner" TEXT,
    "pdfUrl" TEXT,
    "pdfName" TEXT,
    "sourceInspectionId" TEXT,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "sections" JSONB NOT NULL DEFAULT '[]',
    "pageCount" INTEGER NOT NULL DEFAULT 0,
    "photoCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "checkedById" TEXT,
    "checkedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "baseline_reports_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "baseline_reports_createdAt_idx" ON "baseline_reports"("createdAt");

ALTER TABLE "inspections" ADD COLUMN "baselineReportId" TEXT;
CREATE INDEX "inspections_baselineReportId_idx" ON "inspections"("baselineReportId");
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_baselineReportId_fkey" FOREIGN KEY ("baselineReportId") REFERENCES "baseline_reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;
