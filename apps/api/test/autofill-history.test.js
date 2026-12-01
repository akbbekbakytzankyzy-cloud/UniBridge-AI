import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import { autofillRouter } from "../src/autofill.js";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function upstream() {
  return async (input) => {
    const url = String(input);
    if (url.startsWith("https://api.crossref.org/works/10.1038%2Fnature12373"))
      return json({
        message: {
          DOI: "10.1038/Nature12373",
          title: ["A test article"],
          issued: { "date-parts": [[2013]] },
          "container-title": ["Nature"],
          author: [{ family: "Ivanova", given: "Anna" }],
        },
      });
    if (url.includes("10.0000%2Fmissing")) return json({}, 404);
    if (url === "https://api.openalex.org/authors/orcid:0000-0002-1825-0097?select=id")
      return json({ id: "https://openalex.org/A5000000001" });
    if (url.startsWith("https://api.openalex.org/works?filter=author.id:A5000000001"))
      return json({
        results: [{ title: "Machine learning in education", publication_year: 2022, doi: "https://doi.org/10.5555/abc", primary_location: { source: { display_name: "Journal X" } }, authorships: [{ author: { display_name: "Dana Test" } }] }],
      });
    return json({ error: "unexpected" }, 500);
  };
}

test("autofill lookups and applied values are recorded and listed per teacher", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const teacher = (
    await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('t@test.edu','T','teacher','x') RETURNING id")
  ).rows[0].id;
  const other = (
    await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('o@test.edu','O','teacher','x') RETURNING id")
  ).rows[0].id;

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { id: req.get("x-user") === "other" ? other : teacher, role: "teacher" };
    next();
  });
  app.use("/api/autofill", autofillRouter({ fetcher: upstream(), pool: db, searchKey: "" }));
  app.use((err, req, res, next) =>
    err.issues ? res.status(400).json({ error: "Invalid input" }) : res.status(500).json({ error: "boom" }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api/autofill`;
  const call = (path, body, user = "me", method = body === undefined ? "GET" : "POST") =>
    fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", "x-user": user },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  // 1. DOI lookup is recorded with source, input, format and size
  assert.equal((await call("/doi", { doi: "10.1038/nature12373" })).status, 200);
  // 2. Missing DOI is recorded as not_found
  assert.equal((await call("/doi", { doi: "10.0000/missing" })).status, 404);
  // 3. ORCID lookup records the number of works found
  assert.equal((await call("/author-works", { orcid: "0000-0002-1825-0097" })).status, 200);
  // 4. Web search without a key is recorded as not_configured
  assert.equal((await call("/web", { query: "Anna Ivanova" })).status, 200);
  // 5. The browser reports an applied suggestion
  const applied = await call("/history", { action: "apply", source: "Web search (Brave) + AI", input_type: "name", input_value: "Anna Ivanova", field: "position", value: "Associate Professor", source_url: "https://uni.example.edu/staff/ivanova", result_count: 1 });
  assert.equal(applied.status, 201);
  // 6. Invalid action is rejected
  assert.equal((await call("/history", { action: "delete", source: "Crossref", input_type: "doi" })).status, 400);

  const { events } = await (await call("/history")).json();
  assert.equal(events.length, 5);
  const doi = events.find((e) => e.input_type === "doi" && e.status === "ok");
  assert.equal(doi.source, "Crossref");
  assert.equal(doi.input_value, "10.1038/nature12373");
  assert.equal(doi.format, "application/json");
  assert.ok(doi.response_bytes > 0, "response size is recorded");
  assert.equal(doi.result_count, 1);
  assert.equal(doi.source_url, "https://doi.org/10.1038/nature12373");
  assert.ok(events.some((e) => e.status === "not_found" && e.source === "Crossref"));
  const orcid = events.find((e) => e.source === "OpenAlex");
  assert.equal(orcid.input_type, "orcid");
  assert.equal(orcid.result_count, 1);
  assert.equal(orcid.source_url, "https://openalex.org/A5000000001");
  assert.ok(events.some((e) => e.status === "not_configured"));
  const value = events.find((e) => e.action === "apply");
  assert.equal(value.value, "Associate Professor");
  assert.equal(value.field, "position");

  // History is private to each teacher
  const others = await (await call("/history", undefined, "other")).json();
  assert.equal(others.events.length, 0);

  // Students cannot read or write the history (router is teacher-only)
  const app2 = express();
  app2.use(express.json());
  app2.use((req, res, next) => { req.user = { id: teacher, role: "student" }; next(); });
  app2.use("/api/autofill", autofillRouter({ fetcher: upstream(), pool: db }));
  const s2 = app2.listen(0, "127.0.0.1");
  await new Promise((r) => s2.once("listening", r));
  t.after(() => new Promise((r) => s2.close(r)));
  const r2 = await fetch(`http://127.0.0.1:${s2.address().port}/api/autofill/history`);
  assert.equal(r2.status, 403);
});
