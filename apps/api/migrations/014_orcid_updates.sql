-- Adds the consent for reading public ORCID works (see src/updates.js).
ALTER TABLE data_access DROP CONSTRAINT data_access_scope_check;
ALTER TABLE data_access ADD CONSTRAINT data_access_scope_check
  CHECK (scope IN ('mail_metadata','mail_content','ai_assistant','orcid_updates'));
