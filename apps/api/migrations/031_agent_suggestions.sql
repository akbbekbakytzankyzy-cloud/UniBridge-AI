-- Nightly assistant check: OpenAlex works by the owner's ORCID iD only (the name
-- is never sent). Works are suggestions; the owner adds each one explicitly.
ALTER TABLE data_access DROP CONSTRAINT IF EXISTS data_access_scope_check;
ALTER TABLE data_access ADD CONSTRAINT data_access_scope_check
  CHECK (scope IN (
    'mail_metadata', 'mail_content', 'ai_assistant', 'orcid_updates',
    'scholarly_discovery', 'cloud_record_ai', 'cloud_profile_ai', 'expert_search',
    'cloud_ai', 'agent_discovery'
  ));

CREATE TABLE agent_suggestions (
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  external_id text NOT NULL CHECK (external_id ~ '^W[0-9]+$'),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 500),
  year integer CHECK (year BETWEEN 1800 AND 2200),
  doi text,
  venue text NOT NULL DEFAULT '' CHECK (char_length(venue) <= 300),
  authors text NOT NULL DEFAULT '' CHECK (char_length(authors) <= 2000),
  source_url text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','dismissed','added')),
  discovered_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, external_id)
);
CREATE INDEX agent_suggestions_owner_status ON agent_suggestions(owner_id, status, discovered_at DESC);

CREATE TABLE agent_poll_state (
  owner_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  last_checked_at timestamptz,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0)
);
CREATE INDEX agent_poll_state_due ON agent_poll_state(next_check_at);
