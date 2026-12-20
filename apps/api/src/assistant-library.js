import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { discoverOpenAlex } from "./scholarly-discovery.js";
import { hasCloudProfileGrant } from "./cloud-grant.js";
import { normalizeDoi } from "./scholarly.js";

// Only academic identity hints are shared. Never return the profile JSON,
// contact details, login hints, imported page contents or HR records.
export async function assistantIdentity(pool, owner) {
  const { rows: [row] } = await pool.query(
    `SELECT u.name, p.details->>'name_latin' AS latin, p.details->>'name_cyrillic' AS cyrillic,
            p.details->>'orcid' AS orcid, p.details->>'openalex_id' AS author_id,
            ARRAY(SELECT variant FROM faculty_name_variants WHERE owner_id=u.id ORDER BY created_at LIMIT 8) AS variants,
            EXISTS(SELECT 1 FROM data_access WHERE owner_id=u.id AND scope='scholarly_discovery' AND granted) AS discovery
       FROM users u LEFT JOIN faculty_profiles p ON p.user_id=u.id WHERE u.id=$1`, [owner],
  );
  const names = [...new Set([row.latin, row.cyrillic, row.name, ...row.variants]
    .map(v => v?.trim()).filter(v => v && v.length <= 200 && !v.includes("@")))];
  const queries = [];
  if (/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(row.orcid)) queries.push({ searchBy: "orcid", value: row.orcid });
  if (/^A\d+$/.test(row.author_id)) queries.push({ searchBy: "author_id", value: row.author_id });
  for (const name of names) if (name.length >= 3) queries.push({ searchBy: "name", value: name });
  return { name: row.cyrillic || row.latin || row.name, queries, discovery: row.discovery };
}

function workLink(work) {
  const doi = normalizeDoi(work.doi);
  if (doi) return "https://doi.org/" + doi;
  try {
    const url = new URL(work.source_url);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch { /* A manual entry may have no link. */ }
  return "";
}

export function assistantLibrary({ pool, ai, fetcher }) {
  const router = Router();
  router.use((req, res, next) => {
    if (!req.extension.session_hash) return res.status(403).json({ error: "Sign in through the extension to access publications." });
    next();
  });

  router.get("/profile", async (req, res) => {
    const owner = req.extension.owner_id;
    res.json({
      ...await assistantIdentity(pool, owner),
      cloud: Boolean(ai.cloudConfigured),
      cloudGrant: await hasCloudProfileGrant(pool, owner),
    });
  });

  router.get("/works", async (req, res) => {
    const { q, offset } = z.object({
      q: z.string().trim().max(160).default(""),
      offset: z.coerce.number().int().min(0).max(1000000).default(0),
    }).strict().parse(req.query);
    const { rows } = await pool.query(
      `SELECT id, title, year, doi, venue, verification_status
       FROM publications WHERE owner_id=$1 AND verification_status <> 'rejected'
         AND ($2='' OR strpos(lower(concat_ws(' ',title,doi,venue,authors,year)),lower($2))>0)
       ORDER BY year DESC NULLS LAST, created_at DESC, id LIMIT 26 OFFSET $3`,
      [req.extension.owner_id, q, offset],
    );
    res.json({ publications: rows.slice(0, 25), more: rows.length > 25 });
  });

  router.get("/works/:id", async (req, res) => {
    const { rows: [work] } = await pool.query(
      `SELECT title, authors, year, doi, venue, abstract, source_url
         FROM publications WHERE owner_id=$1 AND id=$2 AND verification_status <> 'rejected'`,
      [req.extension.owner_id, z.uuid().parse(req.params.id)],
    );
    if (!work) return res.status(404).json({ error: "Publication unavailable" });
    const { source_url, ...publication } = work;
    res.json({ publication: { ...publication, url: workLink(work) } });
  });

  router.post("/discover", rateLimit({
    windowMs: 60000, limit: 8, keyGenerator: req => req.extension.owner_id,
    standardHeaders: "draft-8", legacyHeaders: false,
  }), async (req, res) => {
    const input = z.object({
      allowPublicLookup: z.literal(true),
      queryIndex: z.number().int().nonnegative().optional(),
      author: z.string().regex(/^A\d{1,20}$/).optional(),
    }).strict().parse(req.body);
    const owner = req.extension.owner_id;
    const identity = await assistantIdentity(pool, owner);
    if (!identity.discovery) return res.status(403).json({ error: "Allow scholarly discovery in Data access." });
    const query = input.author ? { searchBy: "author_id", value: input.author }
      : identity.queries[input.queryIndex ?? 0];
    if (!query) return res.status(400).json({ error: "Complete your academic profile first." });
    let found;
    try {
      found = await discoverOpenAlex(query, fetcher, { includeAbstract: true });
    } catch (error) {
      return res.status(error.upstreamStatus === 429 ? 429 : 503).json({ error: "OpenAlex unavailable" });
    }
    const { rows } = await pool.query(
      "SELECT title,doi FROM publications WHERE owner_id=$1 AND verification_status <> 'rejected'", [owner],
    );
    const saved = new Set(rows.map(w => normalizeDoi(w.doi) || w.title.toLowerCase().trim()));
    res.json({
      ...found,
      publications: found.publications.map(work => ({
        ...work, url: workLink(work), saved: saved.has(work.doi || work.title.toLowerCase().trim()),
      })),
    });
  });
  return router;
}
