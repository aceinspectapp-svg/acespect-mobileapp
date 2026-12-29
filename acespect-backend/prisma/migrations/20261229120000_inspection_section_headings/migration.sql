-- Item 13: the reviewer's own report headings per inspection (additive; null = the template's headings).
ALTER TABLE "inspections" ADD COLUMN "sectionHeadings" JSONB;
