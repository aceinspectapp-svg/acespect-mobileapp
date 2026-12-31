-- Additive only: an inspection the office made for an inspector ("New inspection"): who made it, and when its inspector first opened it.
ALTER TABLE "inspections" ADD COLUMN "preparedById" TEXT;
ALTER TABLE "inspections" ADD COLUMN "openedAt" TIMESTAMP(3);
