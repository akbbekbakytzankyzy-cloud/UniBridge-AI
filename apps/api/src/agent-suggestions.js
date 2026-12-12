import { ORCID_ID, doiKey, titleKey } from "./orcid-public.js";
import { discoverOpenAlex } from "./scholarly-discovery.js";

// Nightly assistant check. It asks OpenAlex only for works linked to the
// owner's ORCID iD (the name is never sent) and stores them as suggestions.
// Nothing becomes a publication until the owner adds that suggestion.
export const AGENT_SCOPE = "agent_discovery";
const CHECK_INTERVAL_MINUTES = 24 * 60;
const MAX_NEW_PER_CHECK = 25;
const MAX_SHOWN = 50;
const STALE_DAYS = 90;
const WORK_ID = /^W\d+$/;

async function currentOrcid(pool, ownerId) {
  const { rows } = await pool.query(
    `SELECT p.details->>'orcid' AS orcid FROM faculty_profiles p
     JOIN users u ON u.id=p.user_id AND u.role='teacher'
     JOIN data_access a ON a.owner_id=p.user_id AND a.scope=$2 AND a.granted
     WHERE p.user_id=$1`,
    [ownerId, AGENT_SCOPE],
  );
  const orcid = rows[0]?.orcid || "";
  return ORCID_ID.test(orcid) ? orcid : null;
}

// One OpenAlex request for one owner. Errors keep earlier suggestions and retry
// with a growing delay; no upstream error text is stored.
export async function checkAgentOwner(pool, ownerId, { fetcher = fetch } = {}) {
  const orcid = await currentOrcid(pool, ownerId);
  if (!orcid) return { status: "skipped" };
  await pool.query("INSERT INTO agent_poll_state(owner_id) VALUES($1) ON CONFLICT DO NOTHING", [ownerId]);

  let found;
  try {
    found = await discoverOpenAlex({ searchBy: "orcid", value: orcid }, fetcher);
  } catch {
    await pool.query(
      `UPDATE agent_poll_state SET failed_attempts=LEAST(failed_attempts+1,6),
         next_check_at=now()+(LEAST(360,15*POWER(2,LEAST(failed_attempts,5)))::int * interval '1 minute')
       WHERE owner_id=$1`,
      [ownerId],
    );
    return { status: "unavailable" };
  }

  // Works the owner already has, by DOI or by title, are not suggested again.
  const { rows: known } = await pool.query("SELECT doi,title FROM publications WHERE owner_id=$1", [ownerId]);
  const knownDoi = new Set(known.map((row) => doiKey(row.doi)).filter(Boolean));
  const knownTitle = new Set(known.map((row) => titleKey(row.title)).filter(Boolean));
  const fresh = [];
  for (const work of found.publications) {
    const doi = doiKey(work.doi);
    if ((doi && knownDoi.has(doi)) || knownTitle.has(titleKey(work.title))) continue;
    fresh.push({
      external_id: work.id,
      title: work.title.slice(0, 500),
      year: work.year,
      doi: doi || null,
      venue: (work.venue || "").slice(0, 300),
      authors: (work.authors || "").slice(0, 2000),
      source_url: work.source_url,
    });
    if (fresh.length >= MAX_NEW_PER_CHECK) break;
  }
  if (fresh.length) {
    // Dismissed suggestions stay dismissed: the upsert only touches pending rows.
    // The consent and ORCID are checked again inside the write.
    await pool.query(
      `INSERT INTO agent_suggestions(owner_id,external_id,title,year,doi,venue,authors,source_url)
       SELECT $1,w.external_id,w.title,w.year,w.doi,w.venue,w.authors,w.source_url
       FROM jsonb_to_recordset($3::jsonb) AS w(external_id text,title text,year integer,doi text,venue text,authors text,source_url text)
       WHERE EXISTS (
         SELECT 1 FROM faculty_profiles p JOIN data_access a
           ON a.owner_id=p.user_id AND a.scope=$4 AND a.granted
         WHERE p.user_id=$1 AND p.details->>'orcid'=$2
       )
       ON CONFLICT(owner_id,external_id) DO UPDATE SET last_seen_at=now()
       WHERE agent_suggestions.status='pending'`,
      [ownerId, orcid, JSON.stringify(fresh), AGENT_SCOPE],
    );
  }
  await pool.query(
    `UPDATE agent_poll_state SET last_checked_at=now(),
       next_check_at=now()+($2::int * interval '1 minute'), failed_attempts=0
     WHERE owner_id=$1 AND EXISTS (
       SELECT 1 FROM data_access WHERE owner_id=$1 AND scope=$3 AND granted
     )`,
    [ownerId, CHECK_INTERVAL_MINUTES, AGENT_SCOPE],
  );
  return { status: "ok", suggested: fresh.length };
}

