import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { createApp } from "../src/app.js";
import { applyMigrations } from "../src/migrations.js";
import { hashPassword } from "../src/security.js";
import { toolRunner, runAssistantWithTools, helpTopicFor, HELP } from "../src/assistant-tools.js";

test("the assistant answers from its own records through read-only tools", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  for (const e of ["mine@test.edu", "other@test.edu"])
    await db.query("INSERT INTO users(email,name,role,password_hash) VALUES($1,$1,'teacher',$2)", [e, await hashPassword("Test-password-123")]);
  const ids = Object.fromEntries((await db.query("SELECT email,id FROM users")).rows.map((r) => [r.email, r.id]));
  await db.query("INSERT INTO publications(owner_id,title,year,verification_status) VALUES($1,'Smart Campus Energy Optimization',2025,'unverified')", [ids["mine@test.edu"]]);
  await db.query("INSERT INTO publications(owner_id,title,year,verification_status) VALUES($1,'Secret Other Persons Paper',2024,'confirmed')", [ids["other@test.edu"]]);
  const { rows: imported } = await db.query("INSERT INTO browser_imports(user_id,source_url,content,status) VALUES($1,'https://example.com/private','Energy PRIVATE_EMAIL@test.edu +7 700 000 00 00','accepted') RETURNING id", [ids["mine@test.edu"]]);
  await db.query("INSERT INTO extraction_drafts(user_id,source_id,record_type,data,model,status) VALUES($1,$2,'publication',$3,'test','confirmed')", [ids["mine@test.edu"], imported[0].id, JSON.stringify({ title: "Energy private draft", email: "PRIVATE_DRAFT@test.edu" })]);
  const tools = toolRunner(db, ids["mine@test.edu"]);
  assert.deepEqual(JSON.parse(await tools.run("summarize_my_publications")), {
    total: 1,
    byYear: { 2025: 1 },
    byStatus: { unverified: 1 },
  });
  const pending = JSON.parse(await tools.run("list_pending_items"));
  assert.equal(pending.unverifiedPublications, 1);
  assert.equal(pending.unverifiedPublicationSamples[0].title, "Smart Campus Energy Optimization");

  const seen = [];
  const writes = [];
  const ai = { json: async ({ model, user, schema }) => {
    seen.push(user);
    assert.equal(model, "qwen3:4b");
    assert.ok(schema.required.includes("tool"));
    if (!/TOOL RESULTS SO FAR/.test(user))
      return { tool: "search_my_records", args: { query: "Energy" }, answer: "{" };
    return { tool: null, args: {}, answer: "You have one article: Smart Campus Energy Optimization (2025) [publications]." };
  } };
  const app = await createApp(db, { ai: { client: ai, fetcher: async (url) => {
    if (url.pathname === "/api/tags") return Response.json({ models: [{ name: "qwen3:4b" }] });
    if (url.pathname === "/api/chat") return Response.json({ done: true, message: { content: "Plain reply" }, done_reason: "stop" });
    return Response.json({});
  } } });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const login = async (e) => (await fetch(base + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" }, body: JSON.stringify({ email: e, password: "Test-password-123" }) })).headers.get("set-cookie").split(";")[0];
  const cookie = await login("mine@test.edu");
  // The chat uses local models when the model is installed; here the status check
  // is answered by the mock fetcher below, so use the local path directly.
  const r = await fetch(base + "/ai/chat", { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "http://localhost:5173" }, body: JSON.stringify({ model: "qwen3:4b", grounding: "tools", messages: [{ role: "user", content: "what articles do I have about energy?" }] }) });
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.deepEqual(body.toolsUsed, ["search_my_records"]);
  assert.match(body.message.content, /Smart Campus Energy/);
  // The tool result that reached the model contains only this user's data.
  const toolResult = seen.at(-1);
  assert.match(toolResult, /Smart Campus Energy/);
  assert.doesNotMatch(toolResult, /Secret Other Persons Paper/);
  assert.doesNotMatch(toolResult, /PRIVATE_EMAIL|PRIVATE_DRAFT|Energy private draft|example\.com\/private/);
  // Nothing was written by the assistant.
  assert.equal((await db.query("SELECT count(*)::int AS n FROM publications")).rows[0].n, 2);
  assert.equal(writes.length, 0);
  // Older clients send my_records for local mode. Keep that route on bounded,
  // read-only tools instead of embedding the entire profile in the prompt.
  const focused = await fetch(base + "/ai/chat", { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "http://localhost:5173" }, body: JSON.stringify({ model: "qwen3:4b", grounding: "my_records", messages: [{ role: "user", content: "what articles do I have about energy?" }] }) });
  assert.equal(focused.status, 200);
  assert.deepEqual((await focused.json()).toolsUsed, ["search_my_records"]);
  // The default chat (grounding none) does not call tools.
  const plain = await fetch(base + "/ai/chat", { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "http://localhost:5173" }, body: JSON.stringify({ model: "qwen3:4b", grounding: "none", messages: [{ role: "user", content: "Hi" }] }) });
  assert.equal(plain.status, 200);
  const plainBody = await plain.json();
  assert.equal(plainBody.toolsUsed, undefined);
  assert.equal(plainBody.message.content, "Plain reply");
});

