import { Router } from "express";
import { z } from "zod";
import { roleModels } from "./ai-models.js";

// Cloud AI through OpenRouter. The server reads the catalogue, picks a model
// that fits the task using simple rules, and says why. Nothing is sent to the
// cloud unless the user has allowed the AI assistant (data_access scope).

export const TASKS = {
  quick: { title: "Quick answer", rule: "cheapest model", needsJson: false },
  chat: { title: "Chat and drafting", rule: "middle price tier with at least 32k context", needsJson: false, minContext: 32000 },
  json: { title: "Structured output (JSON)", rule: "cheapest model that supports JSON output", needsJson: true, minContext: 16000 },
  long: { title: "Long document", rule: "largest context window", needsJson: false, longest: true },
};

const priceOf = (m) => Number(m.pricing?.prompt || 0) + Number(m.pricing?.completion || 0);

// Only text models with known prices are considered.
export function usableModels(catalog) {
  return (Array.isArray(catalog) ? catalog : []).filter((m) => {
    const outputs = m?.architecture?.output_modalities;
    const inputs = m?.architecture?.input_modalities;
    const textOk = !outputs || outputs.includes("text");
    const acceptsText = !inputs || inputs.includes("text");
    const promptPrice = Number(m?.pricing?.prompt);
    const completionPrice = Number(m?.pricing?.completion);
    return textOk && acceptsText && typeof m?.id === "string" && m.id.length > 0 &&
      Number.isFinite(Number(m.context_length)) && Number(m.context_length) > 0 &&
      m.pricing?.prompt != null && m.pricing?.completion != null &&
      Number.isFinite(promptPrice) && Number.isFinite(completionPrice) &&
      promptPrice >= 0 && completionPrice >= 0;
  });
}

// Picks one model for the task. Returns the model and the reason in plain words.
export function pickModel(task, catalog, fallbackId = "") {
  const profile = TASKS[task] || TASKS.chat;
  let pool = usableModels(catalog);
  if (profile.needsJson) pool = pool.filter((m) => (m.supported_parameters || []).includes("response_format") || (m.supported_parameters || []).includes("structured_outputs"));
  if (profile.minContext) pool = pool.filter((m) => m.context_length >= profile.minContext);
  if (!pool.length) return fallbackId ? { id: fallbackId, reason: "No catalogue match; using the configured default." } : null;

  let chosen;
  if (profile.longest) {
    chosen = [...pool].sort((a, b) => b.context_length - a.context_length || priceOf(a) - priceOf(b))[0];
  } else if (task === "chat") {
    const byPrice = [...pool].sort((a, b) => priceOf(a) - priceOf(b));
    chosen = byPrice[Math.floor((byPrice.length - 1) / 2)];
  } else {
    chosen = [...pool].sort((a, b) => priceOf(a) - priceOf(b) || b.context_length - a.context_length)[0];
  }
  return { id: chosen.id, reason: `${profile.title}: picked by the rule "${profile.rule}" from ${pool.length} matching models.` };
}

export function cloudAiRouter({ pool, fetcher = fetch, apiKey = process.env.OPENROUTER_API_KEY || "", fallbackModel = process.env.OPENROUTER_DEFAULT_MODEL || roleModels().assistant.cloud } = {}) {
  const router = Router();
  let cache = { at: 0, models: [] };

  async function catalog() {
    if (Date.now() - cache.at < 60 * 60 * 1000 && cache.models.length) return cache.models;
    try {
      const response = await fetcher("https://openrouter.ai/api/v1/models", {
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error("catalogue unavailable");
      const data = await response.json();
      if (!Array.isArray(data.data)) throw new Error("invalid catalogue");
      cache = { at: Date.now(), models: data.data };
      return cache.models;
    } catch (error) {
      // A temporary catalogue outage must not remove models already shown to
      // the user. Keep a recent snapshot, while still rechecking it later.
      if (cache.models.length && Date.now() - cache.at < 24 * 60 * 60 * 1000)
        return cache.models;
      throw error;
    }
  }

  async function allowed(userId) {
    const { rows } = await pool.query("SELECT granted FROM data_access WHERE owner_id=$1 AND scope='ai_assistant'", [userId]);
    return !!rows[0]?.granted;
  }

  router.get("/status", (req, res) => {
    res.json({ configured: Boolean(apiKey), tasks: Object.entries(TASKS).map(([id, t]) => ({ id, title: t.title, rule: t.rule })) });
  });

  // Which models are available right now and which one each task would use.
  router.get("/catalog", async (req, res) => {
    if (!apiKey) return res.json({ configured: false, models: [] });
    try {
      const models = usableModels(await catalog());
      const picks = Object.keys(TASKS).map((task) => ({ task, ...pickModel(task, models, fallbackModel) }));
      res.json({
        configured: true,
        count: models.length,
        picks,
        models: models.slice(0, 200).map((m) => ({ id: m.id, name: m.name, context_length: m.context_length, price_per_million: { prompt: Number(m.pricing.prompt) * 1e6, completion: Number(m.pricing.completion) * 1e6 } })),
      });
    } catch {
      res.status(502).json({ error: "The model catalogue could not be read right now." });
    }
  });

  router.post("/ask", async (req, res) => {
    const v = z
      .object({
        task: z.enum(Object.keys(TASKS)).default("chat"),
        prompt: z.string().trim().min(1).max(8000),
        model: z.string().trim().max(200).optional(),
      })
      .strict()
      .parse(req.body);
    if (!(await allowed(req.user.id)))
      return res.status(403).json({ error: "Consent required", code: "consent_required", missing: ["ai_assistant"] });
    if (!apiKey) return res.status(503).json({ error: "Cloud AI is not configured on this server." });

    let choice = { id: v.model, reason: "Chosen by you." };
    if (!v.model) {
      try {
        choice = pickModel(v.task, usableModels(await catalog()), fallbackModel);
      } catch {
        choice = { id: fallbackModel, reason: "Catalogue unavailable; using the configured default." };
      }
      if (!choice?.id) return res.status(503).json({ error: "No suitable model is available." });
    }
    try {
      const response = await fetcher("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(90000),
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: choice.id, messages: [{ role: "user", content: v.prompt }], max_tokens: 1024 }),
      });
      if (!response.ok) {
        const error = response.status === 401 || response.status === 403
          ? "OpenRouter rejected the server API key or access."
          : response.status === 402
            ? "OpenRouter credits or key spending limit are insufficient."
            : response.status === 429
              ? "OpenRouter rate limit reached. Try again later."
              : "The cloud model did not answer. Try again or pick another task.";
        return res.status(response.status === 429 ? 429 : 502).json({ error });
      }
      const data = await response.json();
      const text = data.choices?.[0]?.message?.content;
      if (typeof text !== "string" || !text.trim()) return res.status(502).json({ error: "The cloud model returned an empty answer." });
      res.json({ answer: text, model: choice.id, reason: choice.reason, task: v.task });
    } catch {
      res.status(502).json({ error: "The cloud model did not answer. Try again or pick another task." });
    }
  });

  return router;
}
