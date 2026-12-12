import { createHash } from "node:crypto";

// Research discovery helpers. Everything here reads only the owner's own
// academic text (interests, publication titles, venues, abstracts). HR and
// contact fields are never embedded. Other faculty see an owner in expert
// search only after that owner grants the 'expert_search' access scope.

export const EXPERT_SCOPE = "expert_search";
export const VECTOR_DIMENSIONS = 1024;
const MAX_TEXT = 6000;
const MAX_PUBLICATIONS = 100;
const MIN_SCORE = 0.3;
const MAX_RESULTS = 10;
const MAX_AUTHORS_PER_WORK = 30;
const MAX_GRAPH_NODES = 80;

export function toVectorLiteral(values) {
  return `[${values.map((v) => Number(v)).join(",")}]`;
}

export function buildResearchText({ interests = "", publications = [], projects = [] }) {
  const parts = [];
  if (interests.trim()) parts.push(`Research interests: ${interests.trim()}`);
  const projectTitles = projects.map((p) => (p.title || "").trim()).filter(Boolean);
  if (projectTitles.length) parts.push(`Projects and grants: ${projectTitles.join("; ")}`);
  for (const p of publications) {
    const line = [p.title, p.venue, p.abstract].map((x) => (x || "").trim()).filter(Boolean).join(". ");
    if (line) parts.push(line);
  }
  return parts.join("\n").slice(0, MAX_TEXT);
}

// Re-embeds the owner's profile vector only when its source text changed.
// Returns "empty", "current", "updated" or "unavailable". Never throws for a
// missing or failing local model; the caller decides what to show.
export async function refreshResearchVector(pool, embedder, userId) {
  const { rows: [profile] } = await pool.query(
    "SELECT research_interests FROM faculty_profiles WHERE user_id=$1",
    [userId],
  );
  const { rows: publications } = await pool.query(
    `SELECT title,venue,abstract FROM publications
     WHERE owner_id=$1 AND verification_status<>'rejected'
     ORDER BY year DESC NULLS LAST, created_at DESC LIMIT $2`,
    [userId, MAX_PUBLICATIONS],
  );
  const { rows: projects } = await pool.query(
    "SELECT title FROM research_projects WHERE owner_id=$1 ORDER BY start_year DESC NULLS LAST, title LIMIT 30",
    [userId],
  );
  const text = buildResearchText({ interests: profile?.research_interests ?? "", publications, projects });
  if (!text.trim()) {
    await pool.query("DELETE FROM faculty_research_vectors WHERE owner_id=$1", [userId]);
    return "empty";
  }
  const hash = createHash("sha256").update(text).digest("hex");
  const { rows: [current] } = await pool.query(
    "SELECT source_hash,model FROM faculty_research_vectors WHERE owner_id=$1",
    [userId],
  );
  if (current?.source_hash === hash && current.model === embedder?.model) return "current";
  if (!embedder) return "unavailable";
  let vector;
  try {
    [vector] = await embedder.embed([text]);
  } catch {
    return "unavailable";
  }
  if (!Array.isArray(vector) || vector.length !== VECTOR_DIMENSIONS) return "unavailable";
  await pool.query(
    `INSERT INTO faculty_research_vectors(owner_id,source_hash,model,embedding)
     VALUES($1,$2,$3,$4::vector)
     ON CONFLICT(owner_id) DO UPDATE SET source_hash=EXCLUDED.source_hash,
       model=EXCLUDED.model, embedding=EXCLUDED.embedding, updated_at=now()`,
    [userId, hash, embedder.model, toVectorLiteral(vector)],
  );
  return "updated";
}

function snippet(text, length) {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  return clean.length > length ? `${clean.slice(0, length - 1)}…` : clean;
}

// Only owners who granted 'expert_search' with a stored vector can appear.
// The requester is excluded. Results below MIN_SCORE are not shown.
export async function searchExperts(pool, embedder, userId, query) {
  const [queryVector] = await embedder.embed([query]);
  if (!Array.isArray(queryVector) || queryVector.length !== VECTOR_DIMENSIONS)
    throw new Error("Unexpected query embedding");
  const literal = toVectorLiteral(queryVector);
  const { rows } = await pool.query(
    `SELECT u.name, p.research_interests, 1 - (v.embedding <=> $2::vector) AS score
     FROM faculty_research_vectors v
     JOIN users u ON u.id = v.owner_id AND u.role = 'teacher'
     JOIN faculty_profiles p ON p.user_id = v.owner_id
     JOIN data_access a ON a.owner_id = v.owner_id AND a.scope = $3 AND a.granted
     WHERE v.owner_id <> $1 AND v.model = $4
     ORDER BY v.embedding <=> $2::vector
     LIMIT 50`,
    [userId, literal, EXPERT_SCOPE, embedder.model],
  );
  return rows
    .map((r) => ({ name: r.name, interests: snippet(r.research_interests, 240), score: Math.round(Number(r.score) * 100) / 100 }))
    .filter((r) => r.score >= MIN_SCORE)
    .slice(0, MAX_RESULTS);
}

// Splits a stored author string. Semicolons win when present; otherwise commas.
// This is approximate: "Smith, J." style names are split at the comma.
export function splitAuthors(text) {
  const raw = String(text || "");
  const parts = raw.includes(";") ? raw.split(";") : raw.split(",");
  const names = [];
  for (const part of parts) {
    const name = part.replace(/\s+/g, " ").trim();
    if (name.length >= 2 && name.length <= 120 && !/^et al\.?$/i.test(name)) names.push(name);
  }
  return names.slice(0, MAX_AUTHORS_PER_WORK);
}

// Co-author graph from the owner's own publication list. Nodes are authors
// who appear on at least one work; edges count shared works.
export function buildCoauthorGraph(publications, limit = MAX_GRAPH_NODES) {
  const display = new Map();
  const counts = new Map();
  const pairs = new Map();
  // Ids of the owner's publications each co-author appears on (for filtering the list).
  const works = new Map();
  for (const p of publications) {
    const keys = [];
    for (const name of splitAuthors(p.authors)) {
      const key = name.toLocaleLowerCase();
      if (!display.has(key)) display.set(key, name);
      if (!keys.includes(key)) keys.push(key);
    }
    for (const key of keys) {
      counts.set(key, (counts.get(key) || 0) + 1);
      if (p.id !== undefined) works.set(key, [...(works.get(key) || []), p.id]);
    }
    for (let i = 0; i < keys.length; i += 1)
      for (let j = i + 1; j < keys.length; j += 1) {
        const pair = keys[i] < keys[j] ? `${keys[i]}\u0000${keys[j]}` : `${keys[j]}\u0000${keys[i]}`;
        pairs.set(pair, (pairs.get(pair) || 0) + 1);
      }
  }
  const kept = [...counts.entries()].sort((a, b) => b[1] - a[1] || display.get(a[0]).localeCompare(display.get(b[0]))).slice(0, limit);
  const ids = new Map(kept.map(([key], index) => [key, index + 1]));
  const nodes = kept.map(([key, count]) => ({ id: ids.get(key), label: display.get(key), count, publication_ids: works.get(key) || [] }));
  const edges = [];
  for (const [pair, weight] of pairs) {
    const [a, b] = pair.split("\u0000");
    if (ids.has(a) && ids.has(b)) edges.push({ from: ids.get(a), to: ids.get(b), weight });
  }
  return { nodes, edges };
}
