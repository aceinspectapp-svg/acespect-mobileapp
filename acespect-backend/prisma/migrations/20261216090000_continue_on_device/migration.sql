-- Additive only: one phone session per inspector (behind SINGLE_MOBILE_SESSION), and a save number on inspections.
ALTER TABLE "users" ADD COLUMN "mobileSessionId" TEXT;
ALTER TABLE "users" ADD COLUMN "mobileDevice" TEXT;
ALTER TABLE "users" ADD COLUMN "mobileSignedInAt" TIMESTAMP(3);

ALTER TABLE "refresh_tokens" ADD COLUMN "clientType" TEXT;
ALTER TABLE "refresh_tokens" ADD COLUMN "sessionId" TEXT;

ALTER TABLE "inspections" ADD COLUMN "saveNumber" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "inspections" ADD COLUMN "lastSavedById" TEXT;
ALTER TABLE "inspections" ADD COLUMN "lastSavedAt" TIMESTAMP(3);
ALTER TABLE "inspections" ADD COLUMN "lastSavedDevice" TEXT;
ALTER TABLE "inspections" ADD COLUMN "submittedFromPhoneAt" TIMESTAMP(3);

-- Existing inspections the phone submitted: when, from the audit log (the latest phone submit).
UPDATE "inspections" i SET "submittedFromPhoneAt" = s.at
FROM (
  SELECT "inspectionId", MAX("occurredAt") AS at FROM "audit_events"
  WHERE "action" = 'inspection.submit' AND "category" = 'mobile' AND "inspectionId" IS NOT NULL
  GROUP BY "inspectionId"
) s
WHERE i."id" = s."inspectionId" AND i."submittedFromPhoneAt" IS NULL;
