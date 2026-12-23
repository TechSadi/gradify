-- The import runner (step 4.4): the done line's page lists, and the one retry of a failed job.
ALTER TABLE "import_jobs" ADD COLUMN "scanned_pages" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "import_jobs" ADD COLUMN "skipped_pages" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "import_jobs" ADD COLUMN "retried_at" TIMESTAMPTZ(3);
