import { Router } from "express";
import { z } from "zod";

// "What's new?": compares the public works in the user's ORCID record with
// the publications already in the portal. Reads only public data, and only
// after the user grants the "orcid_updates" access.

const ORCID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;

// Maps ORCID's work-summary list to plain objects. Works without a title are skipped.
export function orcidWorks(data) {
  return (data?.group || [])
    .map((g) => g["work-summary"]?.[0])
    .filter(Boolean)
    .map((w) => ({
      put_code: w["put-code"],
      title: String(w.title?.title?.value || "").trim(),
      year: Number(w["publication-date"]?.year?.value) || null,
      doi: ((w["external-ids"]?.["external-id"] || []).find((e) => e["external-id-type"] === "doi")?.["external-id-value"] || "").toLowerCase() || null,
      venue: String(w["journal-title"]?.value || "").trim(),
    }))
    .filter((w) => w.title);
}

export function updatesRouter({ pool, fetcher = fetch } = {}) {
  const router = Router();

  router.get("/", async (req, res) => {
    const { rows: consent } = await pool.query(
      "SELECT granted FROM data_access WHERE owner_id=$1 AND scope='orcid_updates'",
      [req.user.id],
    );
    if (!consent[0]?.granted) return res.json({ status: "consent_required" });

    const { rows: profile } = await pool.query("SELECT details FROM faculty_profiles WHERE user_id=$1", [req.user.id]);
    const orcid = profile[0]?.details?.orcid || "";
    if (!ORCID.test(orcid)) return res.json({ status: "no_orcid" });

    let works;
    try {
      const response = await fetcher(`https://pub.orcid.org/v3.0/${orcid}/works`, {
        headers: { Accept: "application/json", "User-Agent": "UniBridgeAI/0.1" },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) return res.json({ status: "unavailable" });
      works = orcidWorks(await response.json());
    } catch {
      return res.json({ status: "unavailable" });
    }

    const { rows: known } = await pool.query(
      "SELECT doi, lower(title) AS title FROM publications WHERE owner_id=$1",
      [req.user.id],
    );
    const knownDoi = new Set(known.map((k) => k.doi).filter(Boolean));
    const knownTitle = new Set(known.map((k) => k.title));
    const fresh = works.filter((w) => !(w.doi && knownDoi.has(w.doi)) && !knownTitle.has(w.title.toLowerCase()));
    const { rows: last } = await pool.query("SELECT max(created_at) AS last FROM publications WHERE owner_id=$1", [req.user.id]);
    res.json({
      status: "ok",
      orcid,
      last_filled: last[0].last,
      new_works: fresh,
      total_works: works.length,
    });
  });

  // Adds one of the suggested works to the publication list, unverified.
  router.post("/add", async (req, res) => {
    const v = z
      .object({
        title: z.string().trim().min(1).max(500),
        year: z.number().int().min(1800).max(2200).nullable(),
        doi: z.string().trim().max(300).nullable(),
        venue: z.string().trim().max(300).default(""),
      })
      .strict()
      .parse(req.body);
    try {
      await pool.query(
        "INSERT INTO publications(owner_id,title,year,doi,venue,authors,source) VALUES($1,$2,$3,$4,$5,'','manual')",
        [req.user.id, v.title, v.year, v.doi ? v.doi.toLowerCase() : null, v.venue],
      );
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "This publication is already in your list." });
      throw error;
    }
    res.status(201).json({ ok: true });
  });

  return router;
}
