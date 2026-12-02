import { Router } from "express";
import { z } from "zod";

// Journal of autofill activity for one teacher. Legacy browser lookups and
// imports can still be posted here. AI lookups and applied profile values are
// recorded by the autofill router itself, so a lost browser request cannot
// leave those actions missing from the journal.

// AI-owned sources are intentionally absent from this client-writable list.
const SOURCES = ["Crossref", "OpenAlex", "Web search (Brave) + AI", "Manual"];
const clip = (value, max) => String(value ?? "").trim().slice(0, max);

export function autofillHistoryRouter({ pool }) {
  const router = Router();

  router.use((req, res, next) =>
    req.user?.role === "teacher"
      ? next()
      : res.status(403).json({ error: "Faculty access required" }),
  );

  router.get("/history", async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id,created_at,action,source,model,input_type,input_value,field,value,format,response_bytes,result_count,source_url,status
       FROM autofill_events WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 500`,
      [req.user.id],
    );
    res.json({ events: rows });
  });

  router.post("/history", async (req, res) => {
    const v = z
      .object({
        action: z.enum(["lookup", "apply", "import", "add"]),
        source: z.enum(SOURCES),
        input_type: z.enum(["doi", "orcid", "openalex_id", "name", "none"]),
        input_value: z.string().trim().max(300).default(""),
        field: z.string().trim().max(300).default(""),
        value: z.string().trim().max(300).default(""),
        format: z.string().trim().max(60).default(""),
        response_bytes: z.number().int().min(0).max(50000000).default(0),
        result_count: z.number().int().min(0).max(10000).default(1),
        source_url: z.string().trim().max(500).default(""),
        status: z.enum(["ok", "partial", "not_found", "failed", "not_configured"]).default("ok"),
      })
      .strict()
      .parse(req.body);
    await pool.query(
      `INSERT INTO autofill_events(owner_id,action,source,input_type,input_value,field,value,format,response_bytes,result_count,source_url,status)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        req.user.id,
        v.action,
        v.source,
        v.input_type,
        clip(v.input_value, 300),
        clip(v.field, 300),
        clip(v.value, 300),
        clip(v.format, 60),
        v.response_bytes,
        v.result_count,
        clip(v.source_url, 500),
        v.status,
      ],
    );
    res.status(201).json({ ok: true });
  });

  return router;
}
