import test from "node:test";
import assert from "node:assert/strict";
import "../field-matching.js";

const autofill = globalThis.UniBridgeAutofill;
const file = {
  format: "unibridge-publication-v1",
  publication: {
    title: "  Synthetic example  ",
    authors: "Synthetic Author",
    year: 2024,
    doi: "10.synthetic/example",
    venue: "Synthetic Journal",
    abstract: "Synthetic abstract",
    url: "https://doi.org/10.synthetic/example",
  },
};

test("matches English publication field labels", () => {
  assert.equal(autofill.classify("Publication title")?.key, "title");
  assert.equal(autofill.classify("Author names")?.key, "authors");
  assert.equal(autofill.classify("DOI identifier")?.key, "doi");
  assert.equal(autofill.classify("Journal or conference")?.key, "venue");
});

test("matches Russian and Kazakh publication labels", () => {
  assert.equal(autofill.classify("Год публикации")?.key, "year");
  assert.equal(autofill.classify("Авторы")?.key, "authors");
  assert.equal(autofill.classify("Жарияланған жылы")?.key, "year");
  assert.equal(autofill.classify("Мақала атауы")?.key, "title");
});

test("does not classify unrelated form labels", () => {
  assert.equal(autofill.classify("Student email address"), null);
  assert.equal(autofill.classify("Course enrollment status"), null);
});

test("normalizes selected publication values and keeps only HTTPS links", () => {
  const normalized = autofill.validatePublicationFile(file, 256);
  assert.equal(normalized.title, "Synthetic example");
  assert.equal(normalized.year, "2024");
  assert.equal(normalized.url, "https://doi.org/10.synthetic/example");
  const insecure = structuredClone(file);
  insecure.publication.url = "http://example.test/article";
  assert.equal(autofill.validatePublicationFile(insecure).url, "");
});

test("rejects oversized, wrong-schema and title-less files", () => {
  assert.throws(() => autofill.validatePublicationFile(file, 1_000_001), /too large/);
  assert.throws(() => autofill.validatePublicationFile({ format: "other", publication: file.publication }), /UniBridgeAI/);
  assert.throws(() => autofill.validatePublicationFile({ format: file.format, publication: { title: " " } }), /no title/);
});

test("enforces field length limits", () => {
  const oversized = structuredClone(file);
  oversized.publication.title = "x".repeat(501);
  assert.throws(() => autofill.validatePublicationFile(oversized), /allowed length/);
});
test("portal rules distinguish article, journal, link and identity fields", () => {
  assert.equal(autofill.classify("Research article title", "DU")?.key, "title");
  assert.equal(autofill.classify("Название журнала", "MyDU")?.key, "venue");
  assert.equal(autofill.classify("DOI URL", "DU")?.key, "url");
  assert.equal(autofill.classify("Resource name", "LMS")?.key, "title");
  assert.equal(autofill.classify("External URL", "LMS")?.key, "url");
  assert.equal(autofill.classify("Author email", "DU"), null);
  assert.equal(autofill.classify("Search by title", "MyDU"), null);
  assert.equal(autofill.classify("Full name of author", "DU"), null);
});

test("review requires an explicit choice for conflicts and avoids duplicates and unsafe data", () => {
  const controls = [
    { id: "f1", label: "Title", type: "text" },
    { id: "f2", label: "DOI", type: "text" },
    { id: "f3", label: "Journal", type: "select" },
    { id: "f4", label: "Author email", type: "text" },
    { id: "f5", label: "Title", type: "number" },
    { id: "f6", label: "Year", type: "select" },
  ];
  const plan = autofill.suggest(controls, file.publication, "DU", [
    { field_id: "f1", source_key: "doi", confidence: "high" },
    { field_id: "f3", source_key: "venue", confidence: "medium" },
    { field_id: "f4", source_key: "authors", confidence: "high" },
  ]);
  assert.deepEqual(plan.map(p => [p.key, p.checked]), [
    ["doi", false], ["", false], ["venue", false], ["", false], ["", false], ["year", true],
  ]);
});
