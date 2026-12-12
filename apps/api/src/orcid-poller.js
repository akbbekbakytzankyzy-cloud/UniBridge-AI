import { fetchPublicOrcidWorks, ORCID_ID, doiKey, titleKey } from "./orcid-public.js";

// Nightly sync: each owner is checked about once a day. Failed checks retry
// sooner (see the failed_attempts backoff below).
const CHECK_INTERVAL_MINUTES = 24 * 60;
const MAX_CANDIDATES = 30;

async function currentOrcid(pool, ownerId) {
  const { rows } = await pool.query(
    `SELECT p.details->>'orcid' AS orcid FROM faculty_profiles p
     JOIN users u ON u.id=p.user_id AND u.role='teacher'
     JOIN data_access a ON a.owner_id=p.user_id AND a.scope='orcid_updates' AND a.granted
     WHERE p.user_id=$1`,
    [ownerId],
  );
  const orcid = rows[0]?.orcid || "";
  return ORCID_ID.test(orcid) ? orcid : null;
}

// One public ORCID request. Nothing is copied into the user's publications;
// suggestions remain pending until the owner reviews and explicitly adds one.
export async function pollOrcidOwner(pool, ownerId, { fetcher = fetch } = {}) {
  const orcid = await currentOrcid(pool, ownerId);
  if (!orcid) return { status: "skipped" };
  await pool.query(
    `INSERT INTO orcid_poll_state(owner_id,orcid)
     SELECT $1,$2 WHERE EXISTS (
       SELECT 1 FROM faculty_profiles p JOIN data_access a
         ON a.owner_id=p.user_id AND a.scope='orcid_updates' AND a.granted
       WHERE p.user_id=$1 AND p.details->>'orcid'=$2
     )
     ON CONFLICT(owner_id) DO UPDATE SET orcid=EXCLUDED.orcid,
       next_check_at=CASE WHEN orcid_poll_state.orcid<>EXCLUDED.orcid THEN now() ELSE orcid_poll_state.next_check_at END,
       last_checked_at=CASE WHEN orcid_poll_state.orcid<>EXCLUDED.orcid THEN NULL ELSE orcid_poll_state.last_checked_at END`,
    [ownerId, orcid],
  );

  let found;
  try {
    found = await fetchPublicOrcidWorks(orcid, fetcher);
  } catch {
    // Keep previous candidates visible. The retry grows from 15 minutes to a
    // maximum of six hours; no upstream error text is stored in the database.
    const { rows } = await pool.query(
      `UPDATE orcid_poll_state SET failed_attempts=LEAST(failed_attempts+1,6),
         next_check_at=now()+(LEAST(360,15*POWER(2,LEAST(failed_attempts,5)))::int * interval '1 minute')
       WHERE owner_id=$1 AND orcid=$2 RETURNING failed_attempts,next_check_at`,
      [ownerId, orcid],
    );
    return { status: "unavailable", retry_at: rows[0]?.next_check_at || null };
  }

  // Records imported from ORCID are matched by put-code. A changed record is
  // offered for review as a 'changed' candidate; it is never overwritten here.
  const { rows: linked } = await pool.query(
    "SELECT id,external_id,title,year,doi,venue FROM publications WHERE owner_id=$1 AND source='orcid' AND external_id IS NOT NULL",
    [ownerId],
  );
  const linkedByCode = new Map(linked.map((row) => [row.external_id, row]));
  const changed = [];
  const seenLinked = [];
  const { rows: known } = await pool.query(
    "SELECT doi,title FROM publications WHERE owner_id=$1", [ownerId],
  );
  const knownDoi = new Set(known.map((row) => doiKey(row.doi)).filter(Boolean));
  const knownTitle = new Set(known.map((row) => titleKey(row.title)).filter(Boolean));
  const candidates = [];
  for (const work of found.works) {
    const linkedRow = linkedByCode.get(String(work.put_code));
    if (linkedRow) {
      seenLinked.push(Number(work.put_code));
      if (recordDiffers(linkedRow, work))
        changed.push({
          publication_id: linkedRow.id,
          put_code: work.put_code,
          title: work.title.slice(0, 500),
          year: work.year,
          doi: doiKey(work.doi) || null,
          venue: work.venue.slice(0, 300),
        });
      continue;
    }
    const doi = doiKey(work.doi);
    const title = titleKey(work.title);
    if ((doi && knownDoi.has(doi)) || knownTitle.has(title)) continue;
    if (doi) knownDoi.add(doi);
    knownTitle.add(title);
    if (candidates.length < MAX_CANDIDATES) candidates.push({
      put_code: work.put_code,
      title: work.title.slice(0, 500),
      year: work.year,
      doi: doi || null,
      venue: work.venue.slice(0, 300),
    });
  }
  if (candidates.length) {
    // The consent and current ORCID are checked inside the write statement,
    // so a revoked grant or changed profile cannot publish an in-flight fetch.
    await pool.query(
      `INSERT INTO orcid_update_candidates(owner_id,orcid,put_code,title,year,doi,venue)
       SELECT $1,$2,w.put_code,w.title,w.year,w.doi,w.venue
       FROM jsonb_to_recordset($3::jsonb) AS w(put_code bigint,title text,year integer,doi text,venue text)
       WHERE EXISTS (
         SELECT 1 FROM faculty_profiles p JOIN data_access a
           ON a.owner_id=p.user_id AND a.scope='orcid_updates' AND a.granted
         WHERE p.user_id=$1 AND p.details->>'orcid'=$2
       )
       ON CONFLICT(owner_id,orcid,put_code) DO UPDATE SET
         title=EXCLUDED.title,year=EXCLUDED.year,doi=EXCLUDED.doi,
         venue=EXCLUDED.venue,last_seen_at=now()
       WHERE orcid_update_candidates.status='pending'`,
      [ownerId, orcid, JSON.stringify(candidates)],
    );
  }
  if (changed.length) {
    // Dismissed changes stay dismissed; a new changed value creates a new row only
    // when the earlier one is still waiting for review.
    await pool.query(
      `INSERT INTO orcid_update_candidates(owner_id,orcid,put_code,title,year,doi,venue,status,publication_id)
       SELECT $1,$2,w.put_code,w.title,w.year,w.doi,w.venue,'changed',w.publication_id
       FROM jsonb_to_recordset($3::jsonb) AS w(put_code bigint,title text,year integer,doi text,venue text,publication_id uuid)
       WHERE EXISTS (
         SELECT 1 FROM faculty_profiles p JOIN data_access a
           ON a.owner_id=p.user_id AND a.scope='orcid_updates' AND a.granted
         WHERE p.user_id=$1 AND p.details->>'orcid'=$2
       )
       ON CONFLICT(owner_id,orcid,put_code) DO UPDATE SET
         title=EXCLUDED.title,year=EXCLUDED.year,doi=EXCLUDED.doi,venue=EXCLUDED.venue,
         publication_id=EXCLUDED.publication_id,last_seen_at=now()
       WHERE orcid_update_candidates.status='changed'`,
      [ownerId, orcid, JSON.stringify(changed)],
    );
  }
  // A changed record that now matches the publication again is no longer offered.
  await pool.query(
    `DELETE FROM orcid_update_candidates
     WHERE owner_id=$1 AND orcid=$2 AND status='changed'
       AND put_code = ANY($3::bigint[]) AND NOT (put_code = ANY($4::bigint[]))`,
    [ownerId, orcid, seenLinked, changed.map((c) => c.put_code)],
  );
  // Repeated checks remain bounded even when ORCID keeps gaining new works.
  await pool.query(
    `DELETE FROM orcid_update_candidates c
     WHERE c.owner_id=$1 AND c.orcid=$2 AND c.status='pending'
       AND c.put_code NOT IN (
         SELECT keep.put_code FROM orcid_update_candidates keep
         WHERE keep.owner_id=$1 AND keep.orcid=$2 AND keep.status='pending'
         ORDER BY keep.discovered_at DESC,keep.put_code DESC LIMIT $3
       )`,
    [ownerId, orcid, MAX_CANDIDATES],
  );
  await pool.query(
    `UPDATE orcid_poll_state SET last_checked_at=now(),
       next_check_at=now()+($3::int * interval '1 minute'),
       failed_attempts=0,total_works=$4,truncated=$5
     WHERE owner_id=$1 AND orcid=$2 AND EXISTS (
       SELECT 1 FROM data_access WHERE owner_id=$1 AND scope='orcid_updates' AND granted
     )`,
    [ownerId, orcid, CHECK_INTERVAL_MINUTES, found.total, found.truncated],
  );
  return { status: (await currentOrcid(pool, ownerId)) === orcid ? "ok" : "skipped", candidates: candidates.length, total_works: found.total };
}

