import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { createApp } from "../src/app.js";
import { applyMigrations } from "../src/migrations.js";
import { hashPassword } from "../src/security.js";

test("research projects link only to the owner's own publications", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  for (const email of ["teacher@test.edu", "other@test.edu"])
    await db.query(
      "INSERT INTO users(email,name,role,password_hash) VALUES($1,'Test teacher','teacher',$2)",
      [email, await hashPassword("Test-password-123")],
    );
  const app = await createApp(db);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api`;

  async function login(email) {
    const res = await fetch(base + "/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" },
      body: JSON.stringify({ email, password: "Test-password-123" }),
    });
    assert.equal(res.status, 200);
    return res.headers.getSetCookie()[0].split(";")[0];
  }
  const call = (path, cookie, body, method = body === undefined ? "GET" : "POST") =>
    fetch(base + path, {
      method,
      headers: { Origin: "http://localhost:5173", Cookie: cookie, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const teacher = await login("teacher@test.edu");
  const other = await login("other@test.edu");

  const { rows: [{ id: pubId }] } = await db.query(
    "INSERT INTO publications(owner_id,title,venue,authors,source) SELECT id,'Grant paper','','','manual' FROM users WHERE email='teacher@test.edu' RETURNING id",
  );

  let res = await call("/faculty/projects", teacher, {
    title: "Digital assessment pilot", role: "Principal investigator", funder: "Local fund",
    start_year: 2024, end_year: 2026,
  });
  assert.equal(res.status, 201);
  const { project } = await res.json();

  res = await call("/faculty/projects", teacher, { title: "Bad years", start_year: 2026, end_year: 2024 });
  assert.equal(res.status, 400);

  // Linking another teacher's publication to my project is refused.
  const { rows: [{ id: foreignPub }] } = await db.query(
    "INSERT INTO publications(owner_id,title,venue,authors,source) SELECT id,'Not mine','','','manual' FROM users WHERE email='other@test.edu' RETURNING id",
  );
  res = await call(`/faculty/projects/${project.id}/publications`, teacher, { publication_id: foreignPub });
  assert.equal(res.status, 404);

  res = await call(`/faculty/projects/${project.id}/publications`, teacher, { publication_id: pubId });
  assert.equal(res.status, 201);
  res = await call(`/faculty/projects/${project.id}/publications`, teacher, { publication_id: pubId });
  assert.equal(res.status, 200);

  res = await call("/faculty/projects", teacher);
  const { projects } = await res.json();
  assert.deepEqual(projects[0].publication_ids, [pubId]);

  // Another teacher sees none of it and cannot remove the link.
  res = await call("/faculty/projects", other);
  assert.deepEqual((await res.json()).projects, []);
  assert.equal((await call(`/faculty/projects/${project.id}/publications/${pubId}`, other, undefined, "DELETE")).status, 404);

  res = await call(`/faculty/projects/${project.id}/publications/${pubId}`, teacher, undefined, "DELETE");
  assert.equal(res.status, 204);
  res = await call(`/faculty/projects/${project.id}`, teacher, undefined, "DELETE");
  assert.equal(res.status, 204);
});
