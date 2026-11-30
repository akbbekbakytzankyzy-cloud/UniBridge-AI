import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {
  autofillRouter,
  crossrefToPublication,
  openAlexToPublication,
  sanitizeSuggestions,
} from "../src/autofill.js";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

// Fake upstream: answers by URL so no real network is used in tests.
function fakeUpstream({ ollamaContent, brave = true, crossrefStatus } = {}) {
  const calls = [];
  const fetcher = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.startsWith("https://api.crossref.org/works/10.1038%2Fnature12373"))
      return json({
        message: {
          DOI: "10.1038/Nature12373",
          title: ["A test article"],
          issued: { "date-parts": [[2013]] },
          "container-title": ["Nature"],
          author: [
            { family: "Ivanova", given: "Anna" },
            { family: "Petrov", given: "Ivan" },
          ],
          URL: "https://doi.org/10.1038/nature12373",
        },
      });
    if (url.includes("10.0000%2Fmissing")) return json({}, 404);
    if (url.includes("10.0000%2Fdown"))
      return crossrefStatus ? json({}, crossrefStatus) : json({ secret: "x" }, 500);
    if (url === "https://api.openalex.org/authors/orcid:0000-0002-1825-0097?select=id")
      return json({ id: "https://openalex.org/A5000000001" });
    if (url.startsWith("https://api.openalex.org/works?filter=author.id:A5000000001"))
      return json({
        results: [
          {
            title: "Machine learning in education",
            publication_year: 2022,
            doi: "https://doi.org/10.5555/abc.DEF",
            primary_location: { source: { display_name: "Journal X" } },
            authorships: [{ author: { display_name: "Dana Test" } }, { author: { display_name: "Eve Test" } }],
          },
          { title: "", publication_year: 2020 },
        ],
      });
    if (url.startsWith("https://api.search.brave.com/")) {
      if (!brave) return json({}, 500);
      return json({
        web: {
          results: [
            { title: "Faculty page", url: "https://uni.example.edu/staff/ivanova", description: "Position: Associate Professor. Degree: PhD in Physics." },
            { title: "Profile", url: "javascript:alert(1)", description: "ignored" },
          ],
        },
      });
    }
    if (url === "http://127.0.0.1:11434/api/tags")
      return json({ models: [{ name: "qwen3:1.7b", size: 1 }, { name: "big:cloud" }] });
    if (url === "http://127.0.0.1:11434/api/chat")
      return json({ done: true, message: { role: "assistant", content: ollamaContent ?? "{}" } });
    return json({ error: "unexpected" }, 500);
  };
  return { fetcher, calls };
}

