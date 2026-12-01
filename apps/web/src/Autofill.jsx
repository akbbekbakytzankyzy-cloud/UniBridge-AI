import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { Icon } from "./icons.jsx";

// Every component here only proposes values. The parent form decides what to
// keep, and nothing is saved until the teacher presses the usual save button.

const ORCID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/i;
const OPENALEX = /^A\d+$/i;

// Records an applied value or an import in the autofill history. Best effort:
// a failure must never block the teacher's work.
export function logAutofill(event) {
  api("/autofill/history", event).catch(() => {});
}

export function AutofillCard({ icon, title, children, footnote }) {
  return (
    <section className="autofill-card">
      <div className="autofill-head">
        <span className="autofill-icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
        <div>
          <h3>{title}</h3>
          {footnote && <p>{footnote}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

export function DoiLookup({ onFound }) {
  const [doi, setDoi] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState("");
  async function lookup(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setSource("");
    try {
      const data = await api("/autofill/doi", { doi: doi.trim() });
      onFound(data.publication);
      setSource(data.source);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AutofillCard
      icon="research"
      title="Fill from a DOI"
      footnote="Loads title, year, venue and authors from Crossref into the form below."
    >
      <form className="autofill-form" onSubmit={lookup}>
        <label>
          DOI
          <input
            name="doi"
            placeholder="10.1038/nature12373"
            value={doi}
            onChange={(e) => setDoi(e.target.value)}
            maxLength={300}
          />
        </label>
        <button disabled={busy || !doi.trim()}>
          {busy ? "Looking up…" : "Fill form"}
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {source && (
        <p className="hint" role="status">
          Loaded from {source}. Check each field before you add the record.
        </p>
      )}
    </AutofillCard>
  );
}

export function AuthorLookup({ onImported }) {
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [works, setWorks] = useState(null);
  const [authorRef, setAuthorRef] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const value = id.trim();
  const valid = ORCID.test(value) || OPENALEX.test(value);

  async function find(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body = OPENALEX.test(value)
        ? { openalex_id: value.toUpperCase() }
        : { orcid: value.toUpperCase() };
      const data = await api("/autofill/author-works", body);
      setWorks(data.works);
      setAuthorRef({
        id: data.author_id,
        input_type: OPENALEX.test(value) ? "openalex_id" : "orcid",
        input_value: value.toUpperCase(),
      });
      setPicked(new Set(data.works.map((_, i) => i)));
      if (!data.works.length) setNotice("No works found for this author.");
    } catch (err) {
      setError(err.message);
      setWorks(null);
    } finally {
      setBusy(false);
    }
  }

  async function importPicked() {
    setBusy(true);
    setError("");
    let added = 0;
    let duplicates = 0;
    const remaining = [];
    for (const [index, work] of works.entries()) {
      if (!picked.has(index)) {
        remaining.push(work);
        continue;
      }
      try {
        await api("/faculty/publications", {
          title: work.title,
          year: work.year,
          doi: work.doi || "",
          venue: work.venue || "",
          authors: work.authors || "",
          source: "openalex",
        });
        added += 1;
      } catch (err) {
        if (/already exists/i.test(err.message)) duplicates += 1;
        else remaining.push(work);
        if (!/already exists/i.test(err.message)) setError(err.message);
      }
    }
    if (added && authorRef)
      logAutofill({
        action: "import",
        source: "OpenAlex",
        input_type: authorRef.input_type,
        input_value: authorRef.input_value,
        field: "title,year,doi,venue,authors",
        source_url: `https://openalex.org/${authorRef.id}`,
        result_count: added,
      });
    setWorks(remaining.length ? remaining : null);
    setPicked(new Set());
    setNotice(
      `Imported ${added} record${added === 1 ? "" : "s"} as unverified.` +
        (duplicates ? ` ${duplicates} already existed.` : ""),
    );
    setBusy(false);
    onImported();
  }

  const togglePick = (index) =>
    setPicked((prev) => {
      const next = new Set(prev);
      next.has(index) ? next.delete(index) : next.add(index);
      return next;
    });

  return (
    <AutofillCard
      icon="profile"
      title="Import your works by ORCID or OpenAlex ID"
      footnote="Lists works from OpenAlex. You choose which ones to import; they stay unverified."
    >
      <form className="autofill-form" onSubmit={find}>
        <label>
          ORCID or OpenAlex ID
          <input
            name="author"
            placeholder="0000-0002-1825-0097 or A5000000001"
            value={id}
            onChange={(e) => setId(e.target.value)}
            maxLength={40}
          />
        </label>
        <button disabled={busy || !valid}>
          {busy && !works ? "Searching…" : "Find works"}
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="hint" role="status">
          {notice}
        </p>
      )}
      {works && works.length > 0 && (
        <>
          <ul className="work-list">
            {works.map((work, index) => (
              <li key={index}>
                <label className="work-item">
                  <input
                    type="checkbox"
                    checked={picked.has(index)}
                    onChange={() => togglePick(index)}
                  />
                  <span>
                    <strong>{work.title}</strong>
                    <small>
                      {[work.year, work.venue, work.doi]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="work-actions">
            <span>{picked.size} selected</span>
            <button
              type="button"
              disabled={busy || !picked.size}
              onClick={importPicked}
            >
              {busy ? "Importing…" : "Import selected"}
            </button>
          </div>
        </>
      )}
    </AutofillCard>
  );
}

export function WebAssist({ defaultQuery = "", fields, onApply, runSignal = 0 }) {
  const [query, setQuery] = useState(defaultQuery);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [applied, setApplied] = useState(new Set());
  const labelOf = (key) => fields.find((f) => f.key === key)?.label || key;

  async function runSearch() {
    setBusy(true);
    setError("");
    setApplied(new Set());
    try {
      const data = await api("/autofill/web", {
        query: query.trim(),
        fields: fields.map((f) => f.key),
      });
      setResult(data);
    } catch (err) {
      setError(err.message);
      setResult(null);
    } finally {
      setBusy(false);
    }
  }

  function search(e) {
    e.preventDefault();
    runSearch();
  }

  // The AI autofill button on the profile page triggers a search.
  useEffect(() => {
    if (runSignal && query.trim().length >= 3) runSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runSignal]);

  function apply(suggestion) {
    onApply(suggestion.field, suggestion.value);
    logAutofill({
      action: "apply",
      source: "Web search (Brave) + AI",
      input_type: "name",
      input_value: query.trim(),
      field: suggestion.field,
      value: suggestion.value,
      source_url: suggestion.source_url,
      result_count: 1,
    });
    setApplied((prev) => new Set(prev).add(suggestion.field));
  }

  const unavailable = result?.webSearch === "not-configured";

  return (
    <AutofillCard
      icon="search"
      title="Search the web for my details"
      footnote="The assistant reads public search results and proposes values. Each suggestion links to its source. Nothing changes until you apply it and save."
    >
      <form className="autofill-form" onSubmit={search}>
        <label>
          Name to search
          <input
            name="query"
            placeholder="Full name and university"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={200}
          />
        </label>
        <button disabled={busy || query.trim().length < 3}>
          {busy ? "Searching…" : "Search"}
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {unavailable && (
        <p className="hint" role="status">
          Web search is not configured on this server yet. An administrator can
          add a search key; DOI and ORCID lookups keep working.
        </p>
      )}
      {result && !unavailable && result.ai === "unavailable" && (
        <p className="hint" role="status">
          The local AI model is not running, so no suggestions were produced.
          You can still read the results below.
        </p>
      )}
      {result && result.suggestions.length > 0 && (
        <div className="suggestions">
          <h4>Suggested values</h4>
          {result.suggestions.map((s) => (
            <div className="suggestion" key={s.field}>
              <div>
                <span className="suggestion-field">{labelOf(s.field)}</span>
                <strong>{s.value}</strong>
                <a href={s.source_url} target="_blank" rel="noreferrer">
                  Source: {s.source_title || s.source_url}
                </a>
              </div>
              <button
                type="button"
                className="secondary"
                disabled={applied.has(s.field)}
                onClick={() => apply(s)}
              >
                {applied.has(s.field) ? "Applied" : "Apply"}
              </button>
            </div>
          ))}
        </div>
      )}
      {result && result.results.length > 0 && (
        <details className="web-results">
          <summary>{result.results.length} web results</summary>
          <ol>
            {result.results.map((r) => (
              <li key={r.url}>
                <a href={r.url} target="_blank" rel="noreferrer">
                  {r.title || r.url}
                </a>
                {r.snippet && <p>{r.snippet}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {result && !unavailable && !result.results.length && (
        <p className="hint">No public results found for this name.</p>
      )}
    </AutofillCard>
  );
}
