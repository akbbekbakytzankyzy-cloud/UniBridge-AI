import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import { browserImportsRouter } from "../src/browser-imports.js";

test("pasted page text is saved for review, and unattached websites are refused", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const user = (await db.query("INSERT INTO users(email,name,role,password_hash) VALUES('p@test.edu','P','teacher','x') RETURNING id")).rows[0].id;

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: user, role: "teacher" }; next(); });
  app.use("/api/browser-imports", browserImportsRouter(db, {}));
  app.use((err, req, res, next) => (err.issues ? res.status(400).json({ error: "Invalid input" }) : res.status(500).json({ error: "boom" })));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api/browser-imports/paste`;
  const post = (body) => fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  // Known source: saved as a pending snapshot with the official address
  const ok = await post({ source: "du", content: "Abitova Gulnara. Associate professor. Publications: 12." });
  assert.equal(ok.status, 201);
  const saved = (await db.query("SELECT source_url,status,content FROM browser_imports WHERE user_id=$1", [user])).rows;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].source_url, "https://du.astanait.edu.kz/");
  assert.equal(saved[0].status, "pending");

  // Too short to be a page
  assert.equal((await post({ source: "du", content: "short" })).status, 400);
  // Other website that was not attached first
  assert.equal((await post({ source: "other", sourceUrl: "https://example.org/profile", content: "Some profile text here." })).status, 403);
  // Plain http is never accepted
  assert.equal((await post({ source: "other", sourceUrl: "http://example.org/profile", content: "Some profile text here." })).status, 400);
  // Still exactly one saved snapshot
  assert.equal((await db.query("SELECT count(*)::int AS n FROM browser_imports WHERE user_id=$1", [user])).rows[0].n, 1);
});
