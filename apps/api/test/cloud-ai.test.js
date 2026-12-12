import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import { cloudAiRouter, pickModel, usableModels } from "../src/cloud-ai.js";

const catalog = [
  { id: "vendor/cheap-small", name: "Cheap small", context_length: 8000, pricing: { prompt: "0.0000001", completion: "0.0000002" }, supported_parameters: [], architecture: { output_modalities: ["text"] } },
  { id: "vendor/json-mid", name: "JSON mid", context_length: 64000, pricing: { prompt: "0.000001", completion: "0.000002" }, supported_parameters: ["response_format"], architecture: { output_modalities: ["text"] } },
  { id: "vendor/big-expensive", name: "Big", context_length: 400000, pricing: { prompt: "0.00001", completion: "0.00003" }, supported_parameters: ["response_format"], architecture: { output_modalities: ["text"] } },
  { id: "vendor/image-only", name: "Image", context_length: 10000, pricing: { prompt: "0.000001", completion: "0.000001" }, architecture: { output_modalities: ["image"] } },
  { id: "vendor/no-price", name: "No price", context_length: 10000 },
  { id: "vendor/broken-price", name: "Broken price", context_length: 10000, pricing: { prompt: "NaN", completion: "-1" } },
];

test("model picking follows the task rules and skips unsuitable models", () => {
  assert.deepEqual(usableModels(catalog).map((m) => m.id), ["vendor/cheap-small", "vendor/json-mid", "vendor/big-expensive"]);
  assert.equal(pickModel("quick", catalog).id, "vendor/cheap-small");
  assert.equal(pickModel("json", catalog).id, "vendor/json-mid", "cheapest with JSON support and enough context");
  assert.equal(pickModel("long", catalog).id, "vendor/big-expensive", "largest context");
  assert.equal(pickModel("chat", catalog).id, "vendor/json-mid", "middle price tier with 32k context");
  assert.match(pickModel("json", catalog).reason, /cheapest model that supports JSON output/);
  assert.equal(pickModel("json", []), null, "no models and no default: nothing is chosen");
  assert.equal(pickModel("json", [], "vendor/fallback").id, "vendor/fallback");
  assert.deepEqual(usableModels([null, {}, { id: "x", context_length: 20000, pricing: { prompt: "0", completion: "0" } }]).map((m) => m.id), ["x"]);
});

test("cloud AI: consent first, catalogue summary and a routed answer", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const user = (await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('c@test.edu','C','teacher','x') RETURNING id")).rows[0].id;
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/api/v1/models")) return new Response(JSON.stringify({ data: catalog }), { status: 200 });
    if (String(url).endsWith("/chat/completions")) return new Response(JSON.stringify({ choices: [{ message: { content: "Hello from the model" } }] }), { status: 200 });
    return new Response("{}", { status: 500 });
  };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: user, role: "teacher" }; next(); });
  app.use("/api/cloud-ai", cloudAiRouter({ pool: db, fetcher, apiKey: "test-key", fallbackModel: "vendor/fallback" }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api/cloud-ai`;

  const cat = await (await fetch(base + "/catalog")).json();
  assert.equal(cat.configured, true);
  assert.equal(cat.count, 3);
  assert.ok(cat.picks.find((p) => p.task === "json").id === "vendor/json-mid");
  assert.ok(!JSON.stringify(cat).includes("test-key"), "the key is never returned");

  // Without consent the prompt is not sent
  const denied = await fetch(base + "/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task: "quick", prompt: "hi" }) });
  assert.equal(denied.status, 403);
  assert.equal(calls.filter((c) => c.url.includes("chat/completions")).length, 0);

  await db.query("INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'ai_assistant',true)", [user]);
  const ok = await (await fetch(base + "/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task: "quick", prompt: "hi" }) })).json();
  assert.equal(ok.answer, "Hello from the model");
  assert.equal(ok.model, "vendor/cheap-small");
  assert.match(ok.reason, /cheapest model/);
  const sent = JSON.parse(calls.find((c) => c.url.includes("chat/completions")).init.body);
  assert.equal(sent.model, "vendor/cheap-small");
  assert.equal(sent.max_tokens, 1024);
});

test("cloud AI falls back when the catalogue is unavailable and reports provider failures safely", async (t) => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: "u" }; next(); });
  let providerStatus = 200;
  app.use("/api/cloud-ai", cloudAiRouter({
    pool: { query: async () => ({ rows: [{ granted: true }] }) },
    apiKey: "test-secret",
    fallbackModel: "vendor/fallback",
    fetcher: async (url) => String(url).endsWith("/models")
      ? new Response("{}", { status: 503 })
      : providerStatus === 200
        ? Response.json({ choices: [{ message: { content: "Fallback works" } }] })
        : Response.json({ error: { message: "test-secret" } }, { status: providerStatus }),
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const ask = () => fetch(`http://127.0.0.1:${server.address().port}/api/cloud-ai/ask`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "Hi" }),
  });
  const ok = await (await ask()).json();
  assert.equal(ok.answer, "Fallback works");
  assert.equal(ok.model, "vendor/fallback");
  providerStatus = 402;
  const limited = await ask();
  assert.equal(limited.status, 502);
  assert.match((await limited.text()), /credits/);
  providerStatus = 429;
  const throttled = await ask();
  assert.equal(throttled.status, 429);
  assert.ok(!(await throttled.text()).includes("test-secret"));
});
