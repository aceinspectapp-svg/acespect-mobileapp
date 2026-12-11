-- Keep the review on resubmit: a section the inspector did not change keeps its review; a changed or new one is marked with the round.
-- Adds three nullable columns to sections and one new table, inspection_history. No existing column or row is changed.

-- AlterTable
ALTER TABLE "sections" ADD COLUMN "changedInRound" INTEGER,
ADD COLUMN "changedById" TEXT,
ADD COLUMN "previousReview" JSONB;

-- CreateTable
CREATE TABLE "inspection_history" (
    "id" TEXT NOT NULL,
    "inspectionId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT,
    "toUserId" TEXT,
    "reason" TEXT,
    "changes" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inspection_history_inspectionId_createdAt_idx" ON "inspection_history"("inspectionId", "createdAt");

-- AddForeignKey
ALTER TABLE "inspection_history" ADD CONSTRAINT "inspection_history_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "inspections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: the inspections that are with their inspector right now get the return that sent them there, so their round has a start.
INSERT INTO "inspection_history" ("id", "inspectionId", "round", "kind", "actorId", "reason", "createdAt")
SELECT gen_random_uuid()::text, "id", "returnCount", 'RETURNED', "returnedById", "returnReason", "returnedAt"
FROM "inspections" WHERE "returnedAt" IS NOT NULL;
