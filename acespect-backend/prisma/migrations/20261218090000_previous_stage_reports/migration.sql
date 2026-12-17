-- Previous stage details (Construction Stage): the final report of the previous stage the office uploads for the next stage's
-- inspection, what was read from it, and the client's issues. A new table only; nothing existing changes.
CREATE TABLE "previous_stage_reports" (
    "id" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'processing',
    "message" TEXT,
    "fileUrl" TEXT,
    "fileName" TEXT,
    "fileType" TEXT,
    "source" JSONB NOT NULL DEFAULT '{}',
    "defects" JSONB NOT NULL DEFAULT '[]',
    "notes" JSONB NOT NULL DEFAULT '[]',
    "clientText" TEXT NOT NULL DEFAULT '',
    "clientIssues" JSONB NOT NULL DEFAULT '[]',
    "readInfo" JSONB NOT NULL DEFAULT '{}',
    "photoCount" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "linkedInspectionId" TEXT,
    "linkedInspectorId" TEXT,
    "linkedAt" TIMESTAMP(3),
    "declinedBy" JSONB NOT NULL DEFAULT '[]',
    "createdById" TEXT,
    "checkedById" TEXT,
    "checkedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "previous_stage_reports_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "previous_stage_reports_linkedInspectionId_key" ON "previous_stage_reports"("linkedInspectionId");
CREATE INDEX "previous_stage_reports_target_status_idx" ON "previous_stage_reports"("target", "status");
CREATE INDEX "previous_stage_reports_createdAt_idx" ON "previous_stage_reports"("createdAt");
