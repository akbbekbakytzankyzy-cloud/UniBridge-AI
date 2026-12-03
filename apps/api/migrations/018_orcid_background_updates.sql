-- Public ORCID works are suggestions, not verified publications. Each row is
-- owned by one account and remains separate from the publications table.
CREATE TABLE orcid_update_candidates (
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  orcid text NOT NULL,
  put_code bigint NOT NULL CHECK (put_code > 0),
  title text NOT NULL,
  year integer,
  doi text,
  venue text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','dismissed','added')),
  discovered_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, orcid, put_code)
);
CREATE INDEX orcid_update_candidates_owner_status ON orcid_update_candidates(owner_id, status, discovered_at DESC);

CREATE TABLE orcid_poll_state (
  owner_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  orcid text NOT NULL,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  last_checked_at timestamptz,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  total_works integer,
  truncated boolean NOT NULL DEFAULT false
);
CREATE INDEX orcid_poll_state_due ON orcid_poll_state(next_check_at);

-- Revoke removes pending suggestions immediately, even if a worker was in
-- flight. The feed still checks the current grant on every read.
CREATE FUNCTION clear_orcid_updates_on_revoke() RETURNS trigger AS $$
BEGIN
  IF NEW.scope = 'orcid_updates' AND NOT NEW.granted THEN
    DELETE FROM orcid_update_candidates WHERE owner_id = NEW.owner_id;
    DELETE FROM orcid_poll_state WHERE owner_id = NEW.owner_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER orcid_updates_revoke AFTER UPDATE OF granted ON data_access
  FOR EACH ROW EXECUTE FUNCTION clear_orcid_updates_on_revoke();

-- A changed ORCID identity must not retain candidates found under the old ID.
CREATE FUNCTION clear_orcid_updates_on_profile_change() RETURNS trigger AS $$
BEGIN
  IF (OLD.details->>'orcid') IS DISTINCT FROM (NEW.details->>'orcid') THEN
    DELETE FROM orcid_update_candidates WHERE owner_id = NEW.user_id;
    DELETE FROM orcid_poll_state WHERE owner_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER orcid_updates_profile_change AFTER UPDATE OF details ON faculty_profiles
  FOR EACH ROW EXECUTE FUNCTION clear_orcid_updates_on_profile_change();
