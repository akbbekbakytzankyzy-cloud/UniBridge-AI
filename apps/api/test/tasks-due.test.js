import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import { tasksRouter } from "../src/tasks.js";

test("tasks due on a day: only the owner\x27s open and closed tasks for that date", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const owner = (await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('t@test.edu','T','teacher','x') RETURNING id")).rows[0].id;
  const other = (await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('o@test.edu','O','teacher','x') RETURNING id")).rows[0].id;
  const list = (await db.query("INSERT INTO task_lists(owner_id,list_date) VALUES($1,'2026-12-10') RETURNING id", [owner])).rows[0].id;
  const otherList = (await db.query("INSERT INTO task_lists(owner_id,list_date) VALUES($1,'2026-12-10') RETURNING id", [other])).rows[0].id;
  await db.query("INSERT INTO tasks(list_id,position,title,description,deadline,done) VALUES($1,0,'Grade essays','x','2026-12-10',false),($1,1,'Finished','x','2026-12-10',true),($1,2,'Later','x','2026-12-11',false)", [list]);
  await db.query("INSERT INTO tasks(list_id,position,title,description,deadline,done) VALUES($1,0,'Not mine','x','2026-12-10',false)", [otherList]);

  const app = express();
  let current = owner;
  app.use((req, res, next) => { req.user = { id: current, role: "teacher" }; next(); });
  app.use("/api/tasks", tasksRouter({ pool: db, fetcher: async () => { throw new Error("no network in tests"); } }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api/tasks/due`;

  const bad = await fetch(`${base}?date=2026-13-40`);
  assert.equal(bad.status, 400);

  const day = await (await fetch(`${base}?date=2026-12-10`)).json();
  assert.deepEqual(day.tasks.map((x) => x.title), ["Grade essays", "Finished"], "open first, own lists only");
  assert.equal(day.tasks[0].deadline, "2026-12-10");

  current = other;
  const theirs = await (await fetch(`${base}?date=2026-12-10`)).json();
  assert.deepEqual(theirs.tasks.map((x) => x.title), ["Not mine"]);
});
