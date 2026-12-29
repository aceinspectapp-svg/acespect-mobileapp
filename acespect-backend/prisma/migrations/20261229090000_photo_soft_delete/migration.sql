-- Soft delete for photos (manager feedback, item 11). Additive only: new nullable columns and an index; no row is changed.
ALTER TABLE "photos" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "photos" ADD COLUMN "deletedById" TEXT;
ALTER TABLE "photos" ADD COLUMN "deleteReason" TEXT;
ALTER TABLE "photos" ADD COLUMN "deletedInspectionId" TEXT;
ALTER TABLE "photos" ADD COLUMN "deletedSectionId" TEXT;
ALTER TABLE "photos" ADD COLUMN "storageKeyBeforeDelete" TEXT;
ALTER TABLE "photos" ADD COLUMN "deletionChangedAt" TIMESTAMP(3);

CREATE INDEX "photos_deletedInspectionId_idx" ON "photos"("deletedInspectionId");
