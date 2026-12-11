import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { z } from "zod";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import { tasksRouter } from "../src/tasks.js";

test("task blocks: headings and notes save without deadlines, indents are bounded", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const owner = (await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('b@test.edu','B','teacher','x') RETURNING id")).rows[0].id;
  const list = (await db.query("INSERT INTO task_lists(owner_id,list_date) VALUES($1,'2026-12-10') RETURNING id", [owner])).rows[0].id;

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: owner, role: "teacher" }; next(); });
  app.use("/api/tasks", tasksRouter({ pool: db, fetcher: async () => { throw new Error("no network"); } }));
  app.use((error, req, res, next) => (error instanceof z.ZodError ? res.status(400).json({ error: "Invalid input" }) : next(error)));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const url = `http://127.0.0.1:${server.address().port}/api/tasks/lists/${list}`;
  const put = (body) => fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  const full = { title: "Essay", description: "Grade it", deadline: "2026-12-12", done: false };
  const blocks = [
    { title: "Week 1", description: "", deadline: null, kind: "heading", indent: 0 },
    { ...full, kind: "task", indent: 1 },
    { title: "Remember the room booking", description: "", deadline: null, kind: "note", indent: 2 },
  ];
  const saved = await put({ template: "checklist", status: "saved", tasks: blocks });
  assert.equal(saved.status, 200, await saved.clone().text());

  const read = await (await fetch(url)).json();
  assert.deepEqual(read.tasks.map((x) => [x.kind, x.indent]), [["heading", 0], ["task", 1], ["note", 2]]);

  // A task without a deadline still blocks saving, and only tasks are listed as missing.
  const incomplete = await put({ template: "checklist", status: "saved", tasks: [{ title: "", description: "", deadline: null, kind: "heading", indent: 0 }, { title: "", description: "", deadline: null, kind: "task", indent: 0 }] });
  assert.equal(incomplete.status, 400);
  const body = await incomplete.json();
  assert.deepEqual(body.rows, [{ row: 2, kind: "task", missing: ["title", "description", "deadline"] }]);

  // Drafts may keep gaps; indent beyond 3 is rejected by the schema.
  assert.equal((await put({ template: "checklist", status: "draft", tasks: [{ title: "", description: "", deadline: null, kind: "task", indent: 0 }] })).status, 200);
  assert.equal((await put({ template: "checklist", status: "draft", tasks: [{ title: "x", description: "", deadline: null, kind: "task", indent: 5 }] })).status, 400);
});
