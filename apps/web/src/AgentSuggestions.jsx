import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";

// Publications the assistant found in the nightly OpenAlex check (by ORCID).
// They are suggestions only: each one is added as an unverified publication
// when the teacher presses Add.
export default function AgentSuggestions({ onAdded = () => {} }) {
  const { t } = useI18n();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    try {
      setState(await api("/faculty/agent-suggestions"));
    } catch (err) {
      setError(err.message);
    }
  }
  useEffect(() => {
    load();
  }, []);

  async function run(action) {
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function allow() {
    await api("/tasks/access", { scope: "agent_discovery", granted: true }, "PUT");
    await load();
  }

  if (!state) return null;

  return (
    <section className="panel">
      <h2>{t("Assistant suggestions")}</h2>
      <p className="muted">
        {t("Once a day the assistant looks for works linked to your ORCID iD. Nothing is added until you press Add.")}
      </p>
      {!state.consent && (
        <>
          <p className="muted">
            {t("Allow the nightly check in Data access. Your name is not sent; only your ORCID iD is used.")}
          </p>
          <button type="button" className="secondary" disabled={busy} onClick={() => run(allow)}>
            {t("Allow nightly check")}
          </button>
        </>
      )}
      {state.consent && !state.orcid && (
        <p className="muted">{t("Add your ORCID iD in My profile to get suggestions.")}</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {state.consent && state.orcid && state.suggestions.length === 0 && (
        <p className="muted">{t("No suggestions right now.")}</p>
      )}
      {state.consent && state.suggestions.length > 0 && (
        <ul>
          {state.suggestions.map((s) => (
            <li key={s.external_id}>
              <strong>{s.title}</strong>
              {s.year ? ` (${s.year})` : ""}
              {s.venue && <div className="muted">{s.venue}</div>}
              {s.doi && <small className="muted">DOI: {s.doi}</small>}{" "}
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api(`/faculty/agent-suggestions/${s.external_id}/add`, {});
                    onAdded();
                  })
                }
              >
                {t("Add as unverified")}
              </button>{" "}
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => run(() => api(`/faculty/agent-suggestions/${s.external_id}/dismiss`, {}))}
              >
                {t("Dismiss suggestion")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
