import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { createApp } from "../src/app.js";
import { applyMigrations } from "../src/migrations.js";
import { hashPassword } from "../src/security.js";
import { autoAi } from "./auto-ai.js";

const profile = JSON.parse(readFileSync(new URL("./fixtures/synthetic/profile.json", import.meta.url), "utf8"));

test("autofill suggests only empty, confirmed-sourced values and never overwrites", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('t@test.edu','Teacher','teacher',$1)", [await hashPassword("Test-password-123")]);
  const { rows: [{ id: uid }] } = await db.query("SELECT id FROM users");
  await db.query("INSERT INTO faculty_profiles(user_id,details,revision) VALUES($1,$2::jsonb,1)", [uid, JSON.stringify({ name_cyrillic: profile.name_cyrillic, department: profile.department, orcid: profile.orcid })]);
  await db.query("INSERT INTO publications(owner_id,title,year,doi,venue,authors,verification_status) VALUES($1,'Smart Campus Energy Optimization',2025,'10.5555/syn.2025.001','Journal of Synthetic Systems','', 'confirmed')", [uid]);
  await db.query("INSERT INTO publications(owner_id,title,year,verification_status) VALUES($1,'Unconfirmed draft',2026,'unverified')", [uid]);

  const { rows: [src] } = await db.query("INSERT INTO browser_imports(user_id,source_url,content,status) VALUES($1,'https://du.astanait.edu.kz/profile/synthetic-2','Degree: Master of Computing (synthetic)','accepted') RETURNING id", [uid]);
  await db.query("INSERT INTO extraction_drafts(user_id,source_id,record_type,data,model,status) VALUES($1,$2,'certificate','{\"title\":\"Degree record\",\"degree_field\":\"Computing\"}'::jsonb,'qwen3:4b','confirmed')", [uid, src.id]);
  const prompts = [];
  let reply = { suggestions: [
    { field: "degree_field", value: "Computing", source: "[D1]", reason: "stated" },
    { field: "name_cyrillic", value: "Changed Name", source: "[ORCID]", reason: "wrong, already filled" },
    { field: "position", value: "Professor", source: "[P1]", reason: "invented" },
  ] };
  const ai = autoAi({ json: async ({ provider, model, user }) => {
    prompts.push({ provider, model, user });
    if (reply === "fail") throw new Error("down");
    return reply;
  } });
  const app = await createApp(db, { ai: { client: ai } });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const cookie = (await fetch(base + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" }, body: JSON.stringify({ email: "t@test.edu", password: "Test-password-123" }) })).headers.get("set-cookie").split(";")[0];
  const call = (path, body) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "http://localhost:5173" }, body: JSON.stringify(body || {}) }).then(async (r) => ({ status: r.status, body: await r.json() }));

  const s = await call("/autofill/profile/suggest");
  assert.equal(s.status, 200);
  // Local model only, and personal fields never reach the prompt.
  assert.ok(prompts.every((p) => p.provider === "local" && p.model === "qwen3:4b"));
  assert.doesNotMatch(prompts[0].user, /phone|hire_date|employment/);
  // Only empty fields with values present in the confirmed data survive.
  assert.deepEqual(s.body.suggestions.map((x) => x.field), ["degree_field"]);
  assert.equal(s.body.dropped, 2);
  const { rows: lookups } = await db.query("SELECT source,model,result_count,status FROM autofill_events WHERE owner_id=$1 AND action='lookup'", [uid]);
  assert.deepEqual(lookups.map(({ source, model, result_count, status }) => ({ source, model, result_count, status })), [
    { source: "Ollama", model: "qwen3:4b", result_count: 1, status: "ok" },
  ]);

  // Applying needs the current revision and never overwrites a filled field.
  const request = { values: { degree_field: "Computing", department: "Changed Department" }, provider: "local", model: "qwen3:4b" };
  assert.equal((await call("/autofill/profile/apply", { ...request, revision: 99 })).status, 409);
  assert.equal((await call("/autofill/profile/apply", { ...request, revision: 1, values: { name_cyrillic: "Changed Name" } })).status, 400);
  const ok = await call("/autofill/profile/apply", { ...request, revision: 1 });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.applied, ["degree_field"]);
  assert.equal(ok.body.details.degree_field, "Computing");
  const { rows: [row] } = await db.query("SELECT details FROM faculty_profiles WHERE user_id=$1", [uid]);
  assert.equal(row.details.degree_field, "Computing");
  assert.equal(row.details.department, profile.department);
  const { rows: applied } = await db.query("SELECT source,model,field,value FROM autofill_events WHERE owner_id=$1 AND action='apply'", [uid]);
  assert.deepEqual(applied.map(({ source, model, field, value }) => ({ source, model, field, value })), [
    { source: "Ollama", model: "qwen3:4b", field: "degree_field", value: "Computing" },
  ]);
  assert.equal((await call("/autofill/profile/apply", { ...request, revision: 1 })).status, 409);
  const noChange = await call("/autofill/profile/apply", { ...request, revision: ok.body.revision });
  assert.equal(noChange.status, 200);
  assert.deepEqual(noChange.body.applied, []);
  assert.equal(noChange.body.revision, ok.body.revision);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM autofill_events WHERE owner_id=$1 AND action='apply'", [uid])).rows[0].n, 1);
  // Older desktop builds omit model metadata; keep them working and avoid a
  // misleading OpenRouter/Ollama attribution in the journal.
  const legacy = await call("/autofill/profile/apply", { revision: ok.body.revision, values: { academic_title: "Professor" } });
  assert.equal(legacy.status, 200);
  assert.deepEqual(legacy.body.applied, ["academic_title"]);
  const { rows: [legacyEvent] } = await db.query("SELECT source,model FROM autofill_events WHERE owner_id=$1 AND field='academic_title'", [uid]);
  assert.equal(legacyEvent.source, "AI autofill");
  assert.equal(legacyEvent.model, "");

  // With the local model down, the answer is an honest error, not a guess.
  reply = "fail";
  const down = await call("/autofill/profile/suggest");
  assert.equal(down.status, 503);
  const { rows: failed } = await db.query("SELECT source,model,status FROM autofill_events WHERE owner_id=$1 AND action='lookup' AND status='failed'", [uid]);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].source, "Ollama");

  // The website can suggest from explicit text with no selected stored sources.
  reply = { suggestions: [
    { field: "position", value: "Lecturer", source: "[TEXT]", reason: "stated" },
    { field: "degree", value: "Invented degree", source: "[TEXT]", reason: "not stated" },
  ] };
  const pasted = await call("/autofill/profile/suggest", { sources: [], sourceText: "Position: Lecturer" });
  assert.equal(pasted.status, 200);
  assert.deepEqual(pasted.body.suggestions.map((s) => s.value), ["Lecturer"]);
  assert.match(prompts.at(-1).user, /\[TEXT\] Position: Lecturer/);
  assert.doesNotMatch(prompts.at(-1).user, /Smart Campus|Master of Computing/);
  assert.equal((await db.query("SELECT details FROM faculty_profiles WHERE user_id=$1", [uid])).rows[0].details.position, undefined);
  assert.equal((await call("/autofill/profile/suggest", { sources: [], sourceText: "x".repeat(12001) })).status, 400);

  // Every offered source key must also be accepted by the suggestion endpoint.
  await db.query("INSERT INTO browser_imports(user_id,source_url,content,status) VALUES($1,'https://university.example/profile','Position: Lecturer','accepted')", [uid]);
  const options = await fetch(base + "/autofill/options", { headers: { Cookie: cookie } }).then((r) => r.json());
  assert.ok(options.sources.some((s) => s.key === "import:other"));
  const custom = await call("/autofill/profile/suggest", { sources: ["import:other"] });
  assert.equal(custom.status, 200);
  assert.match(prompts.at(-1).user, /Position: Lecturer/);
});
