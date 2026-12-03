import express, { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { randomUUID } from "node:crypto";
import { fileToText, SUPPORTED_EXTENSIONS } from "./onedrive.js";

export function documentImportsRouter(pool) {
  const router = Router();
  router.post("/", rateLimit({ windowMs: 60000, limit: 5 }), express.raw({ type: "application/octet-stream", limit: "5mb" }), async (req, res) => {
    if (req.user.role !== "teacher") return res.status(403).json({ error: "Teacher access required" });
    let name;
    try { name = decodeURIComponent(req.get("X-Document-Name") || "").replace(/[\\/\x00-\x1f]/g, "_").slice(0, 180); }
    catch { return res.status(400).json({ error: "Invalid document name" }); }
    if (!Buffer.isBuffer(req.body) || !req.body.length || !SUPPORTED_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext)))
      return res.status(400).json({ error: "Upload a PDF, DOCX, XLSX, CSV or text document up to 5 MB." });
    let content;
    try { content = (await fileToText(name, req.body)).trim().slice(0, 30000); }
    catch { return res.status(422).json({ error: "This document could not be read. Use an unlocked PDF or a DOCX file." }); }
    if (!content) return res.status(422).json({ error: "No readable text was found. Scanned images require OCR; upload a text-based PDF or DOCX." });
    const id = randomUUID();
    // Choosing this document explicitly authorizes its use as a source, not the
    // truth of AI-derived records. Extracted facts still remain reviewable drafts.
    await pool.query("INSERT INTO browser_imports(id,user_id,source_url,content,status,origin,title) VALUES($1,$2,$3,$4,'accepted','upload',$5)",
      [id, req.user.id, `/api/browser-imports/${id}`, content, name]);
    res.status(201).json({ id, title: name, status: "ready_for_ai" });
  });
  return router;
}
