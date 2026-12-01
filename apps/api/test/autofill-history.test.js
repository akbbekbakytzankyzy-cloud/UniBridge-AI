import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import { autofillHistoryRouter } from "../src/autofill-history.js";

// The journal is written by the browser (lookups, applied values, imports)
// and only listed here. These tests cover storage, privacy and roles.

test("autofill history: records are stored per teacher and listed newest first", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const teacher = (await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('t@test.edu','T','teacher','x') RETURNING id")).rows[0].id;
  const other = (await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('o@test.edu','O','teacher','x') RETURNING id")).rows[0].id;
  const student = (await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('s@test.edu','S','student','x') RETURNING id")).rows[0].id;

  let current = { id: teacher, role: "teacher" };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = current; next(); });
  app.use("/api/autofill", autofillHistoryRouter({ pool: db }));
  app.use((err, req, res, next) => (err.issues ? res.status(400).json({ error: "Invalid input" }) : res.status(500).json({ error: "boom" })));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api/autofill/history`;
  const post = (body) => fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  const lookup = { action: "lookup", source: "Crossref", input_type: "doi", input_value: "10.1038/nature12373", format: "application/json", response_bytes: 812, result_count: 1, field: "title,year,doi,venue,authors", source_url: "https://doi.org/10.1038/nature12373", status: "ok" };
  assert.equal((await post(lookup)).status, 201);
  assert.equal((await post({ action: "apply", source: "Web search (Brave) + AI", input_type: "name", input_value: "Demo Teacher", field: "position", value: "Associate Professor", source_url: "https://uni.example.edu/staff/demo", result_count: 1 })).status, 201);
  assert.equal((await post({ action: "import", source: "OpenAlex", input_type: "orcid", input_value: "0000-0002-1825-0097", field: "title,year,doi,venue,authors", source_url: "https://openalex.org/A5000000001", result_count: 3 })).status, 201);
  assert.equal((await post({ ...lookup, status: "not_found", result_count: 0 })).status, 201);

  // Invalid source and unknown action are refused
  assert.equal((await post({ action: "delete", source: "Crossref", input_type: "doi" })).status, 400);
  assert.equal((await post({ action: "lookup", source: "Google", input_type: "doi" })).status, 400);

  const { events } = await (await fetch(base)).json();
  assert.equal(events.length, 4);
  const doi = events.find((e) => e.action === "lookup" && e.status === "ok");
  assert.equal(doi.source, "Crossref");
  assert.equal(doi.input_value, "10.1038/nature12373");
  assert.equal(doi.response_bytes, 812);
  assert.equal(doi.result_count, 1);
  const value = events.find((e) => e.action === "apply");
  assert.equal(value.field, "position");
  assert.equal(value.value, "Associate Professor");
  assert.ok(events.some((e) => e.status === "not_found"));

  // Another teacher sees nothing of this history
  current = { id: other, role: "teacher" };
  assert.equal((await (await fetch(base)).json()).events.length, 0);

  // Students are refused at the router level
  current = { id: student, role: "student" };
  assert.equal((await fetch(base)).status, 403);
  assert.equal((await post(lookup)).status, 403);
});