test("explicit questions use one model answer call and only the signed-in teacher's data", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  for (const email of ["mine@test.edu", "other@test.edu"])
    await db.query("INSERT INTO users(email,name,role,password_hash) VALUES($1,$1,'teacher',$2)", [email, await hashPassword("Test-password-123")]);
  const ids = Object.fromEntries((await db.query("SELECT email,id FROM users")).rows.map((r) => [r.email, r.id]));
  await db.query("INSERT INTO publications(owner_id,title,year,verification_status) VALUES($1,'My academic paper',2025,'unverified')", [ids["mine@test.edu"]]);
  await db.query("INSERT INTO publications(owner_id,title,year,verification_status) VALUES($1,'Private colleague paper',2024,'unverified')", [ids["other@test.edu"]]);
  await db.query("INSERT INTO faculty_profiles(user_id,details,education) VALUES($1,$2,$3)", [ids["mine@test.edu"], JSON.stringify({ name_latin: "My Academic Name", department: "Physics", phone: "PRIVATE_PHONE" }), JSON.stringify([{ level: "Bachelor", institution: "Test University", specialty: "Informatics", year: 2020, diploma_number: "SECRET_DIPLOMA" }])]);
  await db.query("INSERT INTO faculty_profiles(user_id,details) VALUES($1,$2)", [ids["other@test.edu"], JSON.stringify({ name_latin: "Other Academic Name", department: "Chemistry" })]);

  const cases = [
    ["How many of my publications are unverified?", "summarize_my_publications", '"total":1'],
    ["Сколько у меня публикаций и за какие годы?", "summarize_my_publications", '"2025":1'],
    ["Менде қанша жарияланым бар және олар қай жылдардан?", "summarize_my_publications", '"2025":1'],
    ["Which of my publications are not verified yet?", "list_pending_items", "My academic paper"],
    ["Жарияланымдарымның қайсысы әлі расталмаған?", "list_pending_items", "My academic paper"],
    ["Кратко расскажи о моем профиле.", "get_my_profile", "My Academic Name"],
    ["Как меня зовут?", "get_my_profile", "My Academic Name"],
    ["Где я училась?", "get_my_profile", "Test University"],
  ];
  for (const [question, expectedTool, expectedData] of cases) {
    const calls = [];
    const ai = { json: async (args) => (calls.push(args), { answer: "Answer [my records]." }) };
    const out = await runAssistantWithTools({ ai, model: "qwen3:4b", pool: db, userId: ids["mine@test.edu"], question });
    assert.deepEqual(out.tools, [expectedTool], question);
    assert.equal(calls.length, 1, question);
    assert.deepEqual(calls[0].schema.required, ["answer"], question);
    assert.ok(calls[0].user.includes(expectedData), question);
    assert.doesNotMatch(calls[0].user, /Private colleague paper|Other Academic Name|PRIVATE_PHONE|SECRET_DIPLOMA/, question);
  }

  for (const question of [
    "How many publications does my colleague have?",
    "Why are my publications unverified?",
  ]) {
    const calls = [];
    const ai = { json: async (args) => (calls.push(args), { tool: null, args: {}, answer: "Needs a normal answer." }) };
    const out = await runAssistantWithTools({ ai, model: "qwen3:4b", pool: db, userId: ids["mine@test.edu"], question });
    assert.deepEqual(out.tools, [], question);
    assert.equal(calls.length, 1, question);
    assert.ok(calls[0].schema.required.includes("tool"), question);
  }
});

test("app how-to questions get the matching help text without a model refusal", () => {
  assert.equal(helpTopicFor("Как загрузить CV?"), "documents");
  assert.equal(helpTopicFor("How do I connect OneDrive?"), "onedrive");
  assert.equal(helpTopicFor("Где данные доступа?"), "access");
  assert.equal(helpTopicFor("What should I update in my profile?"), "profile_edit");
  assert.match(HELP.documents, /Upload a CV/);
  assert.match(HELP.onedrive, /Connect OneDrive/);
  assert.match(HELP.profile_edit, /Edit your profile/);
});
