-- Import review (step 4.5): drafts become editable like builder questions, and the job keeps
-- the page sizes the review screen needs to place a draft's box on its page.
ALTER TABLE "import_drafts" ADD COLUMN "points" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "import_drafts" ADD COLUMN "explanation" TEXT;
ALTER TABLE "import_drafts" ADD COLUMN "match_rules" JSONB;
ALTER TABLE "import_drafts" ADD COLUMN "edited" BOOLEAN NOT NULL DEFAULT false;
-- Existing rows get the time of the migration; Prisma sets it from then on (@updatedAt).
ALTER TABLE "import_drafts" ADD COLUMN "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "import_drafts" ALTER COLUMN "updated_at" DROP DEFAULT;

ALTER TABLE "import_jobs" ADD COLUMN "page_sizes" JSONB;
