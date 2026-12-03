-- A professor explicitly opts in before the server searches public scholarly
-- metadata by their name, ORCID, or selected OpenAlex author ID.
ALTER TABLE data_access DROP CONSTRAINT data_access_scope_check;
ALTER TABLE data_access ADD CONSTRAINT data_access_scope_check
  CHECK (scope IN (
    'mail_metadata', 'mail_content', 'ai_assistant', 'orcid_updates',
    'scholarly_discovery', 'cloud_record_ai'
  ));
