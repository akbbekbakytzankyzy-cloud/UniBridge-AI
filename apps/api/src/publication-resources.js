import express, { Router } from "express";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { parseSourceUrl } from "./source-links.js";

// Private supporting documents, scoped through publication ownership. Files
// are never executed or sent to AI; downloads are attachments with nosniff.
export function publicationResourcesRouter(pool) {
  const router = Router();
  router.use("/:publicationId/resources", async (req, res, next) => {
    const id = z.uuid().parse(req.params.publicationId);
    const { rows } = await pool.query("SELECT id FROM publications WHERE id=$1 AND owner_id=$2", [id, req.user.id]);
    if (!rows.length) return res.status(404).json({ error: "Publication not found" });
    req.publicationId = id;
    next();
  });
  router.get("/:publicationId/resources", async (req, res) => {
    const { rows } = await pool.query("SELECT id,kind,filename,url,octet_length(data) AS size_bytes FROM publication_resources WHERE publication_id=$1 ORDER BY kind", [req.publicationId]);
    res.json({ resources: rows });
  });
  router.post("/:publicationId/resources/link", async (req, res) => {
    const input = z.object({ url: z.string().max(2048) }).strict().parse(req.body);
    let url;
    try { url = parseSourceUrl(input.url).sourceUrl; }
    catch { return res.status(400).json({ error: "Enter a public HTTPS link to the publication or full text." }); }
    await pool.query(`INSERT INTO publication_resources(publication_id,kind,url) VALUES($1,'link',$2)
      ON CONFLICT(publication_id,kind) DO UPDATE SET url=excluded.url`, [req.publicationId, url]);
    res.status(201).json({ saved: true });
  });
  router.post("/:publicationId/resources/pdf", rateLimit({ windowMs: 60000, limit: 5 }), express.raw({ type: "application/pdf", limit: "5mb" }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.subarray(0,5).toString() !== "%PDF-")
      return res.status(400).json({ error: "Choose a PDF file up to 5 MB." });
    const filename = "publication.pdf";
    await pool.query(`INSERT INTO publication_resources(publication_id,kind,filename,data) VALUES($1,'pdf',$2,$3)
      ON CONFLICT(publication_id,kind) DO UPDATE SET data=excluded.data,filename=excluded.filename`, [req.publicationId, filename, req.body]);
    res.status(201).json({ saved: true });
  });
  router.get("/:publicationId/resources/:id/download", async (req, res) => {
    const { rows } = await pool.query("SELECT data FROM publication_resources WHERE id=$1 AND publication_id=$2 AND kind='pdf'", [z.uuid().parse(req.params.id), req.publicationId]);
    if (!rows.length) return res.status(404).json({ error: "Document not found" });
    res.set({ "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="publication.pdf"', "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }).send(Buffer.from(rows[0].data));
  });
  return router;
}
