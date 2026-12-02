import { Router } from "express";
import { z } from "zod";

// "What's new?": compares the public works in the user's ORCID record with
// the publications already in the portal. Reads only public data, and only
// after the user grants the "orcid_updates" access.

const ORCID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;
const doiKey = (value) =>
  String(value || "")
    .trim()
    .replace(/^doi:\s*/i, "")
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .toLowerCase();
const titleKey = (value) => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();

// Maps ORCID's work-summary list to plain objects. Works without a title are skipped.
export function orcidWorks(data) {
  return (Array.isArray(data?.group) ? data.group : [])
    .map((g) => {
      const summaries = (Array.isArray(g?.["work-summary"]) ? g["work-summary"] : [])
        .filter((w) => String(w?.title?.title?.value || "").trim());
      return summaries.find((w) => (Array.isArray(w["external-ids"]?.["external-id"])
        ? w["external-ids"]["external-id"] : [])
        .some((e) => String(e?.["external-id-type"] || "").toLowerCase() === "doi")) || summaries[0];
    })
    .filter(Boolean)
    .map((w) => ({
      put_code: w["put-code"],
      title: String(w.title?.title?.value || "").trim(),
      year: Number(w["publication-date"]?.year?.value) || null,
      doi: doiKey((Array.isArray(w["external-ids"]?.["external-id"]) ? w["external-ids"]["external-id"] : [])
        .find((e) => String(e?.["external-id-type"] || "").toLowerCase() === "doi")?.["external-id-value"]) || null,
      venue: String(w["journal-title"]?.value || "").trim(),
    }))
    .filter((w) => w.title)
    .map((w) => ({ ...w, year: Number.isInteger(w.year) && w.year >= 1800 && w.year <= 2200 ? w.year : null }));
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
      const data = await response.json();
      if (!Array.isArray(data?.group)) return res.json({ status: "unavailable" });
      works = orcidWorks(data);
    } catch {
      return res.json({ status: "unavailable" });
    }

    const { rows: known } = await pool.query(
      "SELECT doi, lower(title) AS title FROM publications WHERE owner_id=$1",
      [req.user.id],
    );
    const knownDoi = new Set(known.map((k) => doiKey(k.doi)).filter(Boolean));
    const knownTitle = new Set(known.map((k) => titleKey(k.title)).filter(Boolean));
    const fresh = works.filter((w) => {
      const doi = doiKey(w.doi);
      const title = titleKey(w.title);
      if ((doi && knownDoi.has(doi)) || knownTitle.has(title)) return false;
      if (doi) knownDoi.add(doi);
      knownTitle.add(title);
      return true;
    });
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
    const doi = doiKey(v.doi) || null;
    const { rows: existing } = await pool.query(
      "SELECT 1 FROM publications WHERE owner_id=$1 AND (lower(btrim(title))=lower($2) OR ($3::text IS NOT NULL AND lower(btrim(doi))=$3)) LIMIT 1",
      [req.user.id, v.title, doi],
    );
    if (existing.length) return res.status(409).json({ error: "This publication is already in your list." });
    try {
      await pool.query(
        "INSERT INTO publications(owner_id,title,year,doi,venue,authors,source) VALUES($1,$2,$3,$4,$5,'','manual')",
        [req.user.id, v.title, v.year, doi, v.venue],
      );
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "This publication is already in your list." });
      throw error;
    }
    res.status(201).json({ ok: true });
  });

  return router;
}
