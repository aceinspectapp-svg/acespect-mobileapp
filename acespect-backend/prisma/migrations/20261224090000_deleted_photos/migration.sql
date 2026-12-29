-- Photos the office deletes from an inspection are kept apart, so they can be restored (modules/web/deletedPhotos.service.ts). Additive only.

-- CreateTable
CREATE TABLE "photo_deletions" (
    "id" TEXT NOT NULL,
    "inspectionId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "byId" TEXT,
    "folder" TEXT,
    "sections" JSONB NOT NULL DEFAULT '[]',
    "originals" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "photo_deletions_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "photos" ADD COLUMN "deletionId" TEXT;

-- CreateIndex
CREATE INDEX "photo_deletions_inspectionId_at_idx" ON "photo_deletions"("inspectionId", "at");

-- CreateIndex
CREATE INDEX "photos_editedFromId_idx" ON "photos"("editedFromId");

-- CreateIndex
CREATE INDEX "photos_deletionId_idx" ON "photos"("deletionId");

-- AddForeignKey
ALTER TABLE "photos" ADD CONSTRAINT "photos_deletionId_fkey" FOREIGN KEY ("deletionId") REFERENCES "photo_deletions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
