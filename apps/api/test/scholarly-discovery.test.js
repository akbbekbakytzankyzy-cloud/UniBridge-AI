import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { createApp } from "../src/app.js";
import { applyMigrations } from "../src/migrations.js";
import { hashPassword } from "../src/security.js";
import { fetchOpenAlexWorks } from "../src/scholarly.js";

// Synthetic people and works: no real researcher's data is used in tests.
const ORCID = "0000-0002-1825-0097";
const AUTHOR_ID = "A123456789";
const authorResults = {
  meta: { count: 7 },
  results: [
    {
      id: `https://openalex.org/${AUTHOR_ID}`,
      display_name: "A. Example",
      orcid: `https://orcid.org/${ORCID}`,
      works_count: 12,
      last_known_institutions: [{ display_name: "Example University" }],
    },
    { id: "javascript:alert(1)", display_name: "Unsafe link" },
  ],
};
const workResults = {
  meta: { count: 30 },
  results: [
    {
      id: "https://openalex.org/W123",
      doi: "https://doi.org/10.9999/SYNTH.1",
      display_name: "Synthetic study of matching",
      publication_year: 2024,
      primary_location: { source: { display_name: "Journal of Tests" } },
      authorships: [{ author: { display_name: "A. Example" } }],
    },
    {
      id: "https://openalex.org/W124",
      doi: null,
      display_name: "Another synthetic work",
      publication_year: 2023,
      authorships: [],
    },
    { id: "https://evil.example/work", display_name: "Unsafe link" },
  ],
};

test("keyless OpenAlex import uses supported basic pages and caps each page at 100", async () => {
  const requested = [];
  const fetcher = async (url) => {
    const query = new URL(url).searchParams;
    requested.push(query);
    assert.equal(query.get("filter"), `authorships.author.orcid:${ORCID}`);
    assert.equal(query.get("per_page"), "100");
    assert.equal(query.has("cursor"), false);
    const page = Number(query.get("page"));
    const count = page === 1 ? 100 : 1;
    return Response.json({ results: Array.from({ length: count }, (_, i) => ({
      id: `https://openalex.org/W${page * 1000 + i}`,
      display_name: `Synthetic work ${page}-${i}`,
      publication_year: 2024,
      authorships: [],
    })) });
  };
  const works = await fetchOpenAlexWorks(ORCID, fetcher);
  assert.equal(works.length, 101);
  assert.deepEqual(requested.map((q) => q.get("page")), ["1", "2"]);
});

