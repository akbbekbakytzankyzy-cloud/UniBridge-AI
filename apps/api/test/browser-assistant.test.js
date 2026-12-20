import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import { createApp } from "../src/app.js";
import { browserAssistantInternals, browserAssistantPublicRouter } from "../src/browser-assistant.js";
import { hashPassword, tokenHash } from "../src/security.js";

test("browser assistant rejects unknown fields, duplicate sources, and populated targets", () => {
  const fields = [
    { id: "title", has_value: false },
    { id: "doi", has_value: false },
    { id: "password", has_value: true },
    { id: "email", label: "Email address", has_value: false },
    { id: "author-name", label: "Author name", has_value: false },
  ];
  const mappings = browserAssistantInternals.listMappings(fields, [
    { field_id: "title", source_key: "title", confidence: "high", reason: "Same label" },
    { field_id: "doi", source_key: "title", confidence: "high", reason: "Duplicate value source" },
    { field_id: "password", source_key: "authors", confidence: "high", reason: "Unsafe target" },
    { field_id: "email", source_key: "authors", confidence: "high", reason: "Unsafe personal field" },
    { field_id: "author-name", source_key: "authors", confidence: "high", reason: "Publication author" },
    { field_id: "unknown", source_key: "year", confidence: "high", reason: "Invented field" },
  ], ["title", "authors"]);
  assert.deepEqual(mappings.map(({ field_id, source_key, status }) => ({ field_id, source_key, status })), [
    { field_id: "title", source_key: "title", status: "proposed" },
    { field_id: "doi", source_key: null, status: "unmapped" },
    { field_id: "password", source_key: null, status: "already populated" },
    { field_id: "email", source_key: null, status: "unmapped" },
    { field_id: "author-name", source_key: "authors", status: "proposed" },
  ]);
});

test("browser assistant AI map needs a bearer token, minimizes form data, and restricts model output", async (t) => {
  let aiCall;
  let touched = 0;
  const app = await createApp({
    query: async (sql, params) => {
      if (sql.includes("FROM browser_extension_tokens t JOIN users")) {
        assert.match(params[0], /^[a-f0-9]{64}$/);
        return { rows: [{ connection_id: "conn", token_hash: params[0], owner_id: "owner", role: "teacher" }] };
      }
      if (sql.includes("UPDATE browser_extension_tokens SET last_used_at")) { touched++; return { rows: [] }; }
      throw new Error(`Unexpected database query: ${sql}`);
    },
  }, {
    ai: { client: { jsonAuto: async (options) => {
      aiCall = options;
      return {
        provider: options.cloudConsent ? "cloud" : "local",
        model: "test-model",
        result: { mappings: [
          { field_id: "title-field", source_key: "title", confidence: "high", reason: "Title label" },
          { field_id: "password-field", source_key: "authors", confidence: "high", reason: "Model attempted an unsafe mapping" },
          { field_id: "fake", source_key: "doi", confidence: "high", reason: "Invented" },
        ] },
      };
    } } },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/browser-assistant/map`;
  const body = {
    publication: { title: "A public paper", authors: "A. Author", year: 2025 },
    fields: [
      { id: "title-field", label: "Publication title", type: "text", has_value: false },
      { id: "password-field", label: "Password", type: "text", has_value: true },
    ],
    cloud_consent: true,
  };
  const anonymous = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal(anonymous.status, 401);
  assert.equal(aiCall, undefined);

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ubx1.${"a".repeat(64)}` },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.provider, "cloud");
  assert.deepEqual(result.mappings.map(({ field_id, source_key, status }) => ({ field_id, source_key, status })), [
    { field_id: "title-field", source_key: "title", status: "proposed" },
    { field_id: "password-field", source_key: null, status: "already populated" },
  ]);
  const prompt = JSON.parse(aiCall.user);
  assert.equal(prompt.visible_fields[0].label, "Publication title");
  assert.equal(prompt.visible_fields.length, 1);
  assert.doesNotMatch(aiCall.user, /A public paper|A\. Author|2025|Password/);
  assert.equal(JSON.stringify(prompt).includes("private-current-value"), false);
  assert.equal(aiCall.cloudConsent, true);
  assert.equal(touched, 1);
});

