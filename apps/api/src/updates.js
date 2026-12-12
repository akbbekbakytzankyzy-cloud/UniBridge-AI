import { Router } from "express";
import { z } from "zod";
import { sourceGroup, sourceLabel } from "./import-sources.js";
import { ORCID_ID, fetchPublicOrcidWorks, doiKey } from "./orcid-public.js";
import { pollOrcidOwner, readOrcidCandidates } from "./orcid-poller.js";
export { orcidWorks } from "./orcid-public.js";

// "What's new?": compares the public works in the user's ORCID record with
// the publications already in the portal. Reads only public data, and only
// after the user grants the "orcid_updates" access.

export function updatesRouter({ pool, fetcher = fetch } = {}) {
  const router = Router();

  // This feed contains saved, user-owned evidence only. A captured page or an
  // extracted draft is a review item, never a claim that the page is true.
  router.get("/activity", async (req, res) => {
    const { rows } = await pool.query(
      `SELECT kind,id,title,source_url,source,status,created_at FROM (
         SELECT 'import' AS kind,id,
                COALESCE(NULLIF(title,''),NULLIF(source_url,''),'Imported page') AS title,
                source_url,origin AS source,status,created_at
           FROM browser_imports WHERE user_id=$1
         UNION ALL
         SELECT 'draft' AS kind,d.id,
                COALESCE(NULLIF(d.data->>'title',''),d.record_type) AS title,
                b.source_url,b.origin AS source,d.status,d.created_at
           FROM extraction_drafts d
           JOIN browser_imports b ON b.id=d.source_id AND b.user_id=d.user_id
          WHERE d.user_id=$1 AND d.status='draft'
         UNION ALL
         SELECT 'publication' AS kind,id,title,source_url,source,
                verification_status AS status,created_at
           FROM publications WHERE owner_id=$1 AND source<>'manual' AND verification_status<>'rejected'
       ) activity ORDER BY created_at DESC LIMIT 8`,
      [req.user.id],
    );
    res.json({
      items: rows.map(({ source_url, source, ...row }) => ({
        ...row,
        source: row.kind === "publication"
          ? (source_url && sourceGroup(source_url) !== "other"
            ? sourceLabel(sourceGroup(source_url))
            : ({ openalex: "OpenAlex", orcid: "ORCID", du: "Digital University (DU)",
                doi: "DOI lookup", file: "Imported file" }[source] || "Imported record"))
          : sourceLabel(sourceGroup(source_url, source)),
      })),
    });
  });

  router.get("/", async (req, res) => {
    const { rows: consent } = await pool.query(
      "SELECT granted FROM data_access WHERE owner_id=$1 AND scope='orcid_updates'",
      [req.user.id],
    );
    if (!consent[0]?.granted) return res.json({ status: "consent_required" });

    const { rows: profile } = await pool.query("SELECT details FROM faculty_profiles WHERE user_id=$1", [req.user.id]);
    const orcid = profile[0]?.details?.orcid || "";
    if (!ORCID_ID.test(orcid)) return res.json({ status: "no_orcid" });

    let cached = await readOrcidCandidates(pool, req.user.id, orcid);
    // First visit after enabling access checks once immediately. Subsequent
    // visits use the persisted feed; the background worker refreshes it.
    const retryDue = cached.state?.next_check_at && new Date(cached.state.next_check_at).getTime() <= Date.now();
    if (!cached.state || (!cached.state.last_checked_at && (!cached.state.failed_attempts || retryDue))) {
      const checked = await pollOrcidOwner(pool, req.user.id, { fetcher });
      if (checked.status === "unavailable" && !cached.candidates.length)
        return res.json({ status: "unavailable" });
      cached = await readOrcidCandidates(pool, req.user.id, orcid);
    }
    if (!cached.state?.last_checked_at && !cached.candidates.length)
      return res.json({ status: "unavailable" });
    // Consent or ORCID may have changed while an upstream request was running.
    const { rows: current } = await pool.query(
      `SELECT 1 FROM faculty_profiles p JOIN data_access a
         ON a.owner_id=p.user_id AND a.scope='orcid_updates' AND a.granted
       WHERE p.user_id=$1 AND p.details->>'orcid'=$2`, [req.user.id, orcid],
    );
    if (!current.length) return res.json({ status: "consent_required" });
    const { rows: last } = await pool.query("SELECT max(created_at) AS last FROM publications WHERE owner_id=$1", [req.user.id]);
    res.json({
      status: "ok",
      orcid,
      last_filled: last[0].last,
      new_works: cached.candidates,
      changed_records: cached.changes,
      total_works: cached.state?.total_works || 0,
      checked_at: cached.state?.last_checked_at || null,
      truncated: cached.state?.truncated || false,
    });
  });

  // Re-read the public ORCID record before adding. The browser sends only an
  // identifier, so a forged title or source cannot enter the owner's profile.
  router.post("/add", async (req, res) => {
    const { put_code } = z.object({ put_code: z.coerce.number().int().positive() }).strict().parse(req.body);
    const { rows: consent } = await pool.query(
      "SELECT granted FROM data_access WHERE owner_id=$1 AND scope='orcid_updates'", [req.user.id],
    );
    if (!consent[0]?.granted) return res.status(403).json({ error: "Allow ORCID updates before adding a work." });
    const { rows: profile } = await pool.query("SELECT details->>'orcid' AS orcid FROM faculty_profiles WHERE user_id=$1", [req.user.id]);
    const orcid = profile[0]?.orcid || "";
    if (!ORCID_ID.test(orcid)) return res.status(409).json({ error: "Add your ORCID iD before importing a work." });
    let work;
    try {
      const { works } = await fetchPublicOrcidWorks(orcid, fetcher);
      work = works.find((w) => w.put_code === put_code);
    } catch {
      return res.status(503).json({ error: "ORCID could not be reached. Try again later." });
    }
    if (!work) return res.status(404).json({ error: "This work is no longer in your public ORCID record." });
    const title = work.title.slice(0, 500);
    const doi = doiKey(work.doi) || null;
    const { rows: existing } = await pool.query(
      "SELECT 1 FROM publications WHERE owner_id=$1 AND (lower(btrim(title))=lower($2) OR ($3::text IS NOT NULL AND lower(btrim(doi))=$3)) LIMIT 1",
      [req.user.id, title, doi],
    );
    if (existing.length) return res.status(409).json({ error: "This publication is already in your list." });
    try {
      const { rows: inserted } = await pool.query(
        `INSERT INTO publications(owner_id,title,year,doi,venue,authors,source,external_id,source_url,imported_at)
         SELECT $1,$2,$3,$4,$5,'','orcid',$6,$7,now()
         WHERE EXISTS (
           SELECT 1 FROM faculty_profiles p JOIN data_access a
             ON a.owner_id=p.user_id AND a.scope='orcid_updates' AND a.granted
           WHERE p.user_id=$1 AND p.details->>'orcid'=$8
           FOR SHARE OF p,a
         ) RETURNING id`,
        [req.user.id, title, work.year, doi, work.venue.slice(0, 300),
          String(put_code), `https://orcid.org/${orcid}`, orcid],
      );
      if (!inserted.length) {
        const { rows: active } = await pool.query(
          "SELECT 1 FROM data_access WHERE owner_id=$1 AND scope='orcid_updates' AND granted",
          [req.user.id],
        );
        return res.status(active.length ? 409 : 403).json({
          error: active.length ? "Your ORCID iD changed. Review the new source first." : "Allow ORCID updates before adding a work.",
        });
      }
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "This publication is already in your list." });
      throw error;
    }
    await pool.query(
      "UPDATE orcid_update_candidates SET status='added' WHERE owner_id=$1 AND orcid=$2 AND put_code=$3",
      [req.user.id, orcid, put_code],
    );
    res.status(201).json({ ok: true });
  });

  router.post("/dismiss", async (req, res) => {
    const { put_code } = z.object({ put_code: z.coerce.number().int().positive() }).strict().parse(req.body);
    const { rows } = await pool.query(
      `UPDATE orcid_update_candidates c SET status='dismissed'
       FROM faculty_profiles p JOIN data_access a
         ON a.owner_id=p.user_id AND a.scope='orcid_updates' AND a.granted
       WHERE c.owner_id=$1 AND c.put_code=$2 AND c.status IN ('pending','changed')
         AND p.user_id=c.owner_id AND p.details->>'orcid'=c.orcid
       RETURNING c.put_code`,
      [req.user.id, put_code],
    );
    if (!rows.length) return res.status(404).json({ error: "ORCID suggestion not found." });
    res.json({ ok: true });
  });

  // Applies a changed ORCID record to the owner's own publication. Only the
  // fields ORCID reported change; the owner confirms each one.
  router.post("/apply-change", async (req, res) => {
    const { put_code } = z.object({ put_code: z.coerce.number().int().positive() }).strict().parse(req.body);
    try {
      const { rows } = await pool.query(
        `UPDATE publications p SET title=c.title,year=c.year,doi=c.doi,venue=c.venue
         FROM orcid_update_candidates c
         JOIN faculty_profiles fp ON fp.user_id=c.owner_id AND fp.details->>'orcid'=c.orcid
         JOIN data_access a ON a.owner_id=c.owner_id AND a.scope='orcid_updates' AND a.granted
         WHERE c.owner_id=$1 AND c.put_code=$2 AND c.status='changed'
           AND c.publication_id=p.id AND p.owner_id=c.owner_id
         RETURNING c.put_code`,
        [req.user.id, put_code],
      );
      if (!rows.length) return res.status(404).json({ error: "ORCID change not found." });
      await pool.query(
        "UPDATE orcid_update_candidates SET status='added' WHERE owner_id=$1 AND put_code=$2 AND status='changed'",
        [req.user.id, put_code],
      );
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "Another publication already has this DOI." });
      throw error;
    }
    res.json({ ok: true });
  });

  return router;
}
