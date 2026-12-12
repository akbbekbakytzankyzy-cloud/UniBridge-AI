import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { createApp } from "../src/app.js";
import { applyMigrations } from "../src/migrations.js";
import { hashPassword } from "../src/security.js";
import {
  buildCoauthorGraph,
  buildResearchText,
  splitAuthors,
  toVectorLiteral,
} from "../src/research.js";

test("author strings split on semicolons, otherwise commas", () => {
  assert.deepEqual(splitAuthors("Ivanov A.A.; Petrov B."), ["Ivanov A.A.", "Petrov B."]);
  assert.deepEqual(splitAuthors("Ivanov A.A., Petrov B."), ["Ivanov A.A.", "Petrov B."]);
  assert.deepEqual(splitAuthors("Smith J.; et al."), ["Smith J."]);
  assert.deepEqual(splitAuthors(""), []);
});

test("co-author graph counts shared works and keeps only linked pairs", () => {
  const graph = buildCoauthorGraph([
    { authors: "Ivanov A.; Petrov B.; Sidorov C." },
    { authors: "ivanov a.; Petrov B." },
    { authors: "Sidorov C." },
  ]);
  const byLabel = Object.fromEntries(graph.nodes.map((n) => [n.label, n.count]));
  assert.equal(byLabel["Ivanov A."], 2);
  assert.equal(byLabel["Petrov B."], 2);
  assert.equal(byLabel["Sidorov C."], 2);
  const ids = Object.fromEntries(graph.nodes.map((n) => [n.label, n.id]));
  const edge = graph.edges.find(
    (e) => [e.from, e.to].sort().join() === [ids["Ivanov A."], ids["Petrov B."]].sort().join(),
  );
  assert.equal(edge.weight, 2);
  assert.equal(graph.edges.length, 3);
});

test("co-author nodes list the owner publications they appear on", () => {
  const graph = buildCoauthorGraph([
    { id: "11111111-1111-4111-8111-111111111111", authors: "Ivanov A.; Petrov B." },
    { id: "22222222-2222-4222-8222-222222222222", authors: "ivanov a." },
  ]);
  const ivanov = graph.nodes.find((n) => n.label === "Ivanov A.");
  const petrov = graph.nodes.find((n) => n.label === "Petrov B.");
  assert.deepEqual(ivanov.publication_ids, ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]);
  assert.deepEqual(petrov.publication_ids, ["11111111-1111-4111-8111-111111111111"]);
});

test("research text includes only academic fields and is capped", () => {
  const text = buildResearchText({
    interests: "  Learning analytics  ",
    publications: [{ title: "A study", venue: "Journal", abstract: "Abstract text." }, { title: "", venue: "", abstract: "" }],
  });
  assert.equal(text, "Research interests: Learning analytics\nA study. Journal. Abstract text.");
  assert.equal(buildResearchText({ interests: "x".repeat(10000) }).length, 6000);
  assert.equal(toVectorLiteral([0.5, -1]), "[0.5,-1]");
});

// Deterministic stand-in for bge-m3: texts about education point one way,
// everything else points another, so similarity is predictable.
function fakeEmbed(text) {
  const vec = new Array(1024).fill(0);
  vec[/education/i.test(text) ? 0 : 1] = 1;
  return vec;
}
const fakeClient = { embed: async (_model, texts) => texts.map(fakeEmbed) };
const failingClient = { embed: async () => { throw new Error("local model offline"); } };

test("interests, abstracts, expert search consent and co-author graph", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  for (const [email, role] of [
    ["teacher@test.edu", "teacher"],
    ["other@test.edu", "teacher"],
    ["student@test.edu", "student"],
  ])
    await db.query(
      "INSERT INTO users(email,name,role,password_hash) VALUES($1,$2,$3,$4)",
      [email, "Test " + role, role, await hashPassword("Test-password-123")],
    );

  async function serve(ai) {
    const app = await createApp(db, { ai });
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    t.after(() => new Promise((r) => server.close(r)));
    return `http://127.0.0.1:${server.address().port}/api`;
  }
  const base = await serve({ client: fakeClient });

  async function login(email) {
    const res = await fetch(base + "/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" },
      body: JSON.stringify({ email, password: "Test-password-123" }),
    });
    assert.equal(res.status, 200);
    return res.headers.getSetCookie()[0].split(";")[0];
  }
  const request = (api, path, cookie, body, method = body === undefined ? "GET" : "POST") =>
    fetch(api + path, {
      method,
      headers: { Origin: "http://localhost:5173", Cookie: cookie, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const teacher = await login("teacher@test.edu");
  const other = await login("other@test.edu");
  const student = await login("student@test.edu");

  // Students cannot use faculty research routes at all.
  assert.equal((await request(base, "/faculty/research", student)).status, 403);

  // Interests save and report a rebuilt vector.
  let res = await request(base, "/faculty/research", teacher, { interests: "Education technology" }, "PUT");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).index, "updated");

  // A publication abstract is saved and kept when the edit form omits it.
  res = await request(base, "/faculty/publications", teacher, {
    title: "Adaptive tutoring", year: 2025, doi: "", venue: "Journal", authors: "Ivanov A.; Petrov B.",
    abstract: "We study education outcomes.",
  });
  assert.equal(res.status, 201);
  const pub = (await res.json()).publication;
  assert.equal(pub.abstract, "We study education outcomes.");
  res = await request(base, "/faculty/publications/" + pub.id, teacher, {
    title: "Adaptive tutoring v2", year: 2025, doi: "", venue: "Journal", authors: "Ivanov A.; Petrov B.",
  }, "PUT");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).publication.abstract, "We study education outcomes.");

  // Other faculty are invisible to expert search until they grant it.
  await request(base, "/faculty/research", other, { interests: "Marine biology" }, "PUT");
  res = await request(base, "/faculty/experts?q=biology", teacher);
  assert.deepEqual((await res.json()).experts, []);
  await db.query(
    "INSERT INTO data_access(owner_id,scope,granted) VALUES((SELECT id FROM users WHERE email=$1),'expert_search',true)",
    ["other@test.edu"],
  );
  res = await request(base, "/faculty/experts?q=biology", teacher);
  const { experts } = await res.json();
  assert.equal(experts.length, 1);
  assert.equal(experts[0].interests, "Marine biology");
  assert.ok(!("email" in experts[0]));
  // The requester never finds themselves.
  res = await request(base, "/faculty/experts?q=education", teacher);
  assert.ok(!(await res.json()).experts.some((x) => x.interests === "Education technology"));

  // The grant state is reported back to the page.
  res = await request(base, "/faculty/research", other);
  assert.deepEqual(await res.json(), { interests: "Marine biology", expertSearch: true, embeddings: true });

  // Co-author graph is built from the teacher's own works only.
  res = await request(base, "/faculty/coauthors", teacher);
  const graph = await res.json();
  assert.ok(graph.nodes.some((n) => n.label === "Ivanov A."));
  assert.equal(graph.edges.length, 1);
  res = await request(base, "/faculty/coauthors", other);
  assert.deepEqual(await res.json(), { nodes: [], edges: [] });

  // A failing local model does not block saving; search reports unavailable.
  const offline = await serve({ client: failingClient });
  res = await request(offline, "/faculty/research", teacher, { interests: "Education policy" }, "PUT");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).index, "unavailable");
  res = await request(offline, "/faculty/experts?q=biology", teacher);
  assert.equal(res.status, 503);
});
