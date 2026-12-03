import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import { updatesRouter, orcidWorks } from "../src/updates.js";
import { pollOrcidBatch } from "../src/orcid-poller.js";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const orcidResponse = {
  group: [
    { "work-summary": [{ "put-code": 1, title: { title: { value: "Already listed" } }, "publication-date": { year: { value: "2024" } }, "external-ids": { "external-id": [{ "external-id-type": "doi", "external-id-value": "10.1000/known" }] } }] },
    { "work-summary": [{ "put-code": 2, title: { title: { value: "A new preprint" } }, "publication-date": { year: { value: "2026" } }, "external-ids": { "external-id": [{ "external-id-type": "doi", "external-id-value": "10.1000/NEW" }] }, "journal-title": { value: "Preprints" } }] },
    { "work-summary": [{ "put-code": 3, title: { title: { value: "" } } }] },
    { "work-summary": [{ "put-code": 4, title: { title: { value: "A new preprint" } }, "external-ids": { "external-id": [{ "external-id-type": "DOI", "external-id-value": "https://doi.org/10.1000/NEW" }] } }] },
  ],
};

test("ORCID works mapping skips untitled items and normalises DOIs", () => {
  const works = orcidWorks(orcidResponse);
  assert.equal(works.length, 3);
  assert.equal(works[1].doi, "10.1000/new");
  assert.equal(works[2].doi, "10.1000/new");
  assert.equal(works[1].venue, "Preprints");
  assert.equal(works[1].year, 2026);
  assert.deepEqual(orcidWorks({ group: {} }), []);
  assert.equal(orcidWorks({ group: [{ "work-summary": [
    { "put-code": 8, title: { title: { value: "Same work" } } },
    { "put-code": 9, title: { title: { value: "Same work" } }, "external-ids": { "external-id": [{ "external-id-type": "doi", "external-id-value": "10.1000/full" }] } },
  ] }] })[0].doi, "10.1000/full", "a later summary can supply the DOI");
  assert.equal(orcidWorks({ group: [{ "work-summary": [{ title: { title: { value: "No identifier" } } }] }] }).length, 0);
});

