import { normalizeDoi } from "./scholarly.js";

// A discovery request is deliberately limited to one OpenAlex page. Names can
// refer to several people, so name search returns authors for the user to
// choose; only a selected author ID or ORCID returns publication candidates.
const AUTHOR_LIMIT = 5;
const WORK_LIMIT = 25;
const OPENALEX_ID = /^https:\/\/openalex\.org\/(A\d+|W\d+)$/;
const ORCID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;

const clip = (value, max) =>
  typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : "";

function entityUrl(value, kind) {
  const match = typeof value === "string" && value.match(OPENALEX_ID);
  return match && match[1].startsWith(kind) ? value : null;
}

async function getJson(url, fetcher) {
  const response = await fetcher(url, {
    headers: { Accept: "application/json", "User-Agent": "UniBridgeAI/0.1" },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const error = new Error(`OpenAlex returned HTTP ${response.status}`);
    error.upstreamStatus = response.status;
    throw error;
  }
  return response.json();
}

async function getResults(url, fetcher) {
  const body = await getJson(url, fetcher);
  if (!Array.isArray(body?.results)) throw new Error("Invalid OpenAlex response");
  return body;
}

// Re-read a single selected work before saving. A client-supplied title, DOI or
// source URL is never trusted as publication metadata.
export async function fetchOpenAlexWorkById(workId, fetcher = fetch) {
  if (!/^W\d+$/.test(workId)) throw new Error("Invalid OpenAlex work ID");
  const url = new URL(`https://api.openalex.org/works/${workId}`);
  url.searchParams.set("select", "id,doi,display_name,publication_year,primary_location,authorships");
  const candidate = workCandidate(await getJson(url, fetcher));
  if (!candidate || candidate.id !== workId) throw new Error("Invalid OpenAlex work");
  return candidate;
}

function authorCandidate(author) {
  const source_url = entityUrl(author?.id, "A");
  const name = clip(author?.display_name, 200);
  if (!source_url || !name) return null;
  const orcid = String(author.orcid || "").replace(/^https:\/\/orcid\.org\//i, "");
  return {
    id: source_url.slice("https://openalex.org/".length),
    name,
    orcid: ORCID.test(orcid) ? orcid : null,
    works_count: Number.isSafeInteger(author.works_count) && author.works_count >= 0
      ? author.works_count : null,
    institutions: (Array.isArray(author.last_known_institutions)
      ? author.last_known_institutions : [])
      .map((item) => clip(item?.display_name, 150)).filter(Boolean).slice(0, 3),
    source: "openalex",
    source_url,
  };
}

function workCandidate(work) {
  const source_url = entityUrl(work?.id, "W");
  const title = clip(work?.display_name, 500);
  if (!source_url || !title) return null;
  const publication_year = Number(work.publication_year);
  return {
    id: source_url.slice("https://openalex.org/".length),
    title,
    year: Number.isInteger(publication_year) && publication_year >= 1800 && publication_year <= 2200
      ? publication_year : null,
    doi: normalizeDoi(work.doi),
    venue: clip(work.primary_location?.source?.display_name, 300),
    authors: clip((Array.isArray(work.authorships) ? work.authorships : [])
      .map((entry) => entry?.author?.display_name).filter(Boolean).join(", "), 2000),
    source: "openalex",
    source_url,
  };
}

// OpenAlex represents the abstract as a word -> word positions index.
function abstractText(index) {
  const words = [];
  for (const [word, positions] of Object.entries(index || {})) {
    if (!Array.isArray(positions)) continue;
    for (const i of positions) if (Number.isInteger(i) && i >= 0 && i < 5000) words[i] = word;
  }
  const text = words.filter(Boolean).join(" ");
  return text.length <= 5000 ? text : "";
}

export async function discoverOpenAlex(input, fetcher = fetch, { includeAbstract = false } = {}) {
  const authors = [];
  const publications = [];
  const url = new URL(input.searchBy === "name"
    ? "https://api.openalex.org/authors"
    : "https://api.openalex.org/works");
  if (input.searchBy === "name") {
    url.searchParams.set("search", input.value);
    url.searchParams.set("per_page", String(AUTHOR_LIMIT));
    url.searchParams.set("select", "id,display_name,orcid,works_count,last_known_institutions");
  } else {
    url.searchParams.set("filter", input.searchBy === "orcid"
      ? `authorships.author.orcid:${input.value}`
      : `authorships.author.id:${input.value}`);
    url.searchParams.set("per_page", String(WORK_LIMIT));
    url.searchParams.set("sort", "publication_date:desc");
    url.searchParams.set("select", "id,doi,display_name,publication_year,primary_location,authorships" +
      (includeAbstract ? ",abstract_inverted_index" : ""));
  }
  const body = await getResults(url, fetcher);
  if (input.searchBy === "name")
    authors.push(...body.results.slice(0, AUTHOR_LIMIT).map(authorCandidate).filter(Boolean));
  else for (const work of body.results.slice(0, WORK_LIMIT)) {
    const candidate = workCandidate(work);
    if (!candidate) continue;
    if (includeAbstract) candidate.abstract = abstractText(work.abstract_inverted_index);
    publications.push(candidate);
  }
  return {
    source: "openalex",
    search_by: input.searchBy,
    authors,
    publications,
    total_results: Number.isSafeInteger(body.meta?.count) && body.meta.count >= 0
      ? body.meta.count : null,
    first_page_only: true,
  };
}
