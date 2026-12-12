-- Nightly ORCID sync also reports changes to records already imported from
-- ORCID. A 'changed' candidate points at the owner's publication; the owner
-- decides whether to update it. Nothing is overwritten automatically.
ALTER TABLE orcid_update_candidates DROP CONSTRAINT IF EXISTS orcid_update_candidates_status_check;
ALTER TABLE orcid_update_candidates ADD CONSTRAINT orcid_update_candidates_status_check
  CHECK (status IN ('pending','dismissed','added','changed'));
ALTER TABLE orcid_update_candidates
  ADD COLUMN publication_id uuid REFERENCES publications(id) ON DELETE CASCADE;
CREATE INDEX orcid_update_candidates_publication ON orcid_update_candidates(publication_id);
