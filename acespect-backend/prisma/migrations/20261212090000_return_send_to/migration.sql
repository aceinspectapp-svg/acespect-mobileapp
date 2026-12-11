-- Return / Send to...: an inspection can be passed to another inspector (who edits it and sends it back) or straight to another reviewer.
-- Adds two nullable columns to inspections and a trigger that remembers the first reviewer. No existing value is changed except filling
-- originalReviewerId from reviewerId.

-- AlterTable
ALTER TABLE "inspections" ADD COLUMN "withInspectorId" TEXT,
ADD COLUMN "originalReviewerId" TEXT;

-- CreateIndex
CREATE INDEX "inspections_withInspectorId_idx" ON "inspections"("withInspectorId");

-- Backfill: the reviewer an inspection has now is the earliest one we know of.
UPDATE "inspections" SET "originalReviewerId" = "reviewerId" WHERE "reviewerId" IS NOT NULL;

-- The first reviewer is kept however the reviewer is set (assign, take, transfer, send to): set once, never overwritten.
CREATE OR REPLACE FUNCTION "inspections_keep_original_reviewer"() RETURNS trigger AS $$
BEGIN
  IF NEW."originalReviewerId" IS NULL AND NEW."reviewerId" IS NOT NULL THEN
    NEW."originalReviewerId" := NEW."reviewerId";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "inspections_keep_original_reviewer"
BEFORE INSERT OR UPDATE OF "reviewerId" ON "inspections"
FOR EACH ROW EXECUTE FUNCTION "inspections_keep_original_reviewer"();
