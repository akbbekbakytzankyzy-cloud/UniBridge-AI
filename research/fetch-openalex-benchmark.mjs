// Fetch a local-only real-publication benchmark from OpenAlex.
// The raw author IDs and gold labels stay under research/real-data/ (gitignored).
import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = resolve(HERE, "real-data");
const OUTPUT = resolve(OUTPUT_DIR, "openalex-aitu-v1.json");
const INSTITUTION = "I4405257690";
const BASE = "https://api.openalex.org";
const REQUEST_HEADERS = { "User-Agent": "UniBridgeAI-Research-Benchmark/1.0 (local research evaluation)" };
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function getJson(url) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const text = execFileSync("curl", [
        "--fail", "--silent", "--show-error", "--location", "--max-time", "30",
        "--user-agent", REQUEST_HEADERS["User-Agent"], String(url),
      ], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
      return JSON.parse(text);
    } catch (error) {
      if (attempt === 3) throw new Error(`OpenAlex request failed: ${error.message}`);
    }
    await sleep(500 * (attempt + 1));
  }
}

function abstractFromIndex(index) {
  if (!index || typeof index !== "object") return "";
  const words = [];
  for (const [word, positions] of Object.entries(index)) {
    for (const position of positions || []) words[position] = word;
  }
  return words.filter(Boolean).join(" ").slice(0, 5000);
}

