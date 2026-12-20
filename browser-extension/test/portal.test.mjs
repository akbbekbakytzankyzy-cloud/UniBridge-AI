import test from "node:test";
import assert from "node:assert/strict";
import "../field-matching.js";
import "../portal-reader.js";
import "../portal-research.js";

const { route } = globalThis.UniBridgePortal;
const { lookup, combine, discover, match } = globalThis.PortalResearch;

test("portal traversal follows only same-origin self-service read routes", () => {
  const base = "https://du.astanait.edu.kz/home";
  assert.equal(route("/ru/profile", base).kind, "profile");
  assert.equal(route("/my-publications", base).kind, "works");
  assert.equal(route("/profile/publications", base).kind, "works");
  for (const path of [
    "/profile?id=7", "/profile#actions", "/students", "/grades", "/logout", "/account/delete",
    "/my-publications?edit=2", "http://du.astanait.edu.kz/profile", "//my-du.astanait.edu.kz/profile",
    "https://foo@du.astanait.edu.kz/profile", "https://example.org/profile", "javascript:void(0)",
  ]) assert.equal(route(path, base, true), undefined);
});

test("a Moodle profile ID can only come from the signed-in user's menu", () => {
  const base = "https://lms.astanait.edu.kz/my";
  assert.equal(route("/user/profile.php?id=7", base, true).kind, "profile");
  assert.equal(route("/user/profile.php?id=7", base, false), undefined);
  assert.equal(route("/user/profile.php?id=7&other=1", base, true), undefined);
});

test("public search sends one identifier with no UniBridge or portal session", async t => {
  const author = "A5036640343";
  const url = lookup({ name: "Faculty Member", author });
  assert.equal(url.searchParams.get("filter"), "authorships.author.id:" + author);
  assert.equal(url.searchParams.has("search"), false);
  assert.equal(lookup({ orcid: "0000-0002-1825-0097" }).pathname, "/works");
  assert.throws(() => lookup({ name: "foo@secret.example" }));
  assert.throws(() => lookup({ name: "https://example.org" }));
  t.mock.method(globalThis, "fetch", async (target, options) => {
    assert.equal(target.origin, "https://api.openalex.org");
    assert.equal(target.pathname, "/authors");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers, undefined);
    return Response.json({ results: [
      { id: "https://openalex.org/A17", display_name: "Faculty Member" },
      { id: "https://openalex.org/A18", display_name: "Faculty Member" },
    ] });
  });
  const found = await discover({ name: "Faculty Member" }, new AbortController().signal);
  assert.deepEqual(found.authors.map(a => a.id), ["A17","A18"]);
  assert.equal(found.publications, undefined);
});

test("local portal publications take precedence over duplicate public records", () => {
  const first = { title: "Fiber-Optic Gyroscopes", doi: "10.3390/jsan15010003" };
  const list = combine([first], [
    { ...first, title: "Public version", doi: first.doi.toUpperCase() },
    { title: "Second article", url: "javascript:void(0)" }, { doi: first.doi },
  ], "MyDU");
  assert.deepEqual(list.map(p => p.source), ["MyDU","OpenAlex"]);
  assert.equal(list[0].title, first.title);
  assert.equal(list[1].url, "");
});

test("on-device suggestions only refer to provided fields and nonempty keys", async t => {
  const input = { keys: ["title"], fields: [{ id: "f0", type: "text", label: "Paper heading" }] };
  const signal = new AbortController().signal;
  assert.equal((await match(input, signal)).provider, "rules");
  let destroyed = false;
  t.after(() => { delete globalThis.LanguageModel; });
  globalThis.LanguageModel = {
    availability: async () => "available",
    create: async () => ({
      prompt: async () => JSON.stringify([
        { field_id:"f0", source_key:"title" }, { field_id:"f7", source_key:"title" },
        { field_id:"f0", source_key:"authors" },
      ]),
      destroy: () => { destroyed = true; },
    }),
  };
  const result = await match(input, signal);
  assert.equal(result.provider, "device");
  assert.deepEqual(result.mappings, [{ field_id:"f0", source_key:"title", confidence:"medium" }]);
  assert.equal(destroyed,true);
});
