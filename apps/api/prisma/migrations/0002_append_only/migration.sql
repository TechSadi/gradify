-- exam_versions and audit_logs are append-only (docs/ARCHITECTURE.md, Constraints that protect
-- grades). Rows may only be removed, or an audit row anonymised, in a transaction that opts in
-- with `set_config('app.purge', 'on', true)`: PrismaService.purge() does it for account deletion
-- and the clean-up of old history. This stops mistakes, not someone who can run any SQL.

CREATE FUNCTION purge_enabled() RETURNS boolean
LANGUAGE sql STABLE
AS $$ SELECT coalesce(current_setting('app.purge', true), '') = 'on' $$;

CREATE FUNCTION reject_removal() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF purge_enabled() THEN
    -- The return value is ignored for TRUNCATE.
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$;

CREATE FUNCTION reject_update() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$;

-- An audit row may lose who did it, never change in any other way.
CREATE FUNCTION audit_logs_allow_anonymise() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  personal CONSTANT text[] := ARRAY['actor_id', 'ip', 'user_agent'];
BEGIN
  IF purge_enabled()
    AND to_jsonb(NEW) - personal = to_jsonb(OLD) - personal
    AND (NEW.actor_id IS NULL OR NEW.actor_id IS NOT DISTINCT FROM OLD.actor_id)
    AND (NEW.ip IS NULL OR NEW.ip IS NOT DISTINCT FROM OLD.ip)
    AND (NEW.user_agent IS NULL OR NEW.user_agent IS NOT DISTINCT FROM OLD.user_agent)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$;

-- A published version never changes, not even during a purge.
CREATE TRIGGER exam_versions_no_update BEFORE UPDATE ON "exam_versions"
  FOR EACH ROW EXECUTE FUNCTION reject_update();
CREATE TRIGGER exam_versions_no_delete BEFORE DELETE ON "exam_versions"
  FOR EACH ROW EXECUTE FUNCTION reject_removal();
CREATE TRIGGER exam_versions_no_truncate BEFORE TRUNCATE ON "exam_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION reject_removal();

CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_allow_anonymise();
CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION reject_removal();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION reject_removal();