async function start(options, user = { role: "teacher" }) {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  app.use((req, res, next) => {
    req.user = user;
    next();
  });
  app.use("/api/autofill", autofillRouter(options));
  app.use((err, req, res, next) =>
    err.issues
      ? res.status(400).json({ error: "Invalid input" })
      : res.status(500).json({ error: "boom" }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}/api/autofill`;
  return {
    base,
    close: () => new Promise((r) => server.close(r)),
    post: (path, body) =>
      fetch(base + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
  };
}

test("only teachers may use autofill", async (t) => {
  const { fetcher } = fakeUpstream();
  const server = await start({ fetcher }, { role: "student" });
  t.after(server.close);
  const response = await server.post("/doi", { doi: "10.1038/nature12373" });
  assert.equal(response.status, 403);
});

test("DOI lookup maps Crossref metadata and rejects malformed DOIs", async (t) => {
  const upstream = fakeUpstream();
  const server = await start({ fetcher: upstream.fetcher });
  t.after(server.close);

  const bad = await server.post("/doi", { doi: "not-a-doi" });
  assert.equal(bad.status, 400);

  const ok = await server.post("/doi", { doi: "https://doi.org/10.1038/nature12373" });
  assert.equal(ok.status, 400, "URL form is not accepted by the strict DOI field");

  const response = await server.post("/doi", { doi: "10.1038/nature12373" });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.publication, {
    title: "A test article",
    year: 2013,
    doi: "10.1038/nature12373",
    venue: "Nature",
    authors: "Ivanova, Anna; Petrov, Ivan",
  });
  assert.equal(body.source, "Crossref");
  assert.equal(upstream.calls[0].init.redirect, "error");
});

test("DOI not found and upstream failure are reported without leaking details", async (t) => {
  const upstream = fakeUpstream();
  const server = await start({ fetcher: upstream.fetcher });
  t.after(server.close);
  const missing = await server.post("/doi", { doi: "10.0000/missing" });
  assert.equal(missing.status, 404);
  const down = await server.post("/doi", { doi: "10.0000/down" });
  assert.equal(down.status, 502);
  const text = await down.text();
  assert.doesNotMatch(text, /secret/);
});

test("ORCID lookup returns OpenAlex works, skipping untitled items", async (t) => {
  const upstream = fakeUpstream();
  const server = await start({ fetcher: upstream.fetcher });
  t.after(server.close);
  const response = await server.post("/author-works", { orcid: "0000-0002-1825-0097" });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.author_id, "A5000000001");
  assert.equal(body.works.length, 1);
  assert.deepEqual(body.works[0], {
    title: "Machine learning in education",
    year: 2022,
    doi: "10.5555/abc.def",
    venue: "Journal X",
    authors: "Dana Test; Eve Test",
    source: "openalex",
  });
});

test("author lookup requires a valid identifier", async (t) => {
  const server = await start({ fetcher: fakeUpstream().fetcher });
  t.after(server.close);
  assert.equal((await server.post("/author-works", {})).status, 400);
  assert.equal((await server.post("/author-works", { orcid: "1234" })).status, 400);
  assert.equal((await server.post("/author-works", { openalex_id: "X1" })).status, 400);
});

test("web search reports when no search key is configured", async (t) => {
  const server = await start({ fetcher: fakeUpstream().fetcher, searchKey: "" });
  t.after(server.close);
  const body = await (await server.post("/web", { query: "Anna Ivanova physics" })).json();
  assert.deepEqual(body, { results: [], suggestions: [], webSearch: "not-configured" });
});

test("web search keeps only http results and returns reviewable suggestions", async (t) => {
  const upstream = fakeUpstream({
    ollamaContent: JSON.stringify({
      suggestions: [
        { field: "position", value: "Associate Professor", source: 1 },
        { field: "degree", value: "PhD in Physics", source: 1 },
        { field: "password", value: "hunter2", source: 1 },
        { field: "phone", value: "+7 000", source: 1 },
        { field: "orcid", value: "x".repeat(400), source: 1 },
      ],
    }),
  });
  const server = await start({ fetcher: upstream.fetcher, searchKey: "test-key" });
  t.after(server.close);
  const body = await (
    await server.post("/web", {
      query: "Anna Ivanova physics",
      fields: ["position", "degree", "orcid"],
    })
  ).json();

  assert.equal(body.results.length, 1, "javascript: URLs are dropped");
  assert.equal(body.ai, "used");
  assert.deepEqual(
    body.suggestions.map((s) => s.field),
    ["position", "degree"],
    "fields not requested (phone, password), bad sources and oversized values are dropped",
  );
  assert.ok(body.suggestions.every((s) => s.needs_review === true));
  assert.equal(body.suggestions[0].source_url, "https://uni.example.edu/staff/ivanova");

  const brave = upstream.calls.find((c) => c.url.startsWith("https://api.search.brave.com/"));
  assert.equal(brave.init.headers["X-Subscription-Token"], "test-key");
});

test("a model that returns invalid JSON yields no suggestions instead of an error", async (t) => {
  const upstream = fakeUpstream({ ollamaContent: "not json at all" });
  const server = await start({ fetcher: upstream.fetcher, searchKey: "test-key" });
  t.after(server.close);
  const response = await server.post("/web", { query: "Anna Ivanova", fields: ["position"] });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.suggestions, []);
  assert.equal(body.ai, "used");
});

test("Ollama must be a loopback HTTP address", () => {
  assert.throws(
    () => autofillRouter({ ollamaUrl: "http://10.0.0.5:11434", fetcher: fakeUpstream().fetcher }),
    /loopback/,
  );
});

test("pure mappers ignore empty or malformed records", () => {
  assert.equal(crossrefToPublication({}), null);
  assert.equal(openAlexToPublication({ title: "  " }), null);
  assert.equal(crossrefToPublication({ title: ["T"], DOI: "not a doi" }).doi, null);
  assert.deepEqual(sanitizeSuggestions(null, []), []);
});
