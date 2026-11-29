-- Houspect access: which accounts may use the Houspect app. A QC-only person (added in QC) goes straight to QC on the phone.
-- New accounts get it unless they are added in QC (qc.people.service sets false).
ALTER TABLE "users" ADD COLUMN "houspectAccess" BOOLEAN NOT NULL DEFAULT true;

-- Existing accounts. Admins, reviewers and inspectors keep it (the default), except:
-- 1. QC client people and contractor / trade people (they sign in as CLIENT or FIELD_USER) never had Houspect work.
UPDATE "users" SET "houspectAccess" = false WHERE "role" IN ('CLIENT', 'FIELD_USER');

-- 2. An inspector whose only QC role is Private Inspector, who has never done a Houspect inspection and who was not added through
--    Admin -> Users (createdById) was added through QC.
--    src/scripts/list-houspect-access.ts lists these accounts so an administrator can switch any real Houspect inspector back on.
UPDATE "users" u SET "houspectAccess" = false
WHERE u."role" = 'INSPECTOR'
  AND u."createdById" IS NULL
  AND EXISTS (SELECT 1 FROM "qc_memberships" m WHERE m."userId" = u."id")
  AND NOT EXISTS (SELECT 1 FROM "qc_memberships" m WHERE m."userId" = u."id" AND m."role" <> 'PRIVATE_INSPECTOR')
  AND NOT EXISTS (SELECT 1 FROM "inspections" i WHERE i."inspectorId" = u."id");
