import { Router } from "express";
import { readFileSync } from "node:fs";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { importPublications } from "./scholarly.js";
import { discoverOpenAlex, fetchOpenAlexWorkById } from "./scholarly-discovery.js";
import { publicationResourcesRouter } from "./publication-resources.js";
import { recordAudit, listAudit } from "./audit.js";
import { ORCID_ID } from "./orcid-public.js";
import {
  AGENT_SCOPE,
  addAgentSuggestion,
  dismissAgentSuggestion,
  readAgentSuggestions,
} from "./agent-suggestions.js";
import {
  EXPERT_SCOPE,
  buildCoauthorGraph,
  refreshResearchVector,
  searchExperts,
} from "./research.js";
export const profileSchema = JSON.parse(
  readFileSync(
    new URL("../../../schema/profile_schema.json", import.meta.url),
    "utf8",
  ),
);
function fieldValidator(field) {
  let rule;
  if (field.type === "number" || field.type === "year") {
    rule = z
      .number()
      .finite()
      .min(field.min ?? 1800)
      .max(field.max ?? 2200);
    if (field.type === "year") rule = rule.int();
  } else if (field.type === "date") rule = z.iso.date();
  else rule = z.string().trim().max(300);
  if (field.key === "orcid")
    rule = z.string().regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/);
  if (field.key === "openalex_id") rule = z.string().regex(/^A\d+$/);
  if (field.required && field.type === undefined) rule = rule.min(1);
  return field.required ? rule : z.union([rule, z.literal("")]).optional();
}
const objectFor = (fields) =>
  z
    .object(Object.fromEntries(fields.map((f) => [f.key, fieldValidator(f)])))
    .strict();
const profileInput = z
  .object({
    revision: z.number().int().nonnegative(),
    details: objectFor(profileSchema.fields),
    ...Object.fromEntries(
      Object.entries(profileSchema.collections).map(([key, c]) => [
        key,
        // Sections added later stay optional, so older clients never erase them.
        ["employment", "projects", "materials"].includes(key)
          ? z.array(objectFor(c.fields)).max(200).optional()
          : z.array(objectFor(c.fields)).max(100),
      ]),
    ),
  })
  .strict();
const publicationInput = z
  .object({
    title: z.string().trim().min(1).max(500),
    year: z.number().int().min(1800).max(2200).nullable(),
    doi: z
      .string()
      .trim()
      .max(300)
      .refine(
        (v) => !v || /^10\.\d{4,9}\/\S+$/i.test(v),
        "Use a DOI such as 10.1234/example",
      )
      .transform((v) => v.toLowerCase() || null),
    venue: z.string().trim().max(300),
    authors: z.string().trim().max(2000),
    abstract: z.string().trim().max(5000).optional(),
    source: z.enum(["manual", "openalex"]).default("manual"),
  })
  .strict();
