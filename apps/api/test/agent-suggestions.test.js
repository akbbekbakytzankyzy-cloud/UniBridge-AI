import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { applyMigrations } from "../src/migrations.js";
import {
  addAgentSuggestion,
  checkAgentBatch,
  dismissAgentSuggestion,
  readAgentSuggestions,
} from "../src/agent-suggestions.js";

const ORCID = "0000-0002-1825-0097";

function work(id, title, doi = null, year = 2025) {
  return {
    id: `https://openalex.org/${id}`,
    display_name: title,
    doi: doi ? `https://doi.org/${doi}` : null,
    publication_year: year,
    primary_location: { source: { display_name: "Journal of Tests" } },
    authorships: [{ author: { display_name: "Test teacher" } }],
  };
}

async function setup(t) {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  const { rows: [{ id: owner }] } = await db.query(
    "INSERT INTO users(email,name,role,password_hash) VALUES('owner@test.edu','Test teacher','teacher','x') RETURNING id",
  );
  await db.query("INSERT INTO faculty_profiles(user_id,details) VALUES($1,$2::jsonb)", [owner, JSON.stringify({ orcid: ORCID })]);
  await db.query("INSERT INTO publications(owner_id,title,year) VALUES($1,'Known work',2024)", [owner]);
  return { db, owner };
}

test("nightly assistant check asks OpenAlex by ORCID only and never adds publications by itself", async (t) => {
  const { db, owner } = await setup(t);
  const urls = [];
  const fetcher = async (url) => {
    urls.push(String(url));
    return Response.json({
      results: [
        work("W1", "New work", null, 2025),
        work("W2", "Known work", null, 2024),
        work("W3", "Work with DOI", "10.1000/doi-work", 2025),
      ],
      meta: { count: 3 },
    });
  };

  // Without consent nothing is requested.
  await checkAgentBatch(db, { fetcher });
  assert.equal(urls.length, 0);

  await db.query("INSERT INTO data_access(owner_id,scope,granted) VALUES($1,'agent_discovery',true)", [owner]);
  await checkAgentBatch(db, { fetcher });
  assert.equal(urls.length, 1);
  const sent = new URL(urls[0]);
  assert.match(sent.searchParams.get("filter"), new RegExp(`authorships.author.orcid:${ORCID}`));
  assert.equal(sent.searchParams.get("search"), null, "the name must not be sent");

  // The known work is not suggested; the two new works are.
  let suggestions = await readAgentSuggestions(db, owner);
  assert.deepEqual(suggestions.map((s) => s.external_id).sort(), ["W1", "W3"]);
  const { rows: before } = await db.query("SELECT count(*)::int AS n FROM publications WHERE owner_id=$1", [owner]);
  assert.equal(before[0].n, 1, "suggestions must not create publications");

  // Adding one creates an unverified OpenAlex publication.
  assert.equal(await addAgentSuggestion(db, owner, "W1"), "added");
  const { rows: added } = await db.query(
    "SELECT source,verification_status,external_id FROM publications WHERE owner_id=$1 AND title='New work'",
    [owner],
  );
  assert.deepEqual(added[0], { source: "openalex", verification_status: "unverified", external_id: "W1" });

  // Dismissed suggestions do not come back on the next night.
  assert.equal(await dismissAgentSuggestion(db, owner, "W3"), true);
  await db.query("UPDATE agent_poll_state SET next_check_at=now() WHERE owner_id=$1", [owner]);
  await checkAgentBatch(db, { fetcher });
  suggestions = await readAgentSuggestions(db, owner);
  assert.deepEqual(suggestions, []);
  const { rows: stillDismissed } = await db.query("SELECT status FROM agent_suggestions WHERE external_id='W3'");
  assert.equal(stillDismissed[0].status, "dismissed");

  // Withdrawing consent clears pending work and stops the checks.
  await db.query("UPDATE data_access SET granted=false WHERE owner_id=$1 AND scope='agent_discovery'", [owner]);
  await checkAgentBatch(db, { fetcher });
  assert.equal(urls.length, 2, "no request after consent is withdrawn");
  const { rows: left } = await db.query("SELECT count(*)::int AS n FROM agent_suggestions WHERE owner_id=$1", [owner]);
  assert.equal(left[0].n, 2, "only the already-decided rows remain (W1 added, W3 dismissed)");
});
