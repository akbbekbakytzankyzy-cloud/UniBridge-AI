import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { aiRouter } from "../src/ai.js";

const localModel = process.env.OLLAMA_MODEL_ASSISTANT || "qwen3:4b";
const cloudModel = "test/cloud";
const user = { id: "test-user", name: "Test Teacher", role: "teacher" };
const messages = [{ role: "user", content: "What do I have?" }];

async function chatApp(t, options) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use(aiRouter({ apiKey: "test-key", cloudModel, ...options }));
  app.use((_error, _req, res, next) => {
    if (res.headersSent) return next(_error);
    return res.status(400).json({ error: "Invalid input" });
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return async (body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, ...body }),
    });
    return { status: response.status, body: await response.json() };
  };
}

const localTags = () => Response.json({ models: [{ name: localModel }] });
const localReply = (content = "Local reply") => Response.json({
  done: true,
  message: { content },
  done_reason: "stop",
});
const cloudReply = (content = "Cloud reply") => Response.json({
  choices: [{ message: { content }, finish_reason: "stop" }],
});

test("plain chat uses the server cloud model, even with a legacy local model field", async (t) => {
  const calls = [];
  const send = await chatApp(t, {
    fetcher: async (url, options) => {
      calls.push({ url: String(url), body: options?.body && JSON.parse(options.body) });
      if (url.hostname === "openrouter.ai") return cloudReply();
      throw new Error(`Ollama must not be consulted: ${url}`);
    },
  });

  for (const body of [{}, { model: localModel }]) {
    const result = await send(body);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.provider, "openrouter");
    assert.equal(result.body.model, cloudModel);
    assert.equal(result.body.message.content, "Cloud reply");
  }
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.body.model === cloudModel));
});

