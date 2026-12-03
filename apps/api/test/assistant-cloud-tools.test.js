import { test } from "node:test";
import assert from "node:assert/strict";
import { runAssistantWithTools } from "../src/assistant-tools.js";

test("assistant tool loop can run on the cloud provider", async () => {
  const calls = [];
  const queries = [];
  const ai = {
    json: async (args) => {
      calls.push(args);
      return { answer: "Two publications are unverified [my publications]." };
    },
  };
  const out = await runAssistantWithTools({
    ai,
    provider: "cloud",
    model: "anthropic/claude-sonnet-5.5",
    pool: { query: async (sql, params) => {
      queries.push({ sql, params });
      return { rows: [{ year: 2025, verification_status: "unverified", count: 2 }] };
    } },
    userId: "u1",
    question: "How many of my publications are unverified?",
  });
  assert.equal(out.answer, "Two publications are unverified [my publications].");
  assert.deepEqual(out.tools, ["summarize_my_publications"]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].schema.required, ["answer"]);
  assert.match(calls[0].user, /"unverified":2/);
  assert.deepEqual(queries[0].params, ["u1"]);
  assert.equal(calls[0].provider, "cloud");
  assert.equal(calls[0].model, "anthropic/claude-sonnet-5.5");
  assert.equal(calls[0].maxTokens, 1024);
});

test("the default tool loop stays local with the small token budget", async () => {
  const calls = [];
  const ai = { json: async (args) => (calls.push(args), { tool: null, args: {}, answer: "ok" }) };
  await runAssistantWithTools({ ai, model: "qwen3:4b", pool: null, userId: "u1", question: "hi" });
  assert.equal(calls[0].provider, "local");
  assert.equal(calls[0].maxTokens, 350);
});

test("a local model that repeatedly requests app help produces a final answer", async () => {
  const calls = [];
  const ai = {
    json: async (args) => {
      calls.push(args);
      if (calls.length === 1)
        return { tool: "app_help", args: { topic: "ai" }, answer: null };
      assert.deepEqual(args.schema.required, ["answer"]);
      return { answer: "UniBridgeAI helps with academic profiles and publications." };
    },
  };
  const out = await runAssistantWithTools({
    ai, model: "qwen3:4b", pool: null, userId: "u1", question: "What is UniBridgeAI?",
  });
  assert.match(out.answer, /academic profiles/);
  assert.deepEqual(out.tools, ["app_help"]);
  assert.equal(calls.length, 2);
});
