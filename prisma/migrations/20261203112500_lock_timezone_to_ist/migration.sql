-- AlterTable
ALTER TABLE "User" ALTER COLUMN "timezone" SET DEFAULT 'Asia/Kolkata';
ALTER TABLE "Organization" ALTER COLUMN "timezone" SET DEFAULT 'Asia/Kolkata';
ALTER TABLE "Cohort" ALTER COLUMN "timezone" SET DEFAULT 'Asia/Kolkata';
ALTER TABLE "Event" ALTER COLUMN "timezone" SET DEFAULT 'Asia/Kolkata';

-- Migrate existing records to IST
UPDATE "User" SET "timezone" = 'Asia/Kolkata' WHERE "timezone" <> 'Asia/Kolkata';
UPDATE "Organization" SET "timezone" = 'Asia/Kolkata' WHERE "timezone" <> 'Asia/Kolkata';
UPDATE "Cohort" SET "timezone" = 'Asia/Kolkata' WHERE "timezone" <> 'Asia/Kolkata';
UPDATE "Event" SET "timezone" = 'Asia/Kolkata' WHERE "timezone" <> 'Asia/Kolkata';

