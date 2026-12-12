-- Research discovery: abstracts, research interests and expert search.
-- Abstracts and interests stay owner-scoped. Other faculty can find an owner
-- only after that owner grants 'expert_search' (see research.js).

ALTER TABLE publications
  ADD COLUMN abstract text NOT NULL DEFAULT '' CHECK (char_length(abstract) <= 5000);

ALTER TABLE faculty_profiles
  ADD COLUMN research_interests text NOT NULL DEFAULT '' CHECK (char_length(research_interests) <= 1000);

ALTER TABLE data_access DROP CONSTRAINT IF EXISTS data_access_scope_check;
ALTER TABLE data_access ADD CONSTRAINT data_access_scope_check
  CHECK (scope IN (
    'mail_metadata', 'mail_content', 'ai_assistant', 'orcid_updates',
    'scholarly_discovery', 'cloud_record_ai', 'cloud_profile_ai', 'expert_search'
  ));

-- One profile vector per owner, built from interests and publication text.
-- bge-m3 produces 1024 dimensions. source_hash lets a save skip re-embedding
-- when nothing changed.
CREATE TABLE faculty_research_vectors (
  owner_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  source_hash text NOT NULL,
  model text NOT NULL,
  embedding vector(1024) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