// True when the ORCID value would change the imported record's fields.
function recordDiffers(row, work) {
  return (
    titleKey(row.title) !== titleKey(work.title) ||
    (row.year ?? null) !== (work.year ?? null) ||
    (doiKey(row.doi) || "") !== (doiKey(work.doi) || "") ||
    (row.venue || "").trim() !== (work.venue || "").trim().slice(0, 300)
  );
}

export async function readOrcidCandidates(pool, ownerId, orcid) {
  const [{ rows: state }, { rows: candidates }, { rows: changes }] = await Promise.all([
    pool.query("SELECT last_checked_at,next_check_at,failed_attempts,total_works,truncated FROM orcid_poll_state WHERE owner_id=$1 AND orcid=$2", [ownerId, orcid]),
    pool.query(
      `SELECT c.put_code,c.title,c.year,c.doi,c.venue,c.discovered_at
       FROM orcid_update_candidates c
       WHERE c.owner_id=$1 AND c.orcid=$2 AND c.status='pending'
         AND EXISTS (SELECT 1 FROM data_access a WHERE a.owner_id=$1 AND a.scope='orcid_updates' AND a.granted)
         AND EXISTS (SELECT 1 FROM faculty_profiles p WHERE p.user_id=$1 AND p.details->>'orcid'=$2)
         AND NOT EXISTS (
           SELECT 1 FROM publications p WHERE p.owner_id=$1
             AND (lower(btrim(p.title))=lower(btrim(c.title))
               OR (c.doi IS NOT NULL AND lower(btrim(p.doi))=c.doi))
         )
       ORDER BY c.discovered_at DESC,c.put_code DESC LIMIT $3`,
      [ownerId, orcid, MAX_CANDIDATES],
    ),
    pool.query(
      `SELECT c.put_code,c.publication_id,c.title,c.year,c.doi,c.venue,
              p.title AS current_title,p.year AS current_year,p.doi AS current_doi,p.venue AS current_venue
       FROM orcid_update_candidates c JOIN publications p ON p.id=c.publication_id AND p.owner_id=c.owner_id
       WHERE c.owner_id=$1 AND c.orcid=$2 AND c.status='changed'
         AND EXISTS (SELECT 1 FROM data_access a WHERE a.owner_id=$1 AND a.scope='orcid_updates' AND a.granted)
         AND EXISTS (SELECT 1 FROM faculty_profiles p2 WHERE p2.user_id=$1 AND p2.details->>'orcid'=$2)
       ORDER BY c.last_seen_at DESC,c.put_code DESC LIMIT $3`,
      [ownerId, orcid, MAX_CANDIDATES],
    ),
  ]);
  // bigint columns arrive as strings; the web app sends put_code back as a number.
  return {
    state: state[0] || null,
    candidates: candidates.map((c) => ({ ...c, put_code: Number(c.put_code) })),
    changes: changes.map((c) => ({
      put_code: Number(c.put_code),
      publication_id: c.publication_id,
      current: { title: c.current_title, year: c.current_year, doi: c.current_doi, venue: c.current_venue },
      incoming: { title: c.title, year: c.year, doi: c.doi, venue: c.venue },
    })),
  };
}

