import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import { pollOrcidBatch, pollOrcidOwner, readOrcidCandidates } from "../src/orcid-poller.js";

const ORCID = "0000-0002-1825-0097";
const works = {
  group: [
    { "work-summary": [{ "put-code": 1, title: { title: { value: "Saved work" } }, "external-ids": { "external-id": [{ "external-id-type": "doi", "external-id-value": "10.1000/saved" }] } }] },
    { "work-summary": [{ "put-code": 2, title: { title: { value: "A new public work" } }, "publication-date": { year: { value: "2026" } }, "external-ids": { "external-id": [{ "external-id-type": "doi", "external-id-value": "10.1000/new" }] } }] },
    { "work-summary": [{ "put-code": 3, title: { title: { value: "A new public work" } }, "external-ids": { "external-id": [{ "external-id-type": "doi", "external-id-value": "10.1000/new" }] } }] },
  ],
};

async function setup(t) {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const [owner, other] = (await db.query(
    "INSERT INTO users(email,name,role,password_hash) VALUES('owner@test.edu','Owner','teacher','x'),('other@test.edu','Other','teacher','x') RETURNING id",
  )).rows.map((row) => row.id);
  for (const id of [owner, other])
    await db.query("INSERT INTO faculty_profiles(user_id,details) VALUES($1,$2::jsonb)", [id, JSON.stringify({ orcid: ORCID })]);
  await db.query("INSERT INTO publications(owner_id,title,doi) VALUES($1,'Saved work','10.1000/saved')", [owner]);
  return { db, owner, other };
}

test("background ORCID checks require opt-in, persist one deduplicated owner-only candidate, and do not recheck before due", async (t) => {
  const { db, owner, other } = await setup(t);
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push(url);
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.redirect, "error");
    return Response.json(works);
  };
  assert.deepEqual(await pollOrcidBatch(db, { fetcher }), []);
  assert.equal(calls.length, 0);
  await db.query("INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'orcid_updates',true)", [owner]);
  assert.deepEqual((await pollOrcidBatch(db, { fetcher })).map((r) => r.status), ["ok"]);
  assert.equal(calls.length, 1);
  const feed = await readOrcidCandidates(db, owner, ORCID);
  assert.equal(feed.candidates.length, 1);
  assert.equal(feed.candidates[0].title, "A new public work");
  assert.ok(feed.state.last_checked_at);
  assert.deepEqual((await readOrcidCandidates(db, other, ORCID)).candidates, []);
  assert.deepEqual(await pollOrcidBatch(db, { fetcher }), []);
  assert.equal(calls.length, 1, "the six-hour schedule is persisted");
  await db.query("UPDATE orcid_poll_state SET next_check_at=now()-interval '1 second' WHERE owner_id=$1", [owner]);
  assert.deepEqual((await pollOrcidBatch(db, { fetcher })).map((r) => r.status), ["ok"]);
  assert.equal(calls.length, 2);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM orcid_update_candidates WHERE owner_id=$1", [owner])).rows[0].n, 1);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM publications WHERE owner_id=$1", [owner])).rows[0].n, 1, "polling never adds a publication");
  await db.query("UPDATE faculty_profiles SET details=$2::jsonb WHERE user_id=$1", [owner, JSON.stringify({ orcid: "0000-0002-1825-0098" })]);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM orcid_update_candidates WHERE owner_id=$1", [owner])).rows[0].n, 0, "changing ORCID clears old identity suggestions");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM orcid_poll_state WHERE owner_id=$1", [owner])).rows[0].n, 0);
});

test("revocation during a public ORCID request cannot persist a candidate", async (t) => {
  const { db, owner } = await setup(t);
  await db.query("INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'orcid_updates',true)", [owner]);
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  const inFlight = pollOrcidOwner(db, owner, { fetcher: async () => {
    started();
    await wait;
    return Response.json(works);
  } });
  await startedPromise;
  await db.query("UPDATE data_access SET granted=false WHERE owner_id=$1 AND scope='orcid_updates'", [owner]);
  release();
  await inFlight;
  assert.equal((await db.query("SELECT count(*)::int AS n FROM orcid_update_candidates WHERE owner_id=$1", [owner])).rows[0].n, 0);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM orcid_poll_state WHERE owner_id=$1", [owner])).rows[0].n, 0);
  assert.deepEqual((await readOrcidCandidates(db, owner, ORCID)).candidates, []);
  assert.deepEqual(await pollOrcidBatch(db, { fetcher: async () => { throw new Error("should not fetch"); } }), []);
});

test("ORCID failures and timeouts back off without deleting prior suggestions", async (t) => {
  const { db, owner } = await setup(t);
  await db.query("INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'orcid_updates',true)", [owner]);
  await pollOrcidOwner(db, owner, { fetcher: async () => Response.json(works) });
  const before = await readOrcidCandidates(db, owner, ORCID);
  const result = await pollOrcidOwner(db, owner, { fetcher: async (url, options) => {
    assert.ok(options.signal instanceof AbortSignal);
    throw new DOMException("deadline", "TimeoutError");
  } });
  assert.equal(result.status, "unavailable");
  const after = await readOrcidCandidates(db, owner, ORCID);
  assert.equal(after.candidates.length, before.candidates.length);
  assert.equal(after.state.failed_attempts, 1);
  assert.ok(new Date(after.state.next_check_at).getTime() > Date.now() + 14 * 60 * 1000);
  assert.deepEqual(await pollOrcidBatch(db, { fetcher: async () => { throw new Error("must respect backoff"); } }), []);
});
