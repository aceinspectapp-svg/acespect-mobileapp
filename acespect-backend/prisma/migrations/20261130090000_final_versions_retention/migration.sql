-- Final Report Versions retention: only the current final can be downloaded; older files are purged after FINAL_REPORT_RETENTION_DAYS.
-- Adds two nullable columns to report_final_versions only, then back-fills supersededAt. No other table or column is changed.

-- AlterTable
ALTER TABLE "report_final_versions" ADD COLUMN "supersededAt" TIMESTAMP(3),
ADD COLUMN "fileExpiredAt" TIMESTAMP(3);

-- Back-fill: a listed version (not replaced, not deleted) that already has a newer listed version is not the current final. It stopped being
-- current when the next newer listed version was uploaded.
UPDATE "report_final_versions" AS v
SET "supersededAt" = (
  SELECT n."uploadedAt" FROM "report_final_versions" AS n
  WHERE n."inspectionId" = v."inspectionId" AND n."replacedAt" IS NULL AND n."deletedAt" IS NULL AND n."versionNumber" > v."versionNumber"
  ORDER BY n."versionNumber" ASC
  LIMIT 1
)
WHERE v."replacedAt" IS NULL AND v."deletedAt" IS NULL AND v."supersededAt" IS NULL
  AND EXISTS (
    SELECT 1 FROM "report_final_versions" AS n
    WHERE n."inspectionId" = v."inspectionId" AND n."replacedAt" IS NULL AND n."deletedAt" IS NULL AND n."versionNumber" > v."versionNumber"
  );
