-- Sync reliability: the phone sends a section's text before its photos, saying how many photos are still to come.
-- Adds one column with a default; no existing value changes (every existing section has all of its photos: 0).

-- AlterTable
ALTER TABLE "sections" ADD COLUMN "pendingPhotos" INTEGER NOT NULL DEFAULT 0;
