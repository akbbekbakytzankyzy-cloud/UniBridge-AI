import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { z } from "zod";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import { tasksRouter } from "../src/tasks.js";
import { toolRunner, identityAnswer } from "../src/assistant-tools.js";

test("suggestions: deadlines from mail, accept with changes, dismiss, assistant proposals", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const owner = (await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('s@test.edu','Aigul','teacher','x') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'mail_metadata',true)", [owner]);
  await db.query("INSERT INTO inbox_messages(owner_id,received_at,sender,subject,body) VALUES($1,now(),'registrar@uni.edu','Submit report by 2026-12-15','Details inside'),($1,now(),'news@uni.edu','Campus news','No date here')", [owner]);

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: owner, role: "teacher" }; next(); });
  app.use("/api/tasks", tasksRouter({ pool: db, fetcher: async () => { throw new Error("no network"); } }));
  app.use((error, req, res, next) => (error instanceof z.ZodError ? res.status(400).json({ error: "Invalid input" }) : next(error)));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api/tasks`;
  const json = (path, method = "GET", body) => fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

  // 1. Only the message with a deadline becomes a suggestion, and only once.
  let open = await json("/suggestions");
  assert.equal(open.body.suggestions.length, 1);
  assert.equal(open.body.suggestions[0].deadline, "2026-12-15");
  assert.equal(open.body.suggestions[0].title, "Submit report by 2026-12-15");
  await json("/suggestions");
  assert.equal((await json("/suggestions")).body.suggestions.length, 1, "no duplicates on reload");

  // 2. Accept with a changed title: one task lands on the deadline day, status is accepted.
  const id = open.body.suggestions[0].id;
  const accepted = await json(`/suggestions/${id}/accept`, "POST", { title: "Send Q4 report to dean" });
  assert.equal(accepted.status, 201);
  const day = await (await fetch(`${base}/due?date=2026-12-15`)).json();
  assert.deepEqual(day.tasks.map((x) => x.title), ["Send Q4 report to dean"]);
  assert.equal((await json("/suggestions")).body.suggestions.length, 0, "accepted suggestions leave the open list");
  assert.equal((await json(`/suggestions/${id}/accept`, "POST", {})).status, 404, "cannot accept twice");

  // 3. Dismissed suggestions do not come back for the same message.
  await db.query("INSERT INTO inbox_messages(owner_id,received_at,sender,subject,body) VALUES($1,now(),'x@uni.edu','Deadline 2026-12-20','')", [owner]);
  const second = (await json("/suggestions")).body.suggestions;
  assert.equal(second.length, 1);
  assert.equal((await json(`/suggestions/${second[0].id}/dismiss`, "POST")).status, 200);
  assert.equal((await json("/suggestions")).body.suggestions.length, 0, "dismissed suggestion is not regenerated");

  // 4. Assistant proposals: nothing is written without the ai_assistant permission.
  const runner = toolRunner(db, owner);
  const denied = JSON.parse(await runner.run("suggest_task", { title: "Prepare lecture 5", deadline: "2026-12-18" }));
  assert.ok(denied.error, "blocked without permission");
  await db.query("INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'ai_assistant',true)", [owner]);
  const saved = JSON.parse(await runner.run("suggest_task", { title: "Prepare lecture 5", deadline: "2026-12-18" }));
  assert.equal(saved.saved_as_suggestion, true);
  const proposed = (await json("/suggestions")).body.suggestions;
  assert.deepEqual(proposed.map((x) => [x.title, x.deadline]), [["Prepare lecture 5", "2026-12-18"]]);
  await json(`/suggestions/${proposed[0].id}/accept`, "POST");
  assert.deepEqual((await (await fetch(`${base}/due?date=2026-12-18`)).json()).tasks.map((x) => x.title), ["Prepare lecture 5"]);
});

test("identity: answered from the account, in the language of the question", async () => {
  assert.equal(identityAnswer("Aigul", "teacher", "what is my name?"), "Your name is Aigul (role: teacher).");
  assert.equal(identityAnswer("Айгүл", "teacher", "как меня зовут?"), "Вас зовут Айгүл (роль: teacher).");
  assert.equal(identityAnswer(null, null, "who am i"), "Your account does not have a name set.");
});
