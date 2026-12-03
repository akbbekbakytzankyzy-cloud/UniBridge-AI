import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { createApp } from "../src/app.js";
import { applyMigrations } from "../src/migrations.js";
import { hashPassword } from "../src/security.js";
import { autoAi } from "./auto-ai.js";

test("autofill chooses the provider itself: cloud only with consent, local otherwise, local when cloud fails", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('t@test.edu','Teacher','teacher',$1)", [await hashPassword("Test-password-123")]);
  const { rows: [{ id: uid }] } = await db.query("SELECT id FROM users");
  await db.query("INSERT INTO faculty_profiles(user_id,details,revision) VALUES($1,'{}'::jsonb,1)", [uid]);
  await db.query("INSERT INTO publications(owner_id,title,year,verification_status) VALUES($1,'Confirmed paper',2025,'confirmed')", [uid]);
  const calls = [];
  let cloudDown = false;
  const ai = autoAi({
    cloudConfigured: true,
    localModels: async () => [{ name: "qwen3:4b" }],
    json: async (args) => {
      calls.push(args);
      if (args.provider === "cloud" && cloudDown) throw new Error("OpenRouter returned 503");
      return { suggestions: [] };
    },
  });
  const app = await createApp(db, { ai: { client: ai } });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const cookie = (await fetch(base + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" }, body: JSON.stringify({ email: "t@test.edu", password: "Test-password-123" }) })).headers.get("set-cookie").split(";")[0];
  const post = (path, body) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "http://localhost:5173" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

  const options = await fetch(base + "/autofill/options", { headers: { Cookie: cookie } }).then((r) => r.json());
  assert.equal(options.cloud.available, true);
  assert.equal(options.local, undefined, "no model list is offered to the owner");

  // Provider and model are no longer request fields: the request is refused, not obeyed.
  assert.equal((await post("/autofill/profile/suggest", { provider: "cloud", sources: ["publications"] })).status, 400);
  assert.equal(calls.length, 0);

  // No consent: the data stays local even though cloud is configured.
  const local = await post("/autofill/profile/suggest", { sources: ["publications"] });
  assert.equal(local.status, 200);
  assert.deepEqual([calls[0].provider, calls[0].model], ["local", "qwen3:4b"]);

  // With consent: cloud answers first, with the server's configured cloud model.
  const cloud = await post("/autofill/profile/suggest", { cloudConsent: true, sources: ["publications"] });
  assert.equal(cloud.status, 200);
  assert.deepEqual([calls[1].provider, calls[1].model], ["cloud", "anthropic/claude-haiku-5.5"]);
  assert.equal(cloud.body.provider, "cloud");
  assert.match(calls[1].user, /Confirmed paper/);

  // Cloud fails: the same request is answered by the local model.
  cloudDown = true;
  const fallback = await post("/autofill/profile/suggest", { cloudConsent: true, sources: ["publications"] });
  assert.equal(fallback.status, 200);
  assert.deepEqual([calls[2].provider, calls[3].provider], ["cloud", "local"]);
  assert.equal(fallback.body.provider, "local");

  const { rows: history } = await db.query(
    "SELECT source,model,status FROM autofill_events WHERE owner_id=$1 AND action='lookup' ORDER BY created_at",
    [uid],
  );
  assert.deepEqual(history.map(({ source, model, status }) => ({ source, model, status })), [
    { source: "Ollama", model: "qwen3:4b", status: "not_found" },
    { source: "OpenRouter", model: "anthropic/claude-haiku-5.5", status: "not_found" },
    { source: "Ollama", model: "qwen3:4b", status: "not_found" },
  ]);
});
