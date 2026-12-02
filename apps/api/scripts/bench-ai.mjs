// Measures how long the chat models take to answer one fixed question.
// Run on the server, where the real keys live:
//   BENCH_RUNS=1 node --env-file=/opt/unibridge/.env apps/api/scripts/bench-ai.mjs
// Prints timings only. It never prints the API key or the answer text.

const RUNS = Number(process.env.BENCH_RUNS || 3);
if (!Number.isInteger(RUNS) || RUNS < 1 || RUNS > 10) {
  throw new Error("BENCH_RUNS must be an integer from 1 to 10");
}
const QUESTION = "Ответь одним коротким предложением: что такое ORCID?";
const cloudModel = process.env.OPENROUTER_MODEL_ASSISTANT || "anthropic/claude-sonnet-5.5";
const localModel = process.env.OLLAMA_MODEL_ASSISTANT || "qwen3:4b";
const ollamaUrl = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434";
const apiKey = process.env.OPENROUTER_API_KEY || "";

async function timed(label, fn) {
  const start = performance.now();
  try {
    const info = await fn();
    return { label, ms: Math.round(performance.now() - start), ...info };
  } catch (error) {
    return { label, error: String(error.message || error).slice(0, 120) };
  }
}

async function cloud() {
  if (!apiKey) throw new Error("OPENROUTER_API_KEY is not set");
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: cloudModel,
      messages: [{ role: "user", content: QUESTION }],
      max_tokens: 200,
      provider: { data_collection: "deny" },
    }),
    signal: AbortSignal.timeout(120000),
  });
  if (!r.ok) throw new Error(`OpenRouter returned ${r.status}`);
  const data = await r.json();
  const text = data.choices?.[0]?.message?.content || "";
  return { chars: text.length, tokens: data.usage?.completion_tokens ?? null };
}

async function local() {
  const r = await fetch(new URL("/api/chat", ollamaUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: localModel,
      stream: false,
      think: false,
      messages: [{ role: "user", content: QUESTION }],
      options: { num_predict: 200, num_ctx: 4096 },
    }),
    signal: AbortSignal.timeout(120000),
  });
  if (!r.ok) throw new Error(`Ollama returned ${r.status}`);
  const data = await r.json();
  const text = data.message?.content || "";
  return { chars: text.length, tokens: data.eval_count ?? null };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

for (const [name, fn] of [
  [`cloud ${cloudModel}`, cloud],
  [`local ${localModel}`, local],
]) {
  const results = [];
  for (let i = 0; i < RUNS; i++) results.push(await timed(name, fn));
  const ok = results.filter((r) => r.ms !== undefined);
  if (!ok.length) {
    console.log(`${name}: FAILED: ${results[0].error}`);
    continue;
  }
  console.log(
    `${name}: median ${median(ok.map((r) => r.ms))} ms over ${ok.length}/${RUNS} runs, ` +
      `answer ${ok[0].chars} chars, tokens ${ok[0].tokens ?? "?"}`,
  );
}
