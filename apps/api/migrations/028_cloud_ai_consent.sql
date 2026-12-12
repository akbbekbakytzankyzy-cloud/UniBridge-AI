-- One saved permission for every OpenRouter use (see cloud-grant.js). The older
-- cloud_profile_ai and cloud_record_ai grants keep working and are switched off
-- together with this one.
ALTER TABLE data_access DROP CONSTRAINT IF EXISTS data_access_scope_check;
ALTER TABLE data_access ADD CONSTRAINT data_access_scope_check
  CHECK (scope IN (
    'mail_metadata', 'mail_content', 'ai_assistant', 'orcid_updates',
    'scholarly_discovery', 'cloud_record_ai', 'cloud_profile_ai', 'expert_search',
    'cloud_ai'
  ));
