import test from "node:test";
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { createApp } from "../src/app.js";
import { applyMigrations } from "../src/migrations.js";
import { hashPassword } from "../src/security.js";
import { csvCell } from "../src/faculty.js";

test("faculty profiles, private exports and publication ownership", async (t) => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await applyMigrations(db);
  await applyMigrations(db);
  const expectedVersions = (await readdir(new URL("../migrations/", import.meta.url)))
    .filter((file) => /^\d+_.*\.sql$/.test(file)).map((file) => file.split("_")[0]).sort();
  const appliedVersions = (await db.query("SELECT version FROM schema_migrations ORDER BY version"))
    .rows.map((row) => row.version);
  assert.deepEqual(appliedVersions, expectedVersions);
  for (const [email, role] of [
    ["teacher@test.edu", "teacher"],
    ["other@test.edu", "teacher"],
    ["student@test.edu", "student"],
  ])
    await db.query(
      "INSERT INTO users(email,name,role,password_hash) VALUES($1,$2,$3,$4)",
      [email, "Test " + role, role, await hashPassword("Test-password-123")],
    );
  const app = await createApp(db);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const request = (
    path,
    cookie,
    body,
    method = body === undefined ? "GET" : "POST",
  ) =>
    fetch(base + path, {
      method,
      headers: {
        Origin: "http://localhost:5173",
        Cookie: cookie || "",
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const login = async (email) =>
    (
      await request("/auth/login", "", { email, password: "Test-password-123" })
    ).headers
      .get("set-cookie")
      .split(";")[0];
  const teacher = await login("teacher@test.edu"),
    other = await login("other@test.edu"),
    student = await login("student@test.edu");
  assert.equal((await request("/faculty/profile", student)).status, 403);
  assert.equal((await request("/faculty/profile")).status, 401);
  assert.equal(
    (await request("/faculty/exports", teacher, { template_id: "hr-profile" }))
      .status,
    409,
  );
  const original = {
    revision: 0,
    details: {
      name_cyrillic: "Test Teacher",
      department: "Computing",
      position: "Lecturer",
      hire_date: "2020-09-01",
      employment_fraction: 1,
    },
    education: [
      {
        level: "PhD",
        institution: "Test University",
        year: 2018,
        diploma_number: "PRIVATE-DIPLOMA",
      },
    ],
    training: [],
    awards: [],
  };
  assert.equal(
    (
      await request(
        "/faculty/profile",
        teacher,
        { ...original, owner_id: "spoof" },
        "PUT",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request(
        "/faculty/profile",
        teacher,
        {
          ...original,
          details: { ...original.details, hire_date: "2020-02-31" },
        },
        "PUT",
      )
    ).status,
    400,
  );
  let r = await request("/faculty/profile", teacher, original, "PUT");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).profile.revision, 1);
  assert.equal(
    (await request("/faculty/profile", teacher, original, "PUT")).status,
    409,
  );
  assert.equal(
    (await (await request("/faculty/profile", other)).json()).profile.revision,
    0,
  );
  const publication = {
    title: '=HYPERLINK("unsafe")',
    year: 2024,
    doi: "10.1234/TEST",
    venue: "Test journal",
    authors: "Test Teacher",
  };
  r = await request("/faculty/publications", teacher, publication);
  assert.equal(r.status, 201);
  const pub = (await r.json()).publication;
  assert.equal(pub.verification_status, "unverified");
  assert.equal(pub.doi, "10.1234/test");
  // Advisory duplicate check: DOI, title ignoring case and punctuation, owner scope.
  const similarPath = (params) => "/faculty/publications/similar?" + new URLSearchParams(params).toString();
  const similarFor = async (params, cookie) => (await (await request(similarPath(params), cookie)).json()).similar;
  assert.deepEqual((await similarFor({ title: "", doi: "https://doi.org/10.1234/Test", year: "" }, teacher)).map((p) => p.id), [pub.id]);
  assert.deepEqual((await similarFor({ title: "HYPERLINK, unsafe!", doi: "", year: "2024" }, teacher)).map((p) => p.id), [pub.id]);
  assert.deepEqual(await similarFor({ title: "HYPERLINK unsafe", doi: "", year: "2019" }, teacher), []);
  assert.deepEqual(await similarFor({ title: "HYPERLINK unsafe", doi: "", year: "2024" }, other), []);
  assert.deepEqual(await similarFor({ title: "", doi: "", year: "2024" }, teacher), []);
  // Name spellings: trimmed, unique per owner, invisible and undeletable for others.
  const created = await request("/faculty/name-variants", teacher, { variant: "  Myngbay  " });
  assert.equal(created.status, 201);
  const nameVariant = (await created.json()).variant;
  assert.equal(nameVariant.variant, "Myngbay");
  assert.equal((await request("/faculty/name-variants", teacher, { variant: "Myngbay" })).status, 409);
  assert.equal((await request("/faculty/name-variants", teacher, { variant: "   " })).status, 400);
  assert.deepEqual((await (await request("/faculty/name-variants", other)).json()).variants, []);
  assert.equal((await request(`/faculty/name-variants/${nameVariant.id}`, other, undefined, "DELETE")).status, 404);
  assert.equal((await request(`/faculty/name-variants/${nameVariant.id}`, teacher, undefined, "DELETE")).status, 204);
  assert.deepEqual((await (await request("/faculty/name-variants", teacher)).json()).variants, []);
  // Journal: each teacher sees only their own changes.
  const journal = (await (await request("/faculty/audit", teacher)).json()).events;
  assert.ok(journal.some((e) => e.entity === "publication" && e.action === "create" && e.entity_id === pub.id));
  assert.ok(journal.some((e) => e.entity === "name_variant" && e.action === "delete" && e.entity_id === nameVariant.id));
  assert.deepEqual((await (await request("/faculty/audit", other)).json()).events, []);
  const resources = `/faculty/publications/${pub.id}/resources`;
  assert.equal((await request(resources, other)).status, 404);
  assert.equal((await request(resources + "/link", other, { url: "https://example.org/paper" })).status, 404);
  assert.equal((await request(resources + "/link", teacher, { url: "javascript:alert(1)" })).status, 400);
  assert.equal((await request(resources + "/link", teacher, { url: "https://example.org/paper" })).status, 201);
  const pdf = Buffer.from("%PDF-1.4\nSynthetic attachment test\n%%EOF");
  const upload = (body) => fetch(base + resources + "/pdf", {
    method: "POST", headers: { Cookie: teacher, Origin: "http://localhost:5173", "Content-Type": "application/pdf" }, body,
  });
  assert.equal((await upload(Buffer.from("not a PDF"))).status, 400);
  assert.equal((await upload(pdf)).status, 201);
  const attachments = (await (await request(resources, teacher)).json()).resources;
  assert.equal(attachments.length, 2);
  assert.ok(attachments.every((item) => !Object.hasOwn(item, "data")));
  const pdfItem = attachments.find((item) => item.kind === "pdf");
  assert.equal((await request(`${resources}/${pdfItem.id}/download`, other)).status, 404);
  const downloaded = await request(`${resources}/${pdfItem.id}/download`, teacher);
  assert.match(downloaded.headers.get("content-disposition"), /attachment/);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), pdf);
  assert.equal((await request("/profile-files/publications/import", teacher, {})).status, 400);
  assert.equal((await request("/profile-files/doi?doi=10.1234/test", teacher)).status, 403);
  const snapshot = await request("/browser-imports/file", teacher, { version: 1, sourceUrl: "https://orcid.org/0000-0000-0000-0000", content: "Synthetic academic source" });
  assert.equal(snapshot.status, 201);
  const snapshotId = (await snapshot.json()).id;
  assert.equal((await (await request("/profile-files/suggestions", teacher)).json()).filesChecked, 0);
  assert.equal((await request(`/browser-imports/${snapshotId}/accept`, other, {})).status, 404);
  assert.equal((await request(`/browser-imports/${snapshotId}/accept`, teacher, {})).status, 200);
  assert.equal((await (await request("/profile-files/suggestions", teacher)).json()).filesChecked, 1);
  const documentUpload = (cookie, filename, body) => fetch(base + "/document-imports", {
    method: "POST", headers: { Cookie: cookie, Origin: "http://localhost:5173", "Content-Type": "application/octet-stream", "X-Document-Name": encodeURIComponent(filename) }, body,
  });
  assert.equal((await documentUpload(student, "cv.txt", "Academic degree: PhD")).status, 403);
  assert.equal((await documentUpload(teacher, "cv.exe", "Academic degree: PhD")).status, 400);
  const importedDocument = await documentUpload(teacher, "cv.txt", "Academic degree: PhD");
  assert.equal(importedDocument.status, 201);
  const documentId = (await importedDocument.json()).id;
  assert.equal((await request(`/browser-imports/${documentId}`, other)).status, 404);
  const ownDocument = (await (await request(`/browser-imports/${documentId}`, teacher)).json()).import;
  assert.equal(ownDocument.origin, "upload");
  assert.equal(ownDocument.status, "accepted");
  assert.equal(
    (await request("/faculty/publications", teacher, publication)).status,
    409,
  );
  assert.equal(
    (
      await request("/faculty/publications", teacher, {
        ...publication,
        doi: "",
        verification_status: "confirmed",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request(
        "/faculty/publications/" + pub.id,
        other,
        undefined,
        "DELETE",
      )
    ).status,
    404,
  );
  assert.equal(
    (await (await request("/faculty/publications", other)).json()).publications
      .length,
    0,
  );
  r = await request("/faculty/exports", teacher, { template_id: "hr-profile" });
  assert.equal(r.status, 201);
  const hr = (await r.json()).export;
  r = await request("/faculty/exports", teacher, {
    template_id: "research-summary",
  });
  assert.equal(r.status, 201);
  const research = (await r.json()).export;
  assert.equal(
    (await request(`/faculty/exports/${hr.id}/download`, other)).status,
    404,
  );
  assert.equal(
    (await request(`/faculty/exports/${hr.id}/download`, student)).status,
    403,
  );
  const researchJson = await (
    await request(
      `/faculty/exports/${research.id}/download?format=json`,
      teacher,
    )
  ).json();
  assert.equal(JSON.stringify(researchJson).includes("PRIVATE-DIPLOMA"), false);
  assert.equal(researchJson.data.publications.length, 1);
  const csv = await (
    await request(`/faculty/exports/${research.id}/download`, teacher)
  ).text();
  assert.ok(csv.includes("'=HYPERLINK"));
  assert.equal(
    (
      await request(
        "/faculty/profile",
        teacher,
        {
          ...original,
          revision: 1,
          details: { ...original.details, department: "Changed" },
        },
        "PUT",
      )
    ).status,
    200,
  );
  const hrJson = await (
    await request(`/faculty/exports/${hr.id}/download?format=json`, teacher)
  ).json();
  assert.equal(hrJson.data.details.department, "Computing");
  assert.equal(
    (
      await request(
        "/faculty/publications/" + pub.id,
        teacher,
        undefined,
        "DELETE",
      )
    ).status,
    204,
  );
  assert.equal(
    (
      await (
        await request(
          `/faculty/exports/${research.id}/download?format=json`,
          teacher,
        )
      ).json()
    ).data.publications.length,
    1,
  );
});

test("CSV escaping prevents spreadsheet formulas and preserves quoting", () => {
  for (const value of ["=1+1", " +1", "@SUM(1)", "-1", "\ttext"])
    assert.ok(csvCell(value).startsWith("\"'"));
  assert.equal(csvCell('a"b'), '"a""b"');
});