test("ORCID updates need consent, show only new works, and add them", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const user = (await db.query(
    "INSERT INTO users(email,name,role,password_hash) VALUES('p@test.edu','P','teacher','x') RETURNING id",
  )).rows[0].id;
  await db.query(
    "INSERT INTO faculty_profiles(user_id,details,education,training,awards,revision) VALUES($1,$2::jsonb,'[]','[]','[]',1)",
    [user, JSON.stringify({ orcid: "0000-0002-1825-0097" })],
  );
  await db.query(
    "INSERT INTO publications(owner_id,title,year,doi,venue,authors) VALUES($1,'Already listed',2024,'10.1000/known','','')",
    [user],
  );
  let upstreamStatus = 200;
  let revokeDuringFetch = false;
  const fetcher = async () => {
    if (revokeDuringFetch) {
      revokeDuringFetch = false;
      await db.query("UPDATE data_access SET granted=false WHERE owner_id=$1 AND scope='orcid_updates'", [user]);
    }
    return upstreamStatus === 200 ? json(orcidResponse) : json({}, 500);
  };

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: user, role: "teacher" }; next(); });
  app.use("/api/updates", updatesRouter({ pool: db, fetcher }));
  app.use((err, req, res, next) => (err.issues ? res.status(400).json({ error: "Invalid input" }) : res.status(500).json({ error: "boom" })));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api/updates`;

  // Without consent nothing is fetched
  assert.equal((await (await fetch(base)).json()).status, "consent_required");
  assert.equal((await fetch(base + "/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ put_code: 2 }) })).status, 403);

  await db.query("INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'orcid_updates',true)", [user]);
  const ok = await (await fetch(base)).json();
  assert.equal(ok.status, "ok");
  assert.equal(ok.new_works.length, 1, "only the work that is not in the list");
  assert.equal(ok.new_works[0].title, "A new preprint");
  assert.ok(ok.last_filled, "date of the last publication is reported");
  assert.ok(ok.checked_at, "the source check is timestamped");

  // Dismissal survives refresh and a later background check.
  assert.equal((await fetch(base + "/dismiss", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ put_code: 2 }) })).status, 200);
  assert.equal((await (await fetch(base)).json()).new_works.length, 0);
  await db.query("UPDATE orcid_poll_state SET next_check_at=now()-interval '1 second' WHERE owner_id=$1", [user]);
  await pollOrcidBatch(db, { fetcher });
  assert.equal((await (await fetch(base)).json()).new_works.length, 0, "a dismissed suggestion does not reappear");

  // Adding the suggestion puts it in the list; adding it twice is refused
  const body = { put_code: 2 };
  assert.equal((await fetch(base + "/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).status, 201);
  assert.equal((await fetch(base + "/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).status, 409);
  assert.equal((await fetch(base + "/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, title: "Forged title" }) })).status, 400, "client-supplied publication content is rejected");
  assert.equal((await fetch(base + "/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ put_code: 999 }) })).status, 404, "unknown ORCID work is rejected");
  const saved = (await db.query("SELECT title,source,source_url,verification_status FROM publications WHERE owner_id=$1 AND doi='10.1000/new'", [user])).rows[0];
  assert.deepEqual([saved.title, saved.source, saved.source_url, saved.verification_status], [
    "A new preprint", "orcid", "https://orcid.org/0000-0002-1825-0097", "unverified",
  ]);
  assert.equal((await (await fetch(base)).json()).new_works.length, 0);

  // Upstream failure is reported without exposing details
  await db.query("DELETE FROM publications WHERE owner_id=$1 AND doi='10.1000/new'", [user]);
  upstreamStatus = 500;
  assert.equal((await (await fetch(base)).json()).status, "ok", "cached suggestions remain available when ORCID is down");
  await db.query("DELETE FROM orcid_poll_state WHERE owner_id=$1", [user]);
  assert.equal((await (await fetch(base)).json()).status, "unavailable");
  assert.equal((await fetch(base + "/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ put_code: 2 }) })).status, 503);
  upstreamStatus = 200;
  const malformed = updatesRouter({ pool: db, fetcher: async () => json({ wrong: [] }) });
  const malformedApp = express();
  malformedApp.use((req, res, next) => { req.user = { id: user }; next(); });
  malformedApp.use("/", malformed);
  const malformedServer = malformedApp.listen(0, "127.0.0.1");
  await new Promise((resolve) => malformedServer.once("listening", resolve));
  t.after(() => new Promise((resolve) => malformedServer.close(resolve)));
  assert.equal((await (await fetch(`http://127.0.0.1:${malformedServer.address().port}/`)).json()).status, "unavailable");
  revokeDuringFetch = true;
  assert.equal((await fetch(base + "/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ put_code: 2 }) })).status, 403, "revoking access while ORCID responds prevents a saved publication");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM publications WHERE owner_id=$1 AND doi='10.1000/new'", [user])).rows[0].n, 0);
});

test("academic activity contains only the owner's sourced review items", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const [owner, other] = (await db.query(
    "INSERT INTO users(email,name,role,password_hash) VALUES('a@test.edu','A','teacher','x'),('b@test.edu','B','teacher','x') RETURNING id",
  )).rows.map((u) => u.id);
  const snapshot = (await db.query(
    "INSERT INTO browser_imports(user_id,source_url,content,origin,title) VALUES($1,'https://www.researchgate.net/profile/example','Synthetic snapshot','browser','Research profile') RETURNING id",
    [owner],
  )).rows[0];
  await db.query(
    "INSERT INTO extraction_drafts(user_id,source_id,record_type,data,model) VALUES($1,$2,'publication',$3::jsonb,'test-model')",
    [owner, snapshot.id, JSON.stringify({ title: "Draft paper" })],
  );
  await db.query(
    "INSERT INTO publications(owner_id,title,source) VALUES($1,'Saved ORCID work','orcid'),($2,'Other person work','orcid')",
    [owner, other],
  );
  const app = express();
  app.use((req, res, next) => { req.user = { id: owner, role: "teacher" }; next(); });
  app.use("/api/updates", updatesRouter({ pool: db }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/updates/activity`);
  assert.equal(response.status, 200);
  const { items } = await response.json();
  assert.deepEqual(new Set(items.map((item) => item.kind)), new Set(["import", "draft", "publication"]));
  assert.ok(items.every((item) => item.source && item.title && item.created_at));
  assert.ok(items.some((item) => item.source === "ResearchGate"));
  assert.ok(items.every((item) => !item.title.includes("Other person")));
});
