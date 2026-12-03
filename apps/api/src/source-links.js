import { isIP } from "node:net";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";

export const builtinSourceHosts = new Set([
  "du.astanait.edu.kz", "my-du.astanait.edu.kz", "lms.astanait.edu.kz",
  "linkedin.com", "www.linkedin.com", "scopus.com", "www.scopus.com",
  "researchgate.net", "www.researchgate.net", "orcid.org",
]);

const hostnamePattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const blockedSuffix = /(?:^|\.)(?:localhost|local|internal|lan|test|invalid|example|onion)$/;

// No network request is made to this URL by the API. The desktop webview may
// navigate to it only after the owner has attached its public HTTPS hostname.
export function parseSourceUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Enter a complete HTTPS URL");
  }
  const hostname = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" || url.username || url.password || url.port ||
    !hostnamePattern.test(hostname) || hostname.length > 253 ||
    isIP(hostname) || blockedSuffix.test(hostname)
  ) throw new Error("Only public HTTPS website domains can be attached");
  const sourceUrl = url.origin + url.pathname; // Never retain query tokens or fragments.
  if (sourceUrl.length > 1024) throw new Error("Source URL is too long");
  return { hostname, sourceUrl };
}

export async function ownerAllowsSource(pool, ownerId, hostname) {
  if (builtinSourceHosts.has(hostname)) return true;
  const { rows } = await pool.query(
    "SELECT 1 FROM source_links WHERE owner_id=$1 AND hostname=$2",
    [ownerId, hostname],
  );
  return rows.length > 0;
}

export function sourceLinksRouter(pool) {
  const router = Router();
  router.get("/", async (req, res) => {
    const { rows } = await pool.query(
      "SELECT hostname,source_url,label,created_at,updated_at FROM source_links WHERE owner_id=$1 ORDER BY label,hostname",
      [req.user.id],
    );
    res.json({ sources: rows });
  });
  router.post("/", rateLimit({ windowMs: 60000, limit: 10 }), async (req, res) => {
    const input = z.object({
      url: z.url().max(2048),
      label: z.string().trim().min(1).max(80).optional(),
    }).strict().parse(req.body);
    let parsed;
    try { parsed = parseSourceUrl(input.url); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    if (builtinSourceHosts.has(parsed.hostname))
      return res.status(400).json({ error: "This source is already available" });
    const count = await pool.query("SELECT count(*)::int AS n FROM source_links WHERE owner_id=$1", [req.user.id]);
    const existing = await pool.query("SELECT 1 FROM source_links WHERE owner_id=$1 AND hostname=$2", [req.user.id, parsed.hostname]);
    if (!existing.rows.length && count.rows[0].n >= 20)
      return res.status(400).json({ error: "You can attach up to 20 websites" });
    const { rows } = await pool.query(
      `INSERT INTO source_links(owner_id,hostname,source_url,label) VALUES($1,$2,$3,$4)
       ON CONFLICT(owner_id,hostname) DO UPDATE SET source_url=excluded.source_url,label=excluded.label,updated_at=now()
       RETURNING hostname,source_url,label,created_at,updated_at`,
      [req.user.id, parsed.hostname, parsed.sourceUrl, input.label || parsed.hostname],
    );
    res.status(existing.rows.length ? 200 : 201).json({ source: rows[0] });
  });
  router.delete("/:hostname", async (req, res) => {
    const hostname = z.string().max(253).parse(req.params.hostname).toLowerCase();
    await pool.query("DELETE FROM source_links WHERE owner_id=$1 AND hostname=$2", [req.user.id, hostname]);
    res.status(204).end();
  });
  return router;
}