// Comparison keys for duplicate checks. Stored DOIs are already lower-case.
function normalizeTitle(value) {
  return String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
function normalizeDoi(value) {
  return String(value || "").trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "");
}
const discoveryInput = z.discriminatedUnion("searchBy", [
  z.object({
    searchBy: z.literal("name"),
    value: z.string().trim().min(3).max(120),
    allowPublicLookup: z.literal(true),
  }).strict(),
  z.object({
    searchBy: z.literal("orcid"),
    value: z.string().regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/),
    allowPublicLookup: z.literal(true),
  }).strict(),
  z.object({
    searchBy: z.literal("author_id"),
    value: z.string().regex(/^A\d+$/),
    allowPublicLookup: z.literal(true),
  }).strict(),
]);
const confirmDiscoveryInput = z.object({
  workId: z.string().regex(/^W\d+$/),
  allowPublicLookup: z.literal(true),
  confirmAdd: z.literal(true),
}).strict();
const publicationKey = (value) => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
export function csvCell(value) {
  let s = String(value ?? "");
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
export function snapshotCsv(snapshot) {
  const rows = [
    ["UniBridgeAI draft export", snapshot.template_id],
    ["Template version", snapshot.template_version],
    ["Account name", snapshot.name],
    ["Work email", snapshot.email],
  ];
  for (const [section, value] of Object.entries(snapshot.data)) {
    rows.push([], [section]);
    if (Array.isArray(value))
      for (const [i, item] of value.entries())
        for (const [key, v] of Object.entries(item)) rows.push([i + 1, key, v]);
    else for (const [key, v] of Object.entries(value)) rows.push([key, v]);
  }
  return "\uFEFF" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n");
}
export function facultyRouter(pool, { fetcher = fetch, research = null } = {}) {
  const router = Router();
  const importing = new Set();
  // Keeps the owner's search vector current. Failures (for example the local
  // model being offline) never block saving the record itself.
  const refreshResearch = (userId) =>
    research
      ? refreshResearchVector(pool, research, userId).catch(() => "unavailable")
      : Promise.resolve("unavailable");
  router.use((req, res, next) =>
    req.user.role === "teacher"
      ? next()
      : res.status(403).json({ error: "Faculty access required" }),
  );
  router.get("/schema", (req, res) => res.json(profileSchema));
  router.use("/publications", publicationResourcesRouter(pool));
  router.get("/profile", async (req, res) => {
    const { rows } = await pool.query(
      "SELECT details,education,training,awards,employment,projects,materials,revision,updated_at FROM faculty_profiles WHERE user_id=$1",
      [req.user.id],
    );
    res.json({
      profile: rows[0] || {
        details: {},
        education: [],
        training: [],
        awards: [],
        employment: [],
        projects: [],
        materials: [],
        revision: 0,
      },
    });
  });
  router.put("/profile", async (req, res) => {
    const v = profileInput.parse(req.body);
    const { rows } = await pool.query(
      `INSERT INTO faculty_profiles(user_id,details,education,training,awards,employment,projects,materials)
      SELECT $1,$2::jsonb,$3::jsonb,$4::jsonb,$5::jsonb,COALESCE($7::jsonb,'[]'),COALESCE($8::jsonb,'[]'),COALESCE($9::jsonb,'[]') WHERE $6=0 OR EXISTS(SELECT 1 FROM faculty_profiles WHERE user_id=$1)
      ON CONFLICT(user_id) DO UPDATE SET details=EXCLUDED.details,education=EXCLUDED.education,training=EXCLUDED.training,awards=EXCLUDED.awards,
        employment=COALESCE($7::jsonb,faculty_profiles.employment),projects=COALESCE($8::jsonb,faculty_profiles.projects),materials=COALESCE($9::jsonb,faculty_profiles.materials),
        revision=faculty_profiles.revision+1,updated_at=now()
      WHERE faculty_profiles.revision=$6 RETURNING details,education,training,awards,employment,projects,materials,revision,updated_at`,
      [
        req.user.id,
        JSON.stringify(v.details),
        JSON.stringify(v.education),
        JSON.stringify(v.training),
        JSON.stringify(v.awards),
        v.revision,
        v.employment ? JSON.stringify(v.employment) : null,
        v.projects ? JSON.stringify(v.projects) : null,
        v.materials ? JSON.stringify(v.materials) : null,
      ],
    );
    if (!rows.length)
      return res
        .status(409)
        .json({
          error: "Profile changed in another session. Reload before saving.",
        });
    res.json({ profile: rows[0] });
  });
  router.get("/publications", async (req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM publications WHERE owner_id=$1 ORDER BY year DESC NULLS LAST,created_at DESC",
      [req.user.id],
    );
    res.json({ publications: rows });
  });
  // Advisory check before a manual save: same DOI, or same title (case and
  // punctuation ignored) with a compatible year. POST /publications is unchanged;
  // the teacher decides whether to save anyway.
  router.get("/publications/similar", async (req, res) => {
    const q = z
      .object({
        title: z.string().trim().max(500).default(""),
        doi: z.string().trim().max(300).default(""),
        year: z.string().trim().max(4).default(""),
      })
      .parse(req.query);
    const title = normalizeTitle(q.title);
    const doi = normalizeDoi(q.doi);
    const year = Number.parseInt(q.year, 10) || null;
    if (!title && !doi) return res.json({ similar: [] });
    const { rows } = await pool.query(
      "SELECT id,title,year,doi,verification_status FROM publications WHERE owner_id=$1 ORDER BY year DESC NULLS LAST,created_at DESC LIMIT 2000",
      [req.user.id],
    );
    const similar = rows
      .filter(
        (p) =>
          (doi && normalizeDoi(p.doi) === doi) ||
          (title &&
            normalizeTitle(p.title) === title &&
            (!year || !p.year || p.year === year)),
      )
      .slice(0, 5);
    res.json({ similar });
  });
  // Explicit, read-only discovery. A name first resolves possible authors;
  // the user then picks an author ID (or supplies an ORCID) to see works.
  router.post("/publications/discover", rateLimit({
    windowMs: 60_000,
    limit: 6,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }), async (req, res) => {
    const input = discoveryInput.parse(req.body);
    const { rows: consent } = await pool.query(
      "SELECT granted FROM data_access WHERE owner_id=$1 AND scope='scholarly_discovery'",
      [req.user.id],
    );
    if (!consent[0]?.granted)
      return res.status(403).json({ error: "Allow scholarly discovery before searching OpenAlex." });
    let found;
    try {
      found = await discoverOpenAlex(input, fetcher);
    } catch (error) {
      const status = error.upstreamStatus;
      const message = status === 429 ? "OpenAlex request limit reached. Please retry shortly."
        : status === 400 ? "OpenAlex rejected the search parameters. Please report this search."
        : status === 401 || status === 403 ? "OpenAlex denied this request. The server access configuration needs checking."
        : error.name === "TimeoutError" || error.name === "AbortError" ? "OpenAlex did not respond in time. Please retry."
        : "OpenAlex is unavailable. Try again later.";
      return res.status(status === 429 ? 429 : 503).json({ error: message });
    }
    if (found.publications.length) {
      const { rows } = await pool.query(
        "SELECT title,doi FROM publications WHERE owner_id=$1",
        [req.user.id],
      );
      const knownDoi = new Set(rows.map((row) => String(row.doi || "").toLowerCase()).filter(Boolean));
      const knownTitle = new Set(rows.map((row) => publicationKey(row.title)).filter(Boolean));
      found.publications = found.publications.map((work) => ({
        ...work,
        already_saved: Boolean((work.doi && knownDoi.has(work.doi)) || knownTitle.has(publicationKey(work.title))),
      }));
    }
    res.json(found);
  });
  router.post("/publications/discover/add", rateLimit({
    windowMs: 60_000,
    limit: 12,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }), async (req, res) => {
    const { workId } = confirmDiscoveryInput.parse(req.body);
    const { rows: consent } = await pool.query(
      "SELECT granted FROM data_access WHERE owner_id=$1 AND scope='scholarly_discovery'",
      [req.user.id],
    );
    if (!consent[0]?.granted)
      return res.status(403).json({ error: "Allow scholarly discovery before adding a work." });
    let work;
    try {
      work = await fetchOpenAlexWorkById(workId, fetcher);
    } catch {
      return res.status(503).json({ error: "OpenAlex could not verify this work. Try again later." });
    }
    const { rows } = await pool.query(
      `INSERT INTO publications(owner_id,title,year,doi,venue,authors,source,external_id,source_url,imported_at)
       SELECT $1,$2,$3,$4,$5,$6,'openalex',$7,$8,now()
       WHERE EXISTS (SELECT 1 FROM data_access WHERE owner_id=$1 AND scope='scholarly_discovery' AND granted)
         AND NOT EXISTS (
           SELECT 1 FROM publications WHERE owner_id=$1 AND (
             doi IS NOT NULL AND doi=$4
             OR source='openalex' AND external_id=$7
             OR lower(regexp_replace(btrim(title), '[[:space:]]+', ' ', 'g')) =
                lower(regexp_replace(btrim($2), '[[:space:]]+', ' ', 'g'))
           )
         )
       ON CONFLICT DO NOTHING RETURNING *`,
      [req.user.id, work.title, work.year, work.doi, work.venue, work.authors, work.id, work.source_url],
    );
    if (!rows.length) {
      const { rows: latestConsent } = await pool.query(
        "SELECT granted FROM data_access WHERE owner_id=$1 AND scope='scholarly_discovery'",
        [req.user.id],
      );
      if (!latestConsent[0]?.granted)
        return res.status(403).json({ error: "Allow scholarly discovery before adding a work." });
      return res.status(409).json({ error: "This publication is already saved." });
    }
    res.status(201).json({ publication: rows[0] });
  });
  router.post("/publications", async (req, res) => {
    const v = publicationInput.parse(req.body);
    const { rows } = await pool.query(
      "INSERT INTO publications(owner_id,title,year,doi,venue,authors,source,abstract) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
      [req.user.id, v.title, v.year, v.doi, v.venue, v.authors, v.source, v.abstract ?? ""],
    );
    await recordAudit(pool, { actorId: req.user.id, action: "create", entity: "publication", entityId: rows[0].id });
    await refreshResearch(req.user.id);
    res.status(201).json({ publication: rows[0] });
  });
  router.put("/publications/:id", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const v = publicationInput.parse(req.body);
    const { rows } = await pool.query(
      "UPDATE publications SET title=$3,year=$4,doi=$5,venue=$6,authors=$7,abstract=COALESCE($8,abstract) WHERE id=$1 AND owner_id=$2 RETURNING *",
      [id, req.user.id, v.title, v.year, v.doi, v.venue, v.authors, v.abstract ?? null],
    );
    if (!rows.length)
      return res.status(404).json({ error: "Publication not found" });
    await recordAudit(pool, { actorId: req.user.id, action: "update", entity: "publication", entityId: id });
    await refreshResearch(req.user.id);
    res.json({ publication: rows[0] });
  });
  router.post("/publications/import", async (req, res) => {
    z.object({}).strict().parse(req.body ?? {});
    const { rows } = await pool.query(
      "SELECT details->>'orcid' AS orcid FROM faculty_profiles WHERE user_id=$1",
      [req.user.id],
    );
    const orcid = rows[0]?.orcid;
    if (!orcid)
      return res.status(409).json({
        error: "Save your ORCID in My profile before importing publications.",
      });
    if (importing.has(req.user.id))
      return res.status(429).json({ error: "An import is already running." });
    importing.add(req.user.id);
    try {
      const result = await importPublications(pool, req.user.id, orcid, fetcher);
      if (result.errors.length === 2)
        return res.status(502).json({
          error:
            "ORCID and OpenAlex could not be reached. Check the internet connection and try again.",
          ...result,
        });
      res.json(result);
    } finally {
      importing.delete(req.user.id);
    }
  });
  router.delete("/publications/:id", async (req, res) => {
    const { rows } = await pool.query(
      "DELETE FROM publications WHERE id=$1 AND owner_id=$2 RETURNING id",
      [z.uuid().parse(req.params.id), req.user.id],
    );
    if (!rows.length)
      return res.status(404).json({ error: "Publication not found" });
    await recordAudit(pool, { actorId: req.user.id, action: "delete", entity: "publication", entityId: rows[0].id });
    await refreshResearch(req.user.id);
    res.status(204).end();
  });
  // Research interests, expert search and the co-author graph. Experts are only
  // shown when their owner granted 'expert_search'. Embeddings stay on the local
  // model; this route never calls a cloud provider.
  router.get("/research", async (req, res) => {
    const { rows: [profile] } = await pool.query(
      "SELECT research_interests FROM faculty_profiles WHERE user_id=$1",
      [req.user.id],
    );
    const { rows: [grant] } = await pool.query(
      "SELECT granted FROM data_access WHERE owner_id=$1 AND scope=$2",
      [req.user.id, EXPERT_SCOPE],
    );
    res.json({
      interests: profile?.research_interests ?? "",
      expertSearch: Boolean(grant?.granted),
      embeddings: Boolean(research),
    });
  });
  router.put("/research", async (req, res) => {
    const v = z.object({ interests: z.string().trim().max(1000) }).strict().parse(req.body);
    await pool.query(
      `INSERT INTO faculty_profiles(user_id,research_interests) VALUES($1,$2)
       ON CONFLICT(user_id) DO UPDATE SET research_interests=EXCLUDED.research_interests, updated_at=now()`,
      [req.user.id, v.interests],
    );
    const index = await refreshResearch(req.user.id);
    res.json({ interests: v.interests, index });
  });
  router.get("/experts", async (req, res) => {
    const q = z.string().trim().min(3).max(300).parse(req.query.q ?? "");
    const unavailable = { error: "Expert search needs the local AI model, which is not available right now." };
    if (!research) return res.status(503).json(unavailable);
    try {
      res.json({ experts: await searchExperts(pool, research, req.user.id, q) });
    } catch {
      res.status(503).json(unavailable);
    }
  });
  // Research projects and grants linked to the owner's own publications.
  const projectInput = z
    .object({
      title: z.string().trim().min(1).max(300),
      role: z.string().trim().max(120).default(""),
      funder: z.string().trim().max(200).default(""),
      start_year: z.number().int().min(1800).max(2200).nullable().default(null),
      end_year: z.number().int().min(1800).max(2200).nullable().default(null),
    })
    .strict();
  router.get("/projects", async (req, res) => {
    const { rows } = await pool.query(
      `SELECT p.id,p.title,p.role,p.funder,p.start_year,p.end_year,
              COALESCE((SELECT jsonb_agg(pp.publication_id ORDER BY pp.publication_id)
                        FROM project_publications pp WHERE pp.project_id=p.id), '[]'::jsonb) AS publication_ids
       FROM research_projects p WHERE p.owner_id=$1 ORDER BY p.start_year DESC NULLS LAST, p.title`,
      [req.user.id],
    );
    res.json({ projects: rows });
  });
  router.post("/projects", async (req, res) => {
    const v = projectInput.parse(req.body);
    if (v.start_year && v.end_year && v.end_year < v.start_year)
      return res.status(400).json({ error: "The end year is before the start year." });
    const { rows } = await pool.query(
      `INSERT INTO research_projects(owner_id,title,role,funder,start_year,end_year)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING id,title,role,funder,start_year,end_year`,
      [req.user.id, v.title, v.role, v.funder, v.start_year, v.end_year],
    );
    res.status(201).json({ project: { ...rows[0], publication_ids: [] } });
  });
  router.delete("/projects/:id", async (req, res) => {
    const { rows } = await pool.query(
      "DELETE FROM research_projects WHERE id=$1 AND owner_id=$2 RETURNING id",
      [z.uuid().parse(req.params.id), req.user.id],
    );
    if (!rows.length) return res.status(404).json({ error: "Project not found" });
    res.status(204).end();
  });
  // Links both records only when the same owner holds both.
  router.post("/projects/:id/publications", async (req, res) => {
    const projectId = z.uuid().parse(req.params.id);
    const { publication_id } = z.object({ publication_id: z.uuid() }).strict().parse(req.body);
    const { rows } = await pool.query(
      `INSERT INTO project_publications(project_id,publication_id,owner_id)
       SELECT pr.id,pu.id,$1 FROM research_projects pr, publications pu
       WHERE pr.id=$2 AND pr.owner_id=$1 AND pu.id=$3 AND pu.owner_id=$1
       ON CONFLICT DO NOTHING RETURNING publication_id`,
      [req.user.id, projectId, publication_id],
    );
    if (!rows.length) {
      const { rows: exists } = await pool.query(
        `SELECT 1 FROM project_publications WHERE project_id=$1 AND publication_id=$2 AND owner_id=$3`,
        [projectId, publication_id, req.user.id],
      );
      if (exists.length) return res.json({ ok: true });
      return res.status(404).json({ error: "Project or publication not found" });
    }
    res.status(201).json({ ok: true });
  });
  router.delete("/projects/:id/publications/:publicationId", async (req, res) => {
    const { rows } = await pool.query(
      "DELETE FROM project_publications WHERE project_id=$1 AND publication_id=$2 AND owner_id=$3 RETURNING 1",
      [z.uuid().parse(req.params.id), z.uuid().parse(req.params.publicationId), req.user.id],
    );
    if (!rows.length) return res.status(404).json({ error: "Link not found" });
    res.status(204).end();
  });
  // Suggestions from the nightly assistant check (OpenAlex by ORCID only). A
  // suggestion becomes a publication only when the owner presses Add.
  const workId = z.string().regex(/^W\d+$/);
  router.get("/agent-suggestions", async (req, res) => {
    const { rows: [profile] } = await pool.query(
      "SELECT details->>'orcid' AS orcid FROM faculty_profiles WHERE user_id=$1",
      [req.user.id],
    );
    const { rows: [grant] } = await pool.query(
      "SELECT granted FROM data_access WHERE owner_id=$1 AND scope=$2",
      [req.user.id, AGENT_SCOPE],
    );
    const consent = Boolean(grant?.granted);
    res.json({
      consent,
      orcid: ORCID_ID.test(profile?.orcid || ""),
      suggestions: consent ? await readAgentSuggestions(pool, req.user.id) : [],
    });
  });
  router.post("/agent-suggestions/:id/add", async (req, res) => {
    const id = workId.parse(req.params.id);
    const result = await addAgentSuggestion(pool, req.user.id, id);
    if (result === "not_found") return res.status(404).json({ error: "Suggestion not found." });
    if (result === "duplicate") return res.status(409).json({ error: "This publication is already in your list." });
    await recordAudit(pool, { actorId: req.user.id, action: "create", entity: "publication", entityId: id });
    await refreshResearch(req.user.id);
    res.status(201).json({ ok: true });
  });
  router.post("/agent-suggestions/:id/dismiss", async (req, res) => {
    const id = workId.parse(req.params.id);
    if (!(await dismissAgentSuggestion(pool, req.user.id, id)))
      return res.status(404).json({ error: "Suggestion not found." });
    res.json({ ok: true });
  });
  router.get("/coauthors", async (req, res) => {
    const { rows } = await pool.query(
      "SELECT id,authors FROM publications WHERE owner_id=$1 AND verification_status<>'rejected' AND authors<>''",
      [req.user.id],
    );
    res.json(buildCoauthorGraph(rows));
  });
  // Spellings of the teacher's own name (Latin, Cyrillic, transliterations). The
  // list is for matching and review; nothing is merged or published from it.
  router.get("/name-variants", async (req, res) => {
    const { rows } = await pool.query(
      "SELECT id,variant FROM faculty_name_variants WHERE owner_id=$1 ORDER BY lower(variant)",
      [req.user.id],
    );
    res.json({ variants: rows });
  });
  router.post("/name-variants", async (req, res) => {
    const v = z.object({ variant: z.string().trim().min(1).max(200) }).strict().parse(req.body);
    let row;
    try {
      ({ rows: [row] } = await pool.query(
        "INSERT INTO faculty_name_variants(owner_id,variant) VALUES($1,$2) RETURNING id,variant",
        [req.user.id, v.variant],
      ));
    } catch (error) {
      if (error.code === "23505")
        return res.status(409).json({ error: "This spelling is already saved." });
      throw error;
    }
    await recordAudit(pool, { actorId: req.user.id, action: "create", entity: "name_variant", entityId: row.id });
    res.status(201).json({ variant: row });
  });
  router.delete("/name-variants/:id", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { rows } = await pool.query(
      "DELETE FROM faculty_name_variants WHERE id=$1 AND owner_id=$2 RETURNING id",
      [id, req.user.id],
    );
    if (!rows.length)
      return res.status(404).json({ error: "Name spelling not found" });
    await recordAudit(pool, { actorId: req.user.id, action: "delete", entity: "name_variant", entityId: id });
    res.status(204).end();
  });
  // The teacher's own change journal, newest first.
  router.get("/audit", async (req, res) => {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 200);
    res.json({ events: await listAudit(pool, req.user.id, limit) });
  });
  router.get("/exports", async (req, res) => {
    const { rows } = await pool.query(
      "SELECT id,template_id,template_version,created_at FROM department_exports WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 100",
      [req.user.id],
    );
    res.json({ exports: rows });
  });
  router.post("/exports", async (req, res) => {
    const { template_id } = z
      .object({ template_id: z.enum(profileSchema.templates.map((t) => t.id)) })
      .strict()
      .parse(req.body);
    const template = profileSchema.templates.find((t) => t.id === template_id);
    const { rows } = await pool.query(
      `SELECT p.*,COALESCE((SELECT jsonb_agg(jsonb_build_object('title',title,'year',year,'doi',doi,'venue',venue,'authors',authors,'source',source,'verification_status',verification_status) ORDER BY year DESC NULLS LAST,created_at) FROM publications WHERE owner_id=$1),'[]'::jsonb) AS publications FROM faculty_profiles p WHERE user_id=$1`,
      [req.user.id],
    );
    if (!rows.length)
      return res
        .status(409)
        .json({
          error: "Save your faculty profile before generating an export",
        });
    const snapshot = {
      template_id,
      template_version: template.version,
      name: req.user.name,
      email: req.user.email,
      profile_revision: rows[0].revision,
      data: Object.fromEntries(template.sections.map((s) => [s, rows[0][s]])),
    };
    const result = await pool.query(
      "INSERT INTO department_exports(owner_id,template_id,template_version,snapshot) VALUES($1,$2,$3,$4::jsonb) RETURNING id,template_id,template_version,created_at",
      [req.user.id, template_id, template.version, JSON.stringify(snapshot)],
    );
    res.status(201).json({ export: result.rows[0] });
  });
  router.get("/exports/:id/download", async (req, res) => {
    const format = z.enum(["json", "csv"]).parse(req.query.format || "csv");
    const id = z.uuid().parse(req.params.id);
    const { rows } = await pool.query(
      "SELECT snapshot FROM department_exports WHERE id=$1 AND owner_id=$2",
      [id, req.user.id],
    );
    if (!rows.length)
      return res.status(404).json({ error: "Export not found" });
    res.attachment(`unibridge-${id}.${format}`);
    if (format === "json") res.json(rows[0].snapshot);
    else res.type("text/csv").send(snapshotCsv(rows[0].snapshot));
  });
  return router;
}
