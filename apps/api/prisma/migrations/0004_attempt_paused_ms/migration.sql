-- Paused time after an attempt started, so its duration leaves the pauses out (step 3.7).
ALTER TABLE "attempts" ADD COLUMN "paused_ms" INTEGER NOT NULL DEFAULT 0;
