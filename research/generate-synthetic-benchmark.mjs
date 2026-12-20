// Reproducible, fully synthetic publication-to-faculty matching corpus.
// It contains no actual names, ORCIDs, DOI records, or university data.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUTPUT = resolve(HERE, "data/synthetic-matching-v1.json");
const SEED = 20261211;
let randomState = SEED >>> 0;
function random() {
  randomState = (1664525 * randomState + 1013904223) >>> 0;
  return randomState / 2 ** 32;
}
const pick = (values) => values[Math.floor(random() * values.length)];

const departments = [
  "Synthetic Department of Computing",
  "Synthetic Department of Data Science",
  "Synthetic Department of Cybersecurity",
  "Synthetic Department of Mathematics",
  "Synthetic Department of Engineering",
];
const topics = [
  "reproducible data analysis",
  "privacy-preserving machine learning",
  "accessible educational systems",
  "secure research infrastructure",
  "reliable knowledge graphs",
  "human review of automated decisions",
  "multilingual information retrieval",
  "energy-aware model evaluation",
];

const records = Array.from({ length: 40 }, (_, index) => {
  const n = String(index + 1).padStart(2, "0");
  return {
    record_id: `SYN-REC-${n}`,
    display_name: `Researcher R${n}`,
    name_variants: [`R. Researcher ${n}`, `Researcher ${n}`, `Зерттеуші R${n}`],
    department: departments[index % departments.length],
    research_areas: [topics[index % topics.length], topics[(index + 3) % topics.length]],
    synthetic_registry_id: `SYN-AUTHOR-${n}`,
  };
});

const documents = Array.from({ length: 25 }, (_, index) => {
  const targetIndex = (index * 7 + 3) % records.length;
  const target = records[targetIndex];
  const variantIndex = index % target.name_variants.length;
  const authorName = target.name_variants[variantIndex];
  const identifierPresent = index % 5 === 0;
  const affiliationPresent = index % 7 !== 0;
  const coauthor = `Synthetic Collaborator C${String(index + 1).padStart(2, "0")}`;
  const topic = topics[(index * 3 + 1) % topics.length];
  return {
    document_id: `SYN-DOC-${String(index + 1).padStart(2, "0")}`,
    title: `Synthetic study ${String(index + 1).padStart(2, "0")}: ${topic}`,
    year: 2019 + (index % 8),
    authors: `${authorName}; ${coauthor}`,
    affiliation: affiliationPresent ? target.department : "",
    author_identifier: identifierPresent ? target.synthetic_registry_id : "",
    venue: `Synthetic Journal ${String((index % 5) + 1).padStart(2, "0")}`,
    abstract: `Synthetic abstract about ${topic}. All entities and findings in this record are fabricated for method evaluation.`,
    evidence_profile: identifierPresent
      ? "identifier"
      : affiliationPresent
        ? (variantIndex === 0 ? "name-affiliation" : "name-variant-affiliation")
        : "name-only",
    target_record_id: target.record_id,
  };
});

const pairs = [];
for (const document of documents) {
  const target = records.find((record) => record.record_id === document.target_record_id);
  const sameDepartment = records.filter(
    (record) => record.department === target.department && record.record_id !== target.record_id,
  );
  const closeNames = records.filter(
    (record) => record.record_id !== target.record_id && record.record_id.slice(-1) === target.record_id.slice(-1),
  );
  const otherDepartment = records.filter(
    (record) => record.record_id !== target.record_id && record.department !== target.department,
  );
  const candidates = [target];
  for (const pool of [sameDepartment, closeNames, otherDepartment, records]) {
    const next = pool.find((record) => !candidates.some((item) => item.record_id === record.record_id));
    if (next) candidates.push(next);
    if (candidates.length === 5) break;
  }
  for (const record of candidates) {
    pairs.push({
      pair_id: `${document.document_id}__${record.record_id}`,
      document_id: document.document_id,
      record_id: record.record_id,
      label_match: record.record_id === document.target_record_id,
    });
  }
}

const corpus = {
  schema: "unibridge-synthetic-publication-matching-v1",
  synthetic: true,
  seed: SEED,
  generated_at: new Date().toISOString(),
  counts: {
    records: records.length,
    documents: documents.length,
    labeled_pairs: pairs.length,
    positive_pairs: pairs.filter((pair) => pair.label_match).length,
    negative_pairs: pairs.filter((pair) => !pair.label_match).length,
  },
  generation_note: "All profiles, identifiers, publications, venues, and abstracts are synthetic. Do not interpret metrics as university-population performance.",
  records,
  documents,
  pairs,
};

await mkdir(dirname(OUTPUT), { recursive: true });
await writeFile(OUTPUT, `${JSON.stringify(corpus, null, 2)}\n`, "utf8");
console.log(`Wrote ${records.length} synthetic records, ${documents.length} synthetic documents, and ${pairs.length} labeled candidate pairs to ${OUTPUT}`);