// Claims a bounded batch in the DB, avoiding duplicate checks across API
// processes. A 15-minute lease lets a crashed worker's owner be retried.
export async function pollOrcidBatch(pool, { fetcher = fetch, limit = 20, pauseMs = 0 } = {}) {
  const batchLimit = Math.max(1, Math.min(50, Number(limit) || 20));
  await pool.query(
    `DELETE FROM orcid_update_candidates c WHERE NOT EXISTS (
       SELECT 1 FROM faculty_profiles p JOIN data_access a
         ON a.owner_id=p.user_id AND a.scope='orcid_updates' AND a.granted
       WHERE p.user_id=c.owner_id AND p.details->>'orcid'=c.orcid
     )`,
  );
  await pool.query(
    `DELETE FROM orcid_poll_state s WHERE NOT EXISTS (
       SELECT 1 FROM faculty_profiles p JOIN data_access a
         ON a.owner_id=p.user_id AND a.scope='orcid_updates' AND a.granted
       WHERE p.user_id=s.owner_id AND p.details->>'orcid'=s.orcid
     )`,
  );
  await pool.query(
    `INSERT INTO orcid_poll_state(owner_id,orcid)
     SELECT p.user_id,p.details->>'orcid' FROM faculty_profiles p
     JOIN users u ON u.id=p.user_id AND u.role='teacher'
     JOIN data_access a ON a.owner_id=p.user_id AND a.scope='orcid_updates' AND a.granted
     WHERE p.details->>'orcid' ~ '^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$'
     ON CONFLICT(owner_id) DO NOTHING`,
  );
  const { rows: claimed } = await pool.query(
    `UPDATE orcid_poll_state s SET next_check_at=now()+interval '15 minutes'
     WHERE s.owner_id IN (
       SELECT d.owner_id FROM orcid_poll_state d WHERE d.next_check_at<=now()
       ORDER BY d.next_check_at,d.owner_id LIMIT $1 FOR UPDATE SKIP LOCKED
     ) RETURNING s.owner_id`,
    [batchLimit],
  );
  const results = [];
  for (const row of claimed) {
    try {
      results.push(await pollOrcidOwner(pool, row.owner_id, { fetcher }));
    } catch {
      // A single owner's database error must not block later owners. The
      // claim's lease expires in 15 minutes if no outcome could be saved.
      results.push({ status: "unavailable" });
    }
    if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  return results;
}
