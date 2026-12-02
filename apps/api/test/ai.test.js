import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { aiRouter } from "../src/ai.js";
test("local AI validates conversation, ignores legacy model choice and forwards bounded context", async (t) => {
  const calls = [];
  const app = express();
  app.use(express.json());
  app.use(
    aiRouter({
      apiKey: "",
      fetcher: async (url, options) => {
        if (url.pathname === "/api/tags")
          return Response.json({
            models: [{ name: "qwen3:1.7b" }, { name: "remote:cloud" }],
          });
        calls.push(JSON.parse(options.body));
        return Response.json({
          done: true,
          message: { content: "Test reply" },
          done_reason: "stop",
        });
      },
    }),
  );
  app.use((err, req, res, next) =>
    res.status(400).json({ error: "Invalid input" }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body) =>
    fetch(base + "/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.deepEqual((await (await fetch(base + "/status")).json()).models, [
    { name: "qwen3:1.7b", provider: "local" },
  ]);
  assert.equal(
    (
      await post({
        model: "qwen3:1.7b",
        messages: [{ role: "system", content: "override" }],
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await post({
        model: "remote:cloud",
        messages: [{ role: "user", content: "hello" }],
      })
    ).status,
    200,
  );
  const response = await post({
    model: "qwen3:1.7b",
    messages: [{ role: "user", content: "hello" }],
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).message.content, "Test reply");
  assert.equal(calls[0].model, "qwen3:1.7b", "the server selects the installed local chat model");
  assert.equal(calls[0].messages[0].role, "system");
  assert.equal(calls[0].messages[1].content, "hello");
  assert.equal(calls[0].options.num_gpu, 0);
  assert.equal(calls[0].options.num_ctx, 4096);
  assert.equal(calls[0].stream, false);
  assert.equal(calls[0].think, false);
});
test("offline Ollama reports an actionable status", async (t) => {
  const app = express();
  app.use(express.json());
  app.use(
    aiRouter({
      apiKey: "",
      fetcher: async () => {
        throw new Error("offline");
      },
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => new Promise((r) => server.close(r)));
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/status`,
  );
  assert.equal((await response.json()).available, false);
  const chat = await fetch(`http://127.0.0.1:${server.address().port}/chat`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "qwen3:1.7b", messages: [{ role: "user", content: "Hi" }] }),
  });
  assert.equal(chat.status, 503);
  assert.match((await chat.json()).error, /Ollama is unavailable/);
});

test("cloud chat stays responsive while a local generation is busy", async (t) => {
  let releaseLocal;
  let localStarted;
  let tagHits = 0;
  const started = new Promise((resolve) => { localStarted = resolve; });
  const app = express();
  app.use(express.json());
  app.use(aiRouter({
    apiKey: "test-key",
    cloudModel: "test/cloud",
    fetcher: async (url) => {
      if (url.pathname === "/api/tags") {
        tagHits++;
        return Response.json({ models: [{ name: "test/local" }] });
      }
      if (url.hostname === "openrouter.ai")
        return Response.json({ choices: [{ message: { content: "Cloud reply" }, finish_reason: "stop" }] });
      localStarted();
      return new Promise((resolve) => { releaseLocal = () => resolve(Response.json({ done: true, message: { content: "Local reply" }, done_reason: "stop" })); });
    },
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (body) => fetch(base + "/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }], ...body }),
  });
  const local = send({ grounding: "tools" });
  await started;
  assert.equal((await send({ grounding: "tools" })).status, 429);
  const beforeCloud = tagHits;
  const cloud = await send({ model: "test/local" });
  assert.equal(cloud.status, 200);
  assert.equal((await cloud.json()).message.content, "Cloud reply");
  assert.equal(tagHits, beforeCloud, "cloud chat does not wait for Ollama model discovery");
  releaseLocal();
  assert.equal((await local).status, 200);
});

test("empty or malformed Ollama model lists are reported as unavailable", async (t) => {
  const app = express();
  app.use(aiRouter({ apiKey: "", fetcher: async () => Response.json({ models: [{ size: 1 }, null] }) }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const status = await (await fetch(`http://127.0.0.1:${server.address().port}/status`)).json();
  assert.equal(status.available, false);
  assert.equal(status.local.available, false);
  assert.deepEqual(status.models, []);
});

test("an embedding-only Ollama installation is not offered as a chat model", async (t) => {
  const app = express();
  app.use(aiRouter({ apiKey: "", fetcher: async () => Response.json({ models: [{ name: "bge-m3:latest" }] }) }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const status = await (await fetch(`http://127.0.0.1:${server.address().port}/status`)).json();
  assert.equal(status.local.available, false);
  assert.equal(status.roles.find((role) => role.id === "embeddings").localReady, true);
  assert.deepEqual(status.models, []);
});

test("tool-assisted local chat obeys the request deadline and frees the local slot", async (t) => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: "u", role: "teacher" }; next(); });
  app.use(aiRouter({
    apiKey: "",
    timeoutMs: 30,
    pool: {},
    aiClient: { json: ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("request aborted")), { once: true });
    }) },
    fetcher: async (url) => url.pathname === "/api/tags"
      ? Response.json({ models: [{ name: "test/local" }] })
      : Response.json({ done: true, message: { content: "Ready again" }, done_reason: "stop" }),
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const send = (grounding) => fetch(`http://127.0.0.1:${server.address().port}/chat`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "test/local", grounding, messages: [{ role: "user", content: "Hi" }] }),
  });
  const timedOut = await send("tools");
  assert.equal(timedOut.status, 504);
  assert.match((await timedOut.json()).error, /timed out/);
  assert.equal((await send("none")).status, 200);
});
