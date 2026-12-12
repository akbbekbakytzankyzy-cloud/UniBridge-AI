import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { createApp } from "../src/app.js";
import { applyMigrations } from "../src/migrations.js";
import { hashPassword } from "../src/security.js";
import { hasCloudProfileGrant, hasCloudRecordGrant } from "../src/cloud-grant.js";

test("one cloud switch covers profile and record AI and withdraws older grants when off", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  await db.query(
    "INSERT INTO users(email,name,role,password_hash) VALUES($1,$2,'teacher',$3)",
    ["teacher@test.edu", "Test teacher", await hashPassword("Test-password-123")],
  );
  const { rows: [{ id: userId }] } = await db.query("SELECT id FROM users WHERE email='teacher@test.edu'");

  const app = await createApp(db);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api`;

  const login = await fetch(base + "/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" },
    body: JSON.stringify({ email: "teacher@test.edu", password: "Test-password-123" }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie()[0].split(";")[0];
  const put = (body) =>
    fetch(base + "/tasks/access", {
      method: "PUT",
      headers: { Origin: "http://localhost:5173", Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  // Nothing granted yet.
  assert.equal(await hasCloudProfileGrant(db, userId), false);
  assert.equal(await hasCloudRecordGrant(db, userId), false);

  // An older narrow grant keeps working on its own.
  await db.query("INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'cloud_record_ai',true)", [userId]);
  assert.equal(await hasCloudRecordGrant(db, userId), true);
  assert.equal(await hasCloudProfileGrant(db, userId), false);
  await db.query("UPDATE data_access SET granted=false WHERE owner_id=$1 AND scope='cloud_record_ai'", [userId]);

  // The single switch applies to both.
  assert.equal((await put({ scope: "cloud_ai", granted: true })).status, 200);
  assert.equal(await hasCloudProfileGrant(db, userId), true);
  assert.equal(await hasCloudRecordGrant(db, userId), true);

  // Turning it off withdraws the older grants as well.
  await db.query(
    "INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'cloud_profile_ai',true) ON CONFLICT(owner_id,scope) DO UPDATE SET granted=true",
    [userId],
  );
  assert.equal((await put({ scope: "cloud_ai", granted: false })).status, 200);
  assert.equal(await hasCloudProfileGrant(db, userId), false);
  assert.equal(await hasCloudRecordGrant(db, userId), false);
  const { rows } = await db.query("SELECT granted FROM data_access WHERE owner_id=$1 AND scope='cloud_profile_ai'", [userId]);
  assert.equal(rows[0].granted, false);
});