function deterministicSample(items, count, seed) {
  const pool = [...items];
  let state = seed >>> 0;
  const random = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

const institutionUrl = new URL(`${BASE}/institutions/${INSTITUTION}`);
const institution = await getJson(institutionUrl);
const workResults = [];
for (let page = 1; page <= 10 && workResults.length < 1000; page++) {
  const url = new URL(`${BASE}/works`);
  url.searchParams.set("filter", `institutions.id:${INSTITUTION},from_publication_date:2018-01-01,to_publication_date:2025-12-31`);
  url.searchParams.set("sort", "publication_date:desc");
  url.searchParams.set("per-page", "100");
  url.searchParams.set("page", String(page));
  const payload = await getJson(url);
  workResults.push(...payload.results);
  if (payload.results.length < 100) break;
}

const authors = new Map();
const eligibleWorks = [];
for (const work of workResults) {
  const aituAuthors = (work.authorships || []).filter((authorship) =>
    (authorship.institutions || []).some((item) => item.id === `https://openalex.org/${INSTITUTION}`),
  );
  for (const authorship of aituAuthors) {
    const author = authorship.author;
    if (!author?.id || !author.display_name) continue;
    const current = authors.get(author.id) || {
      author_id: author.id,
      name: author.display_name,
      orcid: author.orcid || null,
      work_count: author.works_count || 0,
      research_areas: [],
    };
    for (const concept of work.concepts || []) {
      if (concept.level <= 1 && concept.display_name && !current.research_areas.includes(concept.display_name)) {
        current.research_areas.push(concept.display_name);
      }
    }
    current.research_areas = current.research_areas.slice(0, 8);
    authors.set(author.id, current);
  }
  if (work.title && aituAuthors.length && work.publication_year >= 2018 && work.publication_year <= 2025) {
    eligibleWorks.push(work);
  }
}

const recordList = [...authors.values()];
if (recordList.length < 40) throw new Error(`Only ${recordList.length} distinct AITU-affiliated authors found; refusing to pad with synthetic data.`);
const records = recordList.slice(0, 50).map((author, index) => ({
  record_id: `author-${String(index + 1).padStart(3, "0")}`,
  display_name: author.name,
  research_areas: author.research_areas,
  department: "Astana IT University (OpenAlex affiliation)",
  gold_author_id: author.author_id,
}));
const recordByAuthorId = new Map(records.map((record) => [record.gold_author_id, record]));

const worksWithCandidateAuthor = eligibleWorks.filter((work) =>
  (work.authorships || []).some((authorship) => recordByAuthorId.has(authorship.author?.id)),
);
const chosenWorks = deterministicSample(worksWithCandidateAuthor, Math.min(25, worksWithCandidateAuthor.length), 20260620);
if (chosenWorks.length < 20) throw new Error(`Only ${chosenWorks.length} eligible works found; refusing to pad with synthetic data.`);

const documents = chosenWorks.map((work, index) => {
  const authorships = (work.authorships || []).map((authorship) => ({
    name: authorship.author?.display_name || "",
    author_id: authorship.author?.id || null,
    institutions: (authorship.institutions || []).map((item) => item.display_name).filter(Boolean),
  }));
  const concepts = (work.concepts || []).filter((concept) => concept.level <= 2).slice(0, 8).map((concept) => concept.display_name);
  return {
    document_id: `work-${String(index + 1).padStart(3, "0")}`,
    openalex_work_id: work.id,
    title: work.title,
    year: work.publication_year,
    authors: authorships.map((author) => author.name),
    affiliation: "Astana IT University",
    venue: work.primary_location?.source?.display_name || "",
    doi: work.doi || "",
    url: work.doi || work.id,
    abstract: abstractFromIndex(work.abstract_inverted_index),
    research_areas: concepts,
    evidence_profile: work.doi ? "doi" : "openalex-record",
    gold_authorships: authorships.map(({ author_id }) => author_id).filter(Boolean),
  };
});

const pairs = [];
let pairCounter = 0;
for (const document of documents) {
  const positiveIds = document.gold_authorships.filter((id) => recordByAuthorId.has(id));
  const targetId = positiveIds[0];
  const target = records.find((record) => record.gold_author_id === targetId);
  if (!target) continue;
  const excludedIds = new Set(document.gold_authorships);
  const negatives = records.filter((record) => !excludedIds.has(record.gold_author_id));
  const targetSurname = target.display_name.split(/\s+/).at(-1)?.toLocaleLowerCase() || "";
  const hard = negatives.filter((record) => record.display_name.split(/\s+/).at(-1)?.toLocaleLowerCase() === targetSurname);
  const similar = [...hard, ...negatives.filter((record) => !hard.includes(record))];
  const selectedNegatives = similar.slice(0, 4);
  if (selectedNegatives.length < 4) continue;
  for (const record of [target, ...selectedNegatives]) {
    pairCounter++;
    pairs.push({
      pair_id: `pair-${String(pairCounter).padStart(4, "0")}`,
      record_id: record.record_id,
      document_id: document.document_id,
      label_match: record.gold_author_id === targetId,
    });
  }
}

const corpus = {
  schema: "unibridge-openalex-publication-matching-v1",
  synthetic: false,
  provenance: {
    source: "OpenAlex public API",
    institution_id: `https://openalex.org/${INSTITUTION}`,
    institution_name: institution.display_name,
    institution_ror: institution.ror,
    fetched_at: new Date().toISOString(),
    work_query: `institutions.id:${INSTITUTION},from_publication_date:2018-01-01,to_publication_date:2025-12-31`,
    query_pages: Math.ceil(workResults.length / 100),
    rights_note: "Metadata is fetched from the public OpenAlex API. Review OpenAlex attribution and reuse terms before publication or redistribution.",
  },
  counts: {
    fetched_works: workResults.length,
    distinct_affiliated_authors: recordList.length,
    records: records.length,
    documents: documents.length,
    labeled_pairs: pairs.length,
    positive_pairs: pairs.filter((pair) => pair.label_match).length,
    negative_pairs: pairs.filter((pair) => !pair.label_match).length,
  },
  records,
  documents,
  pairs,
};

await mkdir(OUTPUT_DIR, { recursive: true });
await writeFile(OUTPUT, `${JSON.stringify(corpus, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ output: OUTPUT, ...corpus.counts, source: corpus.provenance }, null, 2));
