-- Post-dilapidation is started from "New inspection" on the Inspections page: the job number and property type of the inspection being
-- prepared are kept with its prior report until it is sent to an inspector. Additive; reports uploaded before have neither.
ALTER TABLE "baseline_reports" ADD COLUMN     "jobNo" TEXT,
ADD COLUMN     "propertyType" TEXT;