test("grounded tools retry locally after the cloud model fails", async (t) => {
  const attempts = [];
  const send = await chatApp(t, {
    pool: { query: async () => ({ rows: [] }) },
    aiClient: {
      json: async ({ provider, model, signal }) => {
        attempts.push({ provider, model, aborted: signal.aborted });
        if (provider === "cloud") throw new Error("OpenRouter unavailable");
        return { tool: null, args: {}, answer: "Local grounded reply" };
      },
    },
    fetcher: async (url) => {
      if (url.pathname === "/api/tags") return localTags();
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  const result = await send({ grounding: "tools", cloudConsent: true });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.provider, "ollama");
  assert.equal(result.body.fallback, true);
  assert.equal(result.body.message.content, "Local grounded reply");
  assert.deepEqual(attempts.map((attempt) => attempt.provider), ["cloud", "local"]);
  assert.equal(attempts[0].model, cloudModel);
  assert.equal(attempts[1].aborted, false, "fallback gets a usable deadline");
});

test("a cloud deadline still permits a local chat answer", async (t) => {
  const calls = [];
  const send = await chatApp(t, {
    cloudTimeoutMs: 30,
    timeoutMs: 1000,
    fetcher: async (url, options) => {
      calls.push(url.pathname);
      if (url.pathname === "/api/tags") return localTags();
      if (url.pathname === "/api/chat") return localReply("Local after timeout");
      return new Promise((_resolve, reject) => {
        if (options.signal.aborted) return reject(options.signal.reason);
        options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
      });
    },
  });

  const result = await send({});
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.provider, "ollama");
  assert.equal(result.body.fallback, true);
  assert.equal(result.body.message.content, "Local after timeout");
  assert.ok(calls.includes("/api/chat"));
});

test("a cloud tool-loop deadline aborts the cloud attempt and retries locally", async (t) => {
  const attempts = [];
  const send = await chatApp(t, {
    cloudTimeoutMs: 30,
    timeoutMs: 1000,
    pool: { query: async () => ({ rows: [] }) },
    aiClient: {
      json: async ({ provider, signal }) => {
        attempts.push({ provider, signal });
        if (provider === "local")
          return { tool: null, args: {}, answer: "Local tool answer" };
        return new Promise((_resolve, reject) => {
          if (signal.aborted) return reject(signal.reason);
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      },
    },
    fetcher: async (url) => {
      if (url.pathname === "/api/tags") return localTags();
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  const result = await send({ grounding: "tools", cloudConsent: true });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.provider, "ollama");
  assert.equal(result.body.fallback, true);
  assert.equal(result.body.message.content, "Local tool answer");
  assert.deepEqual(attempts.map(({ provider }) => provider), ["cloud", "local"]);
  assert.equal(attempts[0].signal.aborted, true);
  assert.equal(attempts[1].signal.aborted, false);
});

test("simultaneous cloud failures share one local fallback slot", async (t) => {
  let releaseLocal;
  let localStarts = 0;
  let notifyLocalStarted;
  const localStarted = new Promise((resolve) => { notifyLocalStarted = resolve; });
  const send = await chatApp(t, {
    timeoutMs: 1000,
    fetcher: async (url) => {
      if (url.pathname === "/api/tags") return localTags();
      if (url.hostname === "openrouter.ai")
        return Response.json({ error: "cloud unavailable" }, { status: 503 });
      if (url.pathname === "/api/chat") {
        localStarts++;
        notifyLocalStarted();
        return new Promise((resolve) => {
          releaseLocal = () => resolve(localReply("First fallback reply"));
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  const first = send({});
  await localStarted;
  try {
    const second = await send({});
    assert.equal(second.status, 429, JSON.stringify(second.body));
    assert.match(second.body.error, /local model is busy/i);
    assert.equal(localStarts, 1, "the second request must not invoke Ollama");
  } finally {
    releaseLocal();
  }
  const completed = await first;
  assert.equal(completed.status, 200, JSON.stringify(completed.body));
  assert.equal(completed.body.provider, "ollama");
  assert.equal(completed.body.fallback, true);
  assert.equal(completed.body.message.content, "First fallback reply");
});

test("record tools use only the local model without cloud consent", async (t) => {
  const providers = [];
  const send = await chatApp(t, {
    pool: { query: async () => ({ rows: [] }) },
    aiClient: {
      json: async ({ provider }) => {
        providers.push(provider);
        return { tool: null, args: {}, answer: "Private local answer" };
      },
    },
    fetcher: async (url) => {
      if (url.pathname === "/api/tags") return localTags();
      throw new Error(`Private records reached fetch: ${url}`);
    },
  });

  for (const grounding of ["tools", "my_records"]) {
    const result = await send({ grounding, cloudConsent: false });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.provider, "ollama");
    assert.equal(result.body.message.content, "Private local answer");
  }
  assert.deepEqual(providers, ["local", "local"]);
});

test("saved academic-record grant enables cloud tools only; legacy records require chat consent", async (t) => {
  const providers = [];
  let grantLookups = 0;
  const send = await chatApp(t, {
    pool: {
      query: async (sql, params) => {
        assert.match(sql, /scope IN \('cloud_ai','cloud_record_ai'\)/);
        assert.deepEqual(params, [user.id]);
        grantLookups++;
        return { rows: [{ scope: "cloud_record_ai" }] };
      },
    },
    aiClient: {
      json: async ({ provider }) => {
        providers.push(provider);
        return { tool: null, args: {}, answer: `${provider} answer` };
      },
    },
    fetcher: async (url) => {
      if (url.pathname === "/api/tags") return localTags();
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });
  const saved = await send({ grounding: "tools" });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.provider, "openrouter");
  const declined = await send({ grounding: "tools", cloudConsent: false });
  assert.equal(declined.status, 200, JSON.stringify(declined.body));
  assert.equal(declined.body.provider, "ollama");
  const legacy = await send({ grounding: "my_records" });
  assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
  assert.equal(legacy.body.provider, "ollama");
  const legacyConsented = await send({ grounding: "my_records", cloudConsent: true });
  assert.equal(legacyConsented.status, 200, JSON.stringify(legacyConsented.body));
  assert.equal(legacyConsented.body.provider, "openrouter");
  // Reads happen only for requests without an explicit answer: the tools request
  // and the legacy record request. The legacy grant still never applies to it.
  assert.equal(grantLookups, 2, "explicit answers must not read the saved grant");
  assert.deepEqual(providers, ["cloud", "local", "local", "cloud"]);
});

test("an imported source without cloud consent stays with the local model", async (t) => {
  const sourceId = "11111111-1111-4111-8111-111111111111";
  const calls = [];
  const send = await chatApp(t, {
    pool: {
      query: async (_query, params) => {
        assert.deepEqual(params, [sourceId, user.id]);
        return { rows: [{ source_url: "https://example.org/article", content: "Saved article", created_at: new Date() }] };
      },
    },
    fetcher: async (url, options) => {
      calls.push(url.pathname);
      if (url.pathname === "/api/tags") return localTags();
      if (url.pathname === "/api/chat") {
        const body = JSON.parse(options.body);
        assert.match(body.messages[0].content, /Saved article/);
        return localReply("[S1] Local source answer");
      }
      throw new Error(`Private source reached cloud: ${url}`);
    },
  });

  const result = await send({ sourceId, cloudConsent: false });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.provider, "ollama");
  assert.equal(result.body.message.content, "[S1] Local source answer");
  assert.ok(calls.includes("/api/chat"));
});