test("browser assistant pairing code exchanges once and stores only the token hash", async (t) => {
  const code = "b".repeat(64);
  let codeUsed = false;
  let storedHash = "";
  const pool = { query: async (sql, params) => {
    if (sql.includes("UPDATE browser_extension_pair_codes")) {
      if (params[0] !== tokenHash(code) || codeUsed) return { rows: [] };
      codeUsed = true;
      return { rows: [{ owner_id: "owner" }] };
    }
    if (sql.includes("SELECT role FROM users")) return { rows: [{ role: "teacher" }] };
    if (sql.includes("INSERT INTO browser_extension_tokens")) {
      storedHash = params[0];
      assert.equal(params[1], "owner");
      assert.equal(storedHash.length, 64);
      return { rows: [] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  } };
  const app = express();
  app.use(express.json());
  app.use("/api/browser-assistant", browserAssistantPublicRouter({ pool, ai: {} }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/browser-assistant/exchange`;
  const exchange = () => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  const first = await exchange();
  assert.equal(first.status, 201);
  const result = await first.json();
  assert.match(result.access_token, /^ubx1\.[a-f0-9]{64}$/);
  assert.equal(storedHash, tokenHash(result.access_token));
  assert.equal((await exchange()).status, 401);
});
test("signed-in library is scoped to a teacher, honours consent and ends on website logout", async t => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const password = "Test-password-123";
  const { rows: [teacher, colleague] } = await db.query(
    "INSERT INTO users(email,name,role,password_hash) VALUES('one@test.edu','First Faculty','teacher',$1),('two@test.edu','Other Faculty','teacher',$1) RETURNING id,email",
    [await hashPassword(password)],
  );
  const { rows: [own, other] } = await db.query(
    "INSERT INTO publications(owner_id,title,year) VALUES ($1,'My work',2025),($2,'Other work',2024) RETURNING id",
    [teacher.id, colleague.id],
  );
  await db.query("INSERT INTO faculty_profiles(user_id,details) VALUES ($1,$2)", [
    teacher.id, JSON.stringify({ orcid: "0000-0002-1825-0097", phone: "private-phone" }),
  ]);
  let lookup;
  let prompt;
  const app = await createApp(db, {
    scholarlyFetch: async url => {
      lookup = url.searchParams.get("filter");
      return Response.json({ results: [{
        id: "https://openalex.org/W42", display_name: "My work",
        abstract_inverted_index: { sample: [1], A: [0] },
      }] });
    },
    ai: { client: { cloudConfigured: true, jsonAuto: async options => {
      prompt = options;
      return { provider: "local", result: { mappings: [] } };
    } } },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port + "/api";
  let cookie = "";
  let token = "";
  const request = (path, body, web = false) => fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(web ? { Origin: "http://localhost:5173", Cookie: cookie } : { Authorization: "Bearer " + token }),
    },
    body: JSON.stringify(body),
  });
  const login = await request("/auth/login", { email: teacher.email, password }, true);
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];
  const connect = (account, search) => request("/browser-assistant/connect", { account, search }, true);
  const library = (path, body) => request("/browser-assistant/library/" + path, body);
  const discover = () => library("discover", { allowPublicLookup: true, queryIndex: 0 });
  assert.equal((await connect(colleague.id, false)).status, 403);
  token = (await (await connect(teacher.id, false)).json()).access_token;
  const profile = await (await library("profile")).json();
  assert.equal(profile.queries[0].searchBy, "orcid");
  assert.doesNotMatch(JSON.stringify(profile), /private-phone|@test/);
  const saved = await (await library("works?q=WORK")).json();
  assert.deepEqual(saved.publications.map(w => w.id), [own.id]);
  assert.equal((await library("works/" + own.id)).status, 200);
  assert.equal((await library("works/" + other.id)).status, 404);
  assert.equal((await discover()).status, 403);
  assert.equal(lookup, undefined);
  const replacement = await connect(teacher.id, true);
  assert.equal(replacement.status, 201);
  assert.equal((await library("profile")).status, 401);
  token = (await replacement.json()).access_token;
  // Portal names must never be looked up as part of a UniBridge identity.
  assert.equal((await library("discover", { allowPublicLookup: true, portalName: "Other Faculty" })).status, 400);
  assert.equal(lookup, undefined);
  const result = await (await discover()).json();
  assert.equal(lookup, "authorships.author.orcid:0000-0002-1825-0097");
  assert.equal(result.publications[0].abstract, "A sample");
  assert.equal(result.publications[0].saved, true);
  const map = (options = {}) => request("/browser-assistant/map", {
    fields: [{ id: "f1", label: "Title" }, { id: "f2", label: "Password" }], keys: ["title"], ...options,
  });
  assert.equal((await map()).status, 200);
  assert.equal(prompt.cloudConsent, false);
  assert.deepEqual(JSON.parse(prompt.user).visible_fields, [{ id: "f1", label: "Title", type: "text" }]);
  await db.query("INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'cloud_ai',true)", [teacher.id]);
  await map();
  assert.equal(prompt.cloudConsent, true);
  await map({ cloud_consent: false });
  assert.equal(prompt.cloudConsent, false);
  assert.equal((await request("/auth/logout", {}, true)).status, 204);
  assert.equal((await library("profile")).status, 401);
  assert.equal((await map()).status, 401);
});
