import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";

// Research interests and expert search. Other faculty only see a teacher who
// turned on "Show my research profile in expert search" in Data access.
export default function ResearchProfile() {
  const { t } = useI18n();
  const [interests, setInterests] = useState("");
  const [status, setStatus] = useState({ expertSearch: false, embeddings: true });
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [experts, setExperts] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/faculty/research")
      .then((r) => {
        setInterests(r.interests);
        setStatus({ expertSearch: r.expertSearch, embeddings: r.embeddings });
      })
      .catch((err) => setError(err.message));
  }, []);

  async function saveInterests(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api("/faculty/research", { interests: interests.trim() }, "PUT");
      setNotice(
        result.index === "unavailable"
          ? t("Interests saved. The search index updates when the local AI model is available.")
          : t("Interests saved."),
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function search(e) {
    e.preventDefault();
    const text = query.trim();
    if (text.length < 3) return;
    setBusy(true);
    setError("");
    try {
      const { experts: found } = await api("/faculty/experts?" + new URLSearchParams({ q: text }));
      setExperts(found);
    } catch (err) {
      setExperts(null);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>{t("Research interests")}</h2>
      <p className="muted">
        {t("Describe your research in a few sentences. It is used for expert search and stays on this server.")}
      </p>
      <form onSubmit={saveInterests}>
        <label>
          {t("Research interests")}
          <textarea
            value={interests}
            maxLength={1000}
            rows={4}
            disabled={busy}
            onChange={(e) => setInterests(e.target.value)}
          />
        </label>
        <button type="submit" className="secondary" disabled={busy}>
          {t("Save interests")}
        </button>
      </form>
      {notice && <p className="muted" role="status">{notice}</p>}

      <h3>{t("Find experts")}</h3>
      {!status.expertSearch && (
        <p className="muted">
          {t("To appear in expert search, turn on \"Show my research profile in expert search\" in Data access.")}
        </p>
      )}
      <form onSubmit={search} className="name-variant-form">
        <label>
          {t("Topic")}
          <input
            value={query}
            maxLength={300}
            disabled={busy}
            placeholder={t("For example: machine learning in education")}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button type="submit" className="secondary" disabled={busy || query.trim().length < 3}>
          {t("Search")}
        </button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {experts && experts.length === 0 && (
        <p className="muted">{t("No matching experts. Only faculty who allowed expert search are shown.")}</p>
      )}
      {experts && experts.length > 0 && (
        <ul>
          {experts.map((x) => (
            <li key={x.name}>
              <strong>{x.name}</strong> <small className="muted">{Math.round(x.score * 100)}%</small>
              {x.interests && <p className="muted">{x.interests}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
