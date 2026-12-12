import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { createApp } from "../src/app.js";
import { applyMigrations } from "../src/migrations.js";
import { hashPassword } from "../src/security.js";
import { pollOrcidOwner, readOrcidCandidates } from "../src/orcid-poller.js";

const ORCID = "0000-0002-1825-0097";

function orcidWork(putCode, title, year, doi) {
  return {
    "work-summary": [{
      "put-code": putCode,
      title: { title: { value: title } },
      "publication-date": year ? { year: { value: String(year) } } : undefined,
      "external-ids": doi ? { "external-id": [{ "external-id-type": "doi", "external-id-value": doi }] } : { "external-id": [] },
    }],
  };
}

async function setup(t) {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const { rows: [{ id: owner }] } = await db.query(
    "INSERT INTO users(email,name,role,password_hash) VALUES('owner@test.edu','Test teacher','teacher',$1) RETURNING id",
    [await hashPassword("Test-password-123")],
  );
  await db.query("INSERT INTO faculty_profiles(user_id,details) VALUES($1,$2::jsonb)", [owner, JSON.stringify({ orcid: ORCID })]);
  await db.query("INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'orcid_updates',true)", [owner]);
  // An imported record linked to ORCID put-code 7, with an older title and year.
  await db.query(
    "INSERT INTO publications(owner_id,title,year,doi,venue,source,external_id) VALUES($1,'Old title',2024,'10.1000/linked','','orcid','7')",
    [owner],
  );
  return { db, owner };
}

test("nightly ORCID sync offers changed fields for linked records without overwriting them", async (t) => {
  const { db, owner } = await setup(t);
  const fetcher = async () => Response.json({ group: [orcidWork(7, "New title", 2025, "10.1000/linked")] });
  const result = await pollOrcidOwner(db, owner, { fetcher });
  assert.equal(result.status, "ok");

  const feed = await readOrcidCandidates(db, owner, ORCID);
  assert.equal(feed.changes.length, 1);
  assert.equal(feed.changes[0].current.title, "Old title");
  assert.equal(feed.changes[0].incoming.title, "New title");
  // The linked work is never offered as a new publication.
  assert.equal(feed.candidates.filter((c) => c.put_code === 7).length, 0);
  // Nothing is overwritten by the check itself.
  const { rows } = await db.query("SELECT title,year FROM publications WHERE owner_id=$1", [owner]);
  assert.deepEqual(rows[0], { title: "Old title", year: 2024 });

  // Unchanged values on the next night create no change.
  const same = async () => Response.json({ group: [orcidWork(7, "Old title", 2024, "10.1000/linked")] });
  await pollOrcidOwner(db, owner, { fetcher: same });
  assert.equal((await readOrcidCandidates(db, owner, ORCID)).changes.length, 0);
});