test("opt-in scholarly discovery returns public candidates without changing publications", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  for (const [email, role] of [["teacher@test.edu", "teacher"], ["student@test.edu", "student"]])
    await db.query("INSERT INTO users(email,name,role,password_hash) VALUES($1,$2,$3,$4)",
      [email, `Test ${role}`, role, await hashPassword("Test-password-123")]);

  const lookedUp = [];
  let offline = false;
  const scholarlyFetch = async (url) => {
    if (offline) throw new Error("network down");
    const requested = new URL(url);
    if (requested.pathname === "/works") assert.equal(requested.searchParams.get("sort"), "publication_date:desc");
    assert.equal(requested.hostname, "api.openalex.org");
    lookedUp.push(requested);
    if (requested.pathname === "/authors") return Response.json(authorResults);
    if (requested.pathname === "/works/W123") return Response.json(workResults.results[0]);
    if (requested.pathname === "/works/W124") return Response.json(workResults.results[1]);
    if (requested.pathname === "/works/W125") return Response.json({
      ...workResults.results[1], id: "https://openalex.org/W125",
    });
    if (requested.pathname === "/works") return Response.json(workResults);
    throw new Error("unexpected scholarly endpoint");
  };
  const app = await createApp(db, { scholarlyFetch });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const request = (path, cookie, body) => fetch(base + path, {
    method: "POST",
    headers: { Origin: "http://localhost:5173", Cookie: cookie || "", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const login = async (email) => (await request("/auth/login", "", {
    email, password: "Test-password-123",
  })).headers.get("set-cookie").split(";")[0];
  const teacher = await login("teacher@test.edu");
  const student = await login("student@test.edu");

  const saved = await request("/faculty/publications", teacher, {
    title: "Synthetic study of matching", year: 2024, doi: "10.9999/synth.1",
    venue: "Journal of Tests", authors: "A. Example",
  });
  assert.equal(saved.status, 201);

  const endpoint = "/faculty/publications/discover";
  assert.equal((await request(endpoint, student, {
    searchBy: "name", value: "A. Example", allowPublicLookup: true,
  })).status, 403);
  assert.equal((await request(endpoint, teacher, {
    searchBy: "name", value: "A. Example", allowPublicLookup: false,
  })).status, 400);
  const noPersistentConsent = await request(endpoint, teacher, {
    searchBy: "name", value: "A. Example", allowPublicLookup: true,
  });
  assert.equal(noPersistentConsent.status, 403);
  assert.deepEqual(await noPersistentConsent.json(), {
    error: "Allow scholarly discovery before searching OpenAlex.",
  });
  assert.equal(lookedUp.length, 0, "no third-party lookup before consent or for a student");
  const addEndpoint = "/faculty/publications/discover/add";
  assert.equal((await request(addEndpoint, teacher, {
    workId: "W124", allowPublicLookup: true, confirmAdd: true,
  })).status, 403);
  assert.equal((await request(addEndpoint, teacher, {
    workId: "W124", allowPublicLookup: true,
  })).status, 400);
  assert.equal(lookedUp.length, 0, "unconsented confirmation never calls OpenAlex");
  await db.query("INSERT INTO data_access(owner_id,scope,granted) SELECT id,'scholarly_discovery',true FROM users WHERE email='teacher@test.edu'");

  const authorsResponse = await request(endpoint, teacher, {
    searchBy: "name", value: "A. Example", allowPublicLookup: true,
  });
  assert.equal(authorsResponse.status, 200);
  const authors = await authorsResponse.json();
  assert.equal(lookedUp[0].pathname, "/authors");
  assert.equal(lookedUp[0].searchParams.get("search"), "A. Example");
  assert.equal(lookedUp[0].searchParams.get("per_page"), "5");
  assert.deepEqual(authors.publications, []);
  assert.equal(authors.total_results, 7);
  assert.equal(authors.first_page_only, true);
  assert.deepEqual(authors.authors, [{
    id: AUTHOR_ID, name: "A. Example", orcid: ORCID, works_count: 12,
    institutions: ["Example University"], source: "openalex",
    source_url: `https://openalex.org/${AUTHOR_ID}`,
  }]);

  const worksResponse = await request(endpoint, teacher, {
    searchBy: "author_id", value: AUTHOR_ID, allowPublicLookup: true,
  });
  assert.equal(worksResponse.status, 200);
  const works = await worksResponse.json();
  assert.equal(lookedUp[1].searchParams.get("filter"), `authorships.author.id:${AUTHOR_ID}`);
  assert.equal(lookedUp[1].searchParams.get("per_page"), "25");
  assert.equal(works.publications.length, 2, "invalid third-party links are discarded");
  assert.deepEqual(works.publications.map((work) => work.already_saved), [true, false]);
  assert.equal(works.publications[0].doi, "10.9999/synth.1");
  assert.equal(works.publications[0].source_url, "https://openalex.org/W123");
  assert.equal(works.publications[0].source, "openalex");

  const orcidResponse = await request(endpoint, teacher, {
    searchBy: "orcid", value: ORCID, allowPublicLookup: true,
  });
  assert.equal(orcidResponse.status, 200);
  assert.equal(lookedUp[2].searchParams.get("filter"), `authorships.author.orcid:${ORCID}`);
  const confirm = (workId) => request(addEndpoint, teacher, {
    workId, allowPublicLookup: true, confirmAdd: true,
  });
  const duplicateDoi = await confirm("W123");
  assert.equal(duplicateDoi.status, 409);
  assert.deepEqual(await duplicateDoi.json(), { error: "This publication is already saved." });
  const added = await confirm("W124");
  assert.equal(added.status, 201);
  const addedWork = (await added.json()).publication;
  assert.equal(addedWork.title, "Another synthetic work");
  assert.equal(addedWork.source, "openalex");
  assert.equal(addedWork.external_id, "W124");
  assert.equal(addedWork.source_url, "https://openalex.org/W124");
  assert.equal(addedWork.verification_status, "unverified");
  assert.equal((await confirm("W124")).status, 409, "repeat confirmation does not add another row");
  assert.equal((await confirm("W125")).status, 409, "matching title is treated as an existing work");
  const singletonRequest = lookedUp.find((url) => url.pathname === "/works/W124");
  assert.ok(singletonRequest, "confirmation re-fetches the selected OpenAlex work");
  assert.equal(singletonRequest.searchParams.has("select"), true);
  const { rows } = await db.query("SELECT count(*)::int AS n FROM publications");
  assert.equal(rows[0].n, 2, "only explicit confirmation adds one candidate");

  await db.query("UPDATE data_access SET granted=false WHERE scope='scholarly_discovery'");
  const beforeRevokedAttempt = lookedUp.length;
  assert.equal((await confirm("W125")).status, 403);
  assert.equal(lookedUp.length, beforeRevokedAttempt, "revoked access prevents further lookup");
  await db.query("UPDATE data_access SET granted=true WHERE scope='scholarly_discovery'");

  offline = true;
  const unavailable = await request(endpoint, teacher, {
    searchBy: "name", value: "A. Example", allowPublicLookup: true,
  });
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { error: "OpenAlex is unavailable. Try again later." });
});
