// Saved owner permission for academic profile data (autofill, page imports and
// field mapping) to go to OpenRouter. Without it those jobs use the local model
// unless the owner ticks consent for one request.
export const CLOUD_PROFILE_SCOPE = "cloud_profile_ai";

export async function hasCloudProfileGrant(pool, userId) {
  if (!pool || !userId) return false;
  const { rows } = await pool.query(
    "SELECT granted FROM data_access WHERE owner_id=$1 AND scope=$2",
    [userId, CLOUD_PROFILE_SCOPE],
  );
  return rows[0]?.granted === true;
}
