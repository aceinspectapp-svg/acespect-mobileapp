-- Return to inspector: a reviewer (or admin) can send a submitted inspection back to its inspector to be corrected.
-- Adds five columns to inspections only (all nullable or defaulted). No other table or column is changed.

-- AlterTable
ALTER TABLE "inspections" ADD COLUMN "returnedAt" TIMESTAMP(3),
ADD COLUMN "returnedById" TEXT,
ADD COLUMN "returnReason" TEXT,
ADD COLUMN "returnRevisions" JSONB,
ADD COLUMN "returnCount" INTEGER NOT NULL DEFAULT 0;