// Claims a bounded batch of due owners. Revoked consent removes pending work.
export async function checkAgentBatch(pool, { fetcher = fetch, limit = 10, pauseMs = 0 } = {}) {
  const batchLimit = Math.max(1, Math.min(50, Number(limit) || 10));
  await pool.query(
    `DELETE FROM agent_suggestions s WHERE s.status='pending' AND NOT EXISTS (
       SELECT 1 FROM data_access a WHERE a.owner_id=s.owner_id AND a.scope=$1 AND a.granted)`,
    [AGENT_SCOPE],
  );
  await pool.query(
    `DELETE FROM agent_poll_state s WHERE NOT EXISTS (
       SELECT 1 FROM data_access a WHERE a.owner_id=s.owner_id AND a.scope=$1 AND a.granted)`,
    [AGENT_SCOPE],
  );
  await pool.query(
    `DELETE FROM agent_suggestions WHERE status='pending' AND last_seen_at < now() - ($1::int * interval '1 day')`,
    [STALE_DAYS],
  );
  await pool.query(
    `INSERT INTO agent_poll_state(owner_id)
     SELECT p.user_id FROM faculty_profiles p
     JOIN users u ON u.id=p.user_id AND u.role='teacher'
     JOIN data_access a ON a.owner_id=p.user_id AND a.scope=$1 AND a.granted
     WHERE p.details->>'orcid' ~ '^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$'
     ON CONFLICT(owner_id) DO NOTHING`,
    [AGENT_SCOPE],
  );
  const { rows: claimed } = await pool.query(
    `UPDATE agent_poll_state s SET next_check_at=now()+interval '15 minutes'
     WHERE s.owner_id IN (
       SELECT d.owner_id FROM agent_poll_state d WHERE d.next_check_at<=now()
       ORDER BY d.next_check_at,d.owner_id LIMIT $1 FOR UPDATE SKIP LOCKED
     ) RETURNING s.owner_id`,
    [batchLimit],
  );
  const results = [];
  for (const row of claimed) {
    try {
      results.push(await checkAgentOwner(pool, row.owner_id, { fetcher }));
    } catch {
      // One owner's failure must not block the others; the 15-minute claim expires.
      results.push({ status: "unavailable" });
    }
    if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  return results;
}

export async function readAgentSuggestions(pool, ownerId) {
  const { rows } = await pool.query(
    `SELECT s.external_id,s.title,s.year,s.doi,s.venue,s.authors,s.source_url,s.discovered_at
     FROM agent_suggestions s
     WHERE s.owner_id=$1 AND s.status='pending'
       AND EXISTS (SELECT 1 FROM data_access a WHERE a.owner_id=$1 AND a.scope=$2 AND a.granted)
       AND NOT EXISTS (
         SELECT 1 FROM publications p WHERE p.owner_id=$1
           AND (lower(btrim(p.title))=lower(btrim(s.title))
             OR (s.doi IS NOT NULL AND lower(btrim(p.doi))=lower(btrim(s.doi))))
       )
     ORDER BY s.discovered_at DESC, s.external_id LIMIT $3`,
    [ownerId, AGENT_SCOPE, MAX_SHOWN],
  );
  return rows;
}

export async function dismissAgentSuggestion(pool, ownerId, externalId) {
  if (!WORK_ID.test(externalId)) return false;
  const { rows } = await pool.query(
    "UPDATE agent_suggestions SET status='dismissed' WHERE owner_id=$1 AND external_id=$2 AND status='pending' RETURNING 1",
    [ownerId, externalId],
  );
  return rows.length > 0;
}

// Adds one suggestion as an unverified publication. Returns "added", "not_found"
// or "duplicate" (the owner already has the DOI or the external record).
export async function addAgentSuggestion(pool, ownerId, externalId) {
  if (!WORK_ID.test(externalId)) return "not_found";
  const { rows: [work] } = await pool.query(
    `SELECT s.title,s.year,s.doi,s.venue,s.authors,s.source_url FROM agent_suggestions s
     WHERE s.owner_id=$1 AND s.external_id=$2 AND s.status='pending'
       AND EXISTS (SELECT 1 FROM data_access a WHERE a.owner_id=$1 AND a.scope=$3 AND a.granted)`,
    [ownerId, externalId, AGENT_SCOPE],
  );
  if (!work) return "not_found";
  try {
    await pool.query(
      `INSERT INTO publications(owner_id,title,year,doi,venue,authors,source,external_id,source_url,imported_at)
       VALUES($1,$2,$3,$4,$5,$6,'openalex',$7,$8,now())`,
      [ownerId, work.title, work.year, work.doi, work.venue, work.authors, externalId, work.source_url],
    );
  } catch (error) {
    if (error.code !== "23505") throw error;
    await pool.query("UPDATE agent_suggestions SET status='added' WHERE owner_id=$1 AND external_id=$2", [ownerId, externalId]);
    return "duplicate";
  }
  await pool.query("UPDATE agent_suggestions SET status='added' WHERE owner_id=$1 AND external_id=$2", [ownerId, externalId]);
  return "added";
}
