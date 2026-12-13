-- "Last changed 3 months ago" in Settings: when the password was last set (step 1.7).
ALTER TABLE "users" ADD COLUMN "password_changed_at" TIMESTAMPTZ(3);

-- Accounts made before this column: the best guess is when they signed up.
UPDATE "users" SET "password_changed_at" = "created_at" WHERE "password_hash" IS NOT NULL;
