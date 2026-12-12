// Saved owner permission for OpenRouter. 'cloud_ai' is the single switch in
// Data access: once granted, autofill, page imports, field mapping, document
// extraction and the assistant use the cloud first without asking again. The
// older narrower grants still count, so existing saved choices keep working.
export const CLOUD_AI_SCOPE = "cloud_ai";
export const CLOUD_PROFILE_SCOPE = "cloud_profile_ai";
export const CLOUD_RECORD_SCOPE = "cloud_record_ai";
export const CLOUD_SCOPES = [CLOUD_AI_SCOPE, CLOUD_PROFILE_SCOPE, CLOUD_RECORD_SCOPE];

async function hasGrant(pool, userId, scopes) {
  if (!pool || !userId) return false;
  const { rows } = await pool.query(
    "SELECT 1 FROM data_access WHERE owner_id=$1 AND scope=ANY($2::text[]) AND granted LIMIT 1",
    [userId, scopes],
  );
  return rows.length > 0;
}

// Academic profile data (autofill, page imports, field mapping, extraction).
export function hasCloudProfileGrant(pool, userId) {
  return hasGrant(pool, userId, [CLOUD_AI_SCOPE, CLOUD_PROFILE_SCOPE]);
}

// Read-only academic record tools and imported sources in the assistant.
export function hasCloudRecordGrant(pool, userId) {
  return hasGrant(pool, userId, [CLOUD_AI_SCOPE, CLOUD_RECORD_SCOPE]);
}
