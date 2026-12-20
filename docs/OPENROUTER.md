# AI providers and models per role

Set server-only values in the repository root `.env` (it is ignored by Git):

```dotenv
OPENROUTER_API_KEY=replace-with-your-key
```

The API selects OpenRouter when a key is configured. Questions using saved records
or imported sources require the user's consent before they go to OpenRouter; without
it, Ollama on the API server handles them. If OpenRouter fails or times out, Ollama
is used as a backup when available. Restart the API after changing `.env`. Keep
keys out of `VITE_*`, desktop bundles, version control and logs.

## Which model does which job

All role models are defined in `apps/api/src/ai-models.js` and can be overridden in `.env`.
AI workspace → *AI roles and models* shows each role with its model and whether it is ready.

| Role | Job | Cloud (OpenRouter) | Local (Ollama) |
| --- | --- | --- | --- |
| Assistant | Chat: records, imports, app help; chooses its own tools | `OPENROUTER_MODEL_ASSISTANT` = `anthropic/claude-sonnet-5.5` | `OLLAMA_MODEL_ASSISTANT` = `qwen3:4b`, or another installed chat model |
| Integrations | Map fields of an uploaded export (DU, KPI Excel) | `OPENROUTER_MODEL_INTEGRATION` = `anthropic/claude-opus-5.5` | `OLLAMA_MODEL_AUTOFILL` = `qwen3:4b`, fallback `qwen3:1.7b` |
| Data reading | Accepted page imports → draft records | `OPENROUTER_MODEL_EXTRACTION` = `anthropic/claude-haiku-5.5` | `OLLAMA_MODEL_EXTRACTION` = `qwen3:4b` (used without cloud consent) |
| Profile autofill | Suggest profile values from confirmed data | `OPENROUTER_MODEL_EXTRACTION` = `anthropic/claude-haiku-5.5` (with consent only) | `OLLAMA_MODEL_AUTOFILL` = `qwen3:4b`, fallback `qwen3:1.7b` |
| Semantic search | Text → vectors for search by meaning | — | `OLLAMA_MODEL_EMBEDDINGS` = `bge-m3` |

Form Assistant 3.1 uses browser AI when available and local rules for the current portal. This path does not sign in to UniBridge. A connected user may separately choose a one-time server request. In the UniBridge library the extension uses the integration role for field mapping. The panel sends field IDs, labels, types and available attribute names to UniBridge. Article values stay out of the model prompt. The default follows the owner's saved cloud permission. The panel also offers a local-only request or one-time cloud consent. The API server reads the shared `OPENROUTER_API_KEY` from its environment. Browser users do not need individual keys. See [deployment](BROWSER_ASSISTANT_RELEASE.md).

Install the local models once on the API server: `ollama pull qwen3:4b`, `ollama pull bge-m3`
(and `qwen3:1.7b` as a lighter fallback). Check the OpenRouter model IDs
in the OpenRouter catalog before relying on them; replace an ID in `.env` if it differs.

`OPENROUTER_MODEL` from earlier versions is no longer read; use `OPENROUTER_MODEL_ASSISTANT`.

## Cloud requests

Chat requests go to `https://openrouter.ai/api/v1/chat/completions` with the assistant
model only. Direct chat responses are limited to 2048 tokens. At most four cloud
requests run concurrently per API process, and the chat limit is 10 requests/minute/IP.
No `temperature` is sent (Claude 5.5 models reject non-default sampling values).
Provider routing requests `data_collection: deny`; this is not a claim of zero
retention. A failed or timed-out cloud request falls back to the local model when
it is available; only one local generation runs at a time per API process.

The UI shows which side answers. General questions send only the conversation and
system prompt. For read-only academic-record tools, the user can approve the current
chat or save the `cloud_record_ai` grant under Data access. Imported page snapshots
still require a separate per-chat consent checkbox. Without the relevant consent,
record-based questions use the local model. Configure a spending limit for the key in
OpenRouter. Multiple users of one server share its key and costs.

Background jobs (data reading, autofill, field mapping, embeddings) call models through
`apps/api/src/ai-client.js`, which asks for JSON matching a schema and validates the result
on the server.

Data minimisation for background jobs: the cloud model receives the smallest useful text.
Autofill leaves private HR and contact draft fields (phone, e-mail, department, position,
employment fraction, hire date, IIN) out of its context, and field mapping sends column
headers without example values for private columns. Local models and the local fallback
receive the complete text, because they run on this server. Embeddings always stay local.

Verified model reference: https://openrouter.ai/anthropic/claude-haiku-5.5
