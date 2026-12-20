# UniBridgeAI matching experiment

## Real publication benchmark

`fetch-openalex-benchmark.mjs` fetches a local evaluation set from the public OpenAlex API for Astana IT University (OpenAlex institution `I4405257690`, ROR `05jnvbc31`). It uses published works dated 2018–2025 with AITU-listed authorships and builds up to 50 real author profiles, 25 works, and 125 labeled candidate pairs (one known author and four non-author candidates per work). Labels come from OpenAlex author IDs and are never included in model prompts.

```sh
node research/fetch-openalex-benchmark.mjs
BENCH_DATASET=research/real-data/openalex-aitu-v1.json node research/benchmark-matching.mjs --validate-only
```

The fetched corpus is written to `research/real-data/openalex-aitu-v1.json`, which is ignored by Git. To run the comparison on it:

```sh
BENCH_PROVIDER=openrouter \
BENCH_MODEL=anthropic/claude-sonnet-4.5 \
BENCH_DATASET=research/real-data/openalex-aitu-v1.json \
node research/benchmark-matching.mjs
```

OpenRouter receives public author names, research areas, titles, author lists, abstracts, venue, year, DOI, and affiliation. OpenAlex author/work IDs and gold labels are not sent. This still sends public names and publication text to the selected provider, so run it only under the project's approved data-use policy. The benchmark records provider-reported cost and latency. Results are written under ignored `research/results/` and contain aggregate scores and opaque local pair IDs, not names or labels.

The comparison uses the same model and evidence in two modes: one structured LLM decision, versus an analyst call followed by an independent reviewer call. It also reports an exact normalized author-name matching baseline; this shows whether the LLM adds value over a simple deterministic rule. Metrics include accuracy, precision, recall, F1, latency, tokens/calls, provider-reported cost, and publication-clustered bootstrap intervals. Use a held-out split before describing scores as a generalization estimate; the initial 25-document set is a pilot, not a validated production test.

OpenAlex is the ground truth source here, not AITU HR or an independently verified faculty roster. OpenAlex affiliation and author disambiguation can be wrong. Manually audit a sample of positive and negative pairs and report label corrections before using scores in the course report. Cite OpenAlex and review its attribution and reuse terms before redistributing data.

## Synthetic pipeline fixture

`generate-synthetic-benchmark.mjs` creates a separate 40-profile / 25-document fixture with 125 labeled pairs. It is only for testing that the benchmark pipeline runs; it must not be presented as empirical accuracy. Its runner example:

```sh
node research/generate-synthetic-benchmark.mjs
node research/benchmark-matching.mjs --validate-only
```

For Ollama, set `BENCH_PROVIDER=ollama`, `BENCH_MODEL`, and `OLLAMA_BASE_URL`. OpenRouter credentials belong in the managed secret store or process environment. Never commit `.env`, API keys, real corpora, or label files. Cloud model calls can incur charges; use `BENCH_LIMIT` for a small pilot before a full run.
