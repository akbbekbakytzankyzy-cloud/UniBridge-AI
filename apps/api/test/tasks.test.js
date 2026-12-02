import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { z } from "zod";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import { tasksRouter, findDeadline, sanitizeAiTasks } from "../src/tasks.js";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("pure helpers: deadlines and AI output are read safely", () => {
  assert.equal(findDeadline("Submit by 2026-12-05 please"), "2026-12-05");
  assert.equal(findDeadline("Deadline 05.12.2026"), "2026-12-05");
  assert.equal(findDeadline("Deadline 31.02.2026"), null);
  assert.equal(findDeadline("Deadline 2026-13-99"), null);
  assert.equal(findDeadline("no date here"), null);
  const msgs = [{ id: "a", subject: "S" }];
  assert.deepEqual(
    sanitizeAiTasks({ tasks: [{ title: "Do it", description: "", deadline: "2026-13-99", source: 1 }, { title: "Bad source", source: 9 }] }, msgs),
    [{ title: "Do it", description: "S", deadline: null, source_message_id: "a" }],
  );
});

test("tasks: consent, date filter, required fields and user isolation", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const owner = (await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('s@test.edu','S','student','x') RETURNING id")).rows[0].id;
  const stranger = (await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('x@test.edu','X','student','x') RETURNING id")).rows[0].id;

  let ollamaMode = "off";
  const fetcher = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/api/tags")) return ollamaMode === "off" ? json({}, 500) : json({ models: [{ name: ollamaMode === "embedding" ? "bge-m3:latest" : "qwen3:1.7b" }] });
    if (url.endsWith("/api/chat"))
      return json({ done: true, message: { role: "assistant", content: JSON.stringify({ tasks: ollamaMode === "empty" ? [] : [{ title: "Send report", description: "Send the Q4 report to the dean.", deadline: "2026-12-07", source: 1 }] }) } });
    return json({}, 500);
  };

  const app = express();
  app.use(express.json());
  let current = owner;
  app.use((req, res, next) => { req.user = { id: current, role: "student" }; next(); });
  app.use("/api/tasks", tasksRouter({ pool: db, fetcher }));
  app.use((error, req, res, next) =>
    error instanceof z.ZodError
      ? res.status(400).json({ error: "Invalid input" })
      : next(error),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api/tasks`;
  const call = (path, body, method = body === undefined ? "GET" : "POST") =>
    fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

  // Import two emails for 1 Dec 2026, one for another day
  await call("/messages", { sender: "registrar@uni.edu", subject: "Submit report by 2026-12-05", body: "Please send the Q4 report.", received_at: "2026-12-01T09:00:00Z" });
  await call("/messages", { sender: "dean@uni.edu", subject: "Budget note", body: "Deadline 05.12.2026 for the budget form.", received_at: "2026-12-01T15:00:00Z" });
  await call("/messages", { sender: "old@uni.edu", subject: "Old", body: "x", received_at: "2026-11-20T09:00:00Z" });
  await call("/messages", { sender: "night@uni.edu", subject: "Night message", body: "x", received_at: "2026-11-30T21:30:00Z" });

  // 1. Without consent the messages are not shown
  const denied = await call("/messages?date=2026-12-01");
  assert.equal(denied.status, 403);
  assert.deepEqual((await denied.json()).missing, ["mail_metadata"]);

  // 2. Metadata only: list is shown, bodies are hidden
  await call("/access", { scope: "mail_metadata", granted: true }, "PUT");
  const meta = await (await call("/messages?date=2026-12-01")).json();
  assert.equal(meta.messages.length, 2, "filter by date");
  assert.equal(meta.content_access, false);
  assert.ok(meta.messages.every((m) => m.body === null));
  const localDay = new URLSearchParams({ date: "2026-12-01", day_start: "2026-11-30T19:00:00Z", day_end: "2026-12-01T19:00:00Z" });
  const localMessages = await (await call(`/messages?${localDay}`)).json();
  assert.equal(localMessages.messages.length, 3, "local midnight uses the browser's day boundaries");
  assert.equal((await call("/messages?date=2026-02-31")).status, 400);
  assert.equal((await call("/messages?date=2026-12-01&day_start=2026-11-30T19%3A00%3A00Z&day_end=2026-12-02T19%3A00%3A00Z")).status, 400);

  // 3. Generation needs the other two grants too
  const partial = await call("/generate", { date: "2026-12-01" });
  assert.equal(partial.status, 403);
  assert.deepEqual((await partial.json()).missing, ["mail_content", "ai_assistant"]);
  assert.equal((await call("/generate", { date: "2026-02-31" })).status, 400);

  // 4. All grants: rule-based draft with deadlines found in the text
  await call("/access", { scope: "mail_content", granted: true }, "PUT");
  await call("/access", { scope: "ai_assistant", granted: true }, "PUT");
  const gen = await (await call("/generate", { date: "2026-12-01" })).json();
  assert.equal(gen.created_by, "rules");
  assert.equal(gen.tasks, 2);
  const list = await (await call(`/lists/${gen.list_id}`)).json();
  assert.equal(list.list.status, "draft");
  assert.deepEqual(list.tasks.map((t) => t.deadline), ["2026-12-05", "2026-12-05"], "both emails state the same deadline");

  // 5. A draft can be saved with gaps, a saved list cannot
  const draftSave = await call(`/lists/${gen.list_id}`, { template: "table", status: "draft", tasks: list.tasks.map((t) => ({ ...t, deadline: t.deadline })) }, "PUT");
  assert.equal(draftSave.status, 200);
  const withGap = list.tasks.map((t, i) => ({ ...t, deadline: i === 0 ? null : t.deadline }));
  const blocked = await call(`/lists/${gen.list_id}`, { template: "table", status: "saved", tasks: withGap }, "PUT");
  assert.equal(blocked.status, 400);
  const body = await blocked.json();
  assert.equal(body.code, "incomplete");
  assert.ok(body.rows.some((r) => r.missing.includes("deadline")));
  assert.equal((await call(`/lists/${gen.list_id}`)).status, 200);

  // 6. Filling every field lets the list be saved
  const fixed = list.tasks.map((t) => ({ id: t.id, title: t.title, description: t.description || "Check the email for details.", deadline: t.deadline || "2026-12-08", done: false }));
  assert.equal((await call(`/lists/${gen.list_id}`, { template: "checklist", status: "saved", tasks: fixed }, "PUT")).status, 200);
  const saved = await (await call(`/lists/${gen.list_id}`)).json();
  assert.equal(saved.list.status, "saved");
  assert.equal(saved.list.template, "checklist");
  assert.equal(saved.tasks.length, 2);

  // 7. A bad date format is refused
  assert.equal((await call(`/lists/${gen.list_id}`, { template: "checklist", status: "draft", tasks: [{ title: "a", description: "b", deadline: "05/12/2026", done: false }] }, "PUT")).status, 400);

  // 8. Another user cannot see this list
  current = stranger;
  assert.equal((await call(`/lists/${gen.list_id}`)).status, 404);
  current = owner;

  // 9. With the AI assistant running, tasks come from the model
  ollamaMode = "on";
  const ai = await (await call("/generate", { date: "2026-12-01", template: "checklist" })).json();
  assert.equal(ai.created_by, "ai");
  const aiList = await (await call(`/lists/${ai.list_id}`)).json();
  assert.equal(aiList.tasks[0].title, "Send report");
  assert.equal(aiList.tasks[0].deadline, "2026-12-07");

  // Empty or unusable model output must not silently create an empty AI list.
  ollamaMode = "empty";
  const fallback = await (await call("/generate", { date: "2026-12-01" })).json();
  assert.equal(fallback.created_by, "rules");
  assert.equal(fallback.tasks, 2);

  ollamaMode = "embedding";
  const embedding = await (await call("/generate", { date: "2026-12-01" })).json();
  assert.equal(embedding.created_by, "rules", "embedding models must never be used for chat");
});
