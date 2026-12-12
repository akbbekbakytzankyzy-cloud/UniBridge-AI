import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { createApp } from "../src/app.js";
import { applyMigrations } from "../src/migrations.js";
import { parseSourceUrl } from "../src/source-links.js";

test("custom source URL validation rejects private and credential-bearing targets", () => {
  for (const value of [
    "http://scholar.example.org/profile", "https://127.0.0.1/", "https://[::1]/",
    "https://localhost/", "https://campus.local/", "https://account.internal/",
    "https://user:pass@public.org/", "https://public.org:8443/",
    "javascript:alert(1)",
  ]) assert.throws(() => parseSourceUrl(value));
  assert.deepEqual(parseSourceUrl("https://research.example.edu/profile?token=secret#part"), {
    hostname: "research.example.edu",
    sourceUrl: "https://research.example.edu/profile",
  });
});

test("attached custom sources are private, revocable and tied to one-use import codes", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const app = await createApp(db, { allowRegistration: true });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const request = (path, method = "GET", body, cookie = "") => fetch(base + path, {
    method,
    headers: { Origin: "http://localhost:5173", "Content-Type": "application/json", Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const signup = async (email) => {
    const response = await request("/auth/register", "POST", { name: email, email, password: "Long-password-123" });
    assert.equal(response.status, 201);
    return response.headers.get("set-cookie").split(";")[0];
  };
  const owner = await signup("source-owner@test.edu");
  const other = await signup("other-owner@test.edu");
  assert.equal((await request("/source-links")).status, 401);
  assert.equal((await request("/browser-imports/code", "POST", { sourceUrl: "https://research.example.edu/" }, owner)).status, 400);
  assert.equal((await request("/source-links", "POST", { url: "https://127.0.0.1/" }, owner)).status, 400);
  assert.equal((await request("/source-links", "POST", { url: "https://research.example.edu/", password: "secret" }, owner)).status, 400);
  const created = await request("/source-links", "POST", {
    url: "https://research.example.edu/profile?session=secret#draft",
    label: "My research page",
  }, owner);
  assert.equal(created.status, 201);
  assert.equal((await created.json()).source.source_url, "https://research.example.edu/profile");
  assert.deepEqual((await (await request("/source-links", "GET", undefined, other)).json()).sources, []);
  assert.equal((await request("/browser-imports/code", "POST", { sourceUrl: "https://research.example.edu/profile" }, other)).status, 400);
  const issued = await request("/browser-imports/code", "POST", { sourceUrl: "https://research.example.edu/profile" }, owner);
  assert.equal(issued.status, 200);
  const { code } = await issued.json();
  const validate = (token, sourceUrl) => fetch(base + "/browser-import/validate", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, sourceUrl }),
  });
  const capture = (token, sourceUrl) => fetch(base + "/browser-import/native-capture", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, sourceUrl, content: "Synthetic public CV" }),
  });
  assert.equal((await validate(code, "https://other.example.edu/")).status, 403);
  assert.equal((await capture(code, "https://other.example.edu/")).status, 401);
  assert.equal((await validate(code, "https://research.example.edu/profile")).status, 200);
  assert.equal((await capture(code, "https://research.example.edu/profile?token=never-store#x")).status, 201);
  assert.equal((await capture(code, "https://research.example.edu/profile")).status, 401);
  const imports = (await (await request("/browser-imports", "GET", undefined, owner)).json()).imports;
  assert.equal(imports.length, 1);
  assert.equal(imports[0].source_url, "https://research.example.edu/profile");
  assert.equal(imports[0].source, "My research page");
  const second = (await (await request("/browser-imports/code", "POST", { sourceUrl: "https://research.example.edu/" }, owner)).json()).code;
  assert.equal((await request("/source-links/research.example.edu", "DELETE", undefined, other)).status, 204);
  assert.equal((await validate(second, "https://research.example.edu/")).status, 200);
  assert.equal((await request("/source-links/research.example.edu", "DELETE", undefined, owner)).status, 204);
  assert.equal((await validate(second, "https://research.example.edu/")).status, 403);
  assert.equal((await capture(second, "https://research.example.edu/other")).status, 401);
  const importsAfterRemoval = (await (await request("/browser-imports", "GET", undefined, owner)).json()).imports;
  assert.equal(importsAfterRemoval.length, 1);
  assert.equal(importsAfterRemoval[0].source, "research.example.edu");
});
