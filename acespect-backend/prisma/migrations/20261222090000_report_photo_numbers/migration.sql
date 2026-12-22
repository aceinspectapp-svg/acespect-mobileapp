-- The photo numbers a report printed (lib/reportPhotoNumbers.ts), for the "download all original photos" zip. Additive only.

-- CreateTable
CREATE TABLE "report_photo_numbers" (
    "id" TEXT NOT NULL,
    "inspectionId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "stamp" TEXT,
    "printed" JSONB NOT NULL,
    "unnumbered" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "report_photo_numbers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "report_photo_numbers_inspectionId_version_key" ON "report_photo_numbers"("inspectionId", "version");

-- AddForeignKey
ALTER TABLE "report_photo_numbers" ADD CONSTRAINT "report_photo_numbers_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "inspections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
