-- Adds the saved permission for profile data to use OpenRouter (see cloud-grant.js).
ALTER TABLE data_access DROP CONSTRAINT IF EXISTS data_access_scope_check;
ALTER TABLE data_access ADD CONSTRAINT data_access_scope_check
  CHECK (scope IN (
    'mail_metadata', 'mail_content', 'ai_assistant', 'orcid_updates',
    'scholarly_discovery', 'cloud_record_ai', 'cloud_profile_ai'
  ));
