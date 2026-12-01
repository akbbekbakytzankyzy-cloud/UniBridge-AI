import React, { useEffect, useMemo, useState } from "react";
import { api } from "./api.js";

const SOURCES = ["All sources", "Crossref", "OpenAlex", "Web search (Brave) + AI", "Manual"];

function sizeLabel(bytes) {
  if (!bytes) return "–";
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function csvCell(value) {
  let s = String(value ?? "");
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}

function downloadCsv(events) {
  const header = ["Time", "Action", "Source", "Input type", "Input", "Field", "Value", "Format", "Size (bytes)", "Results", "Status", "Source URL"];
  const rows = events.map((e) => [
    new Date(e.created_at).toISOString(),
    e.action,
    e.source,
    e.input_type,
    e.input_value,
    e.field,
    e.value,
    e.format,
    e.response_bytes,
    e.result_count,
    e.status,
    e.source_url,
  ]);
  const text = "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `autofill-history-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function AutofillHistory() {
  const [events, setEvents] = useState(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState(SOURCES[0]);

  useEffect(() => {
    api("/autofill/history")
      .then((d) => setEvents(d.events))
      .catch((e) => setError(e.message));
  }, []);

  const filtered = useMemo(() => {
    if (!events) return [];
    const q = query.trim().toLowerCase();
    return events.filter(
      (e) =>
        (source === SOURCES[0] || e.source === source) &&
        (!q ||
          [e.input_value, e.value, e.field, e.source_url, e.action]
            .join(" ")
            .toLowerCase()
            .includes(q)),
    );
  }, [events, query, source]);

  return (
    <>
      <header className="page-heading">
        <div>
          <p className="eyebrow">AUDIT LOG</p>
          <h1>Autofill history</h1>
          <p className="muted">
            Every lookup and every value you applied or imported, with its source, time, format and size.
            Nothing here changes your records by itself.
          </p>
        </div>
      </header>

      <section className="panel">
        <div className="history-toolbar">
          <label>
            Search
            <input
              type="search"
              placeholder="DOI, ORCID, value, field…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label>
            Source
            <select value={source} onChange={(e) => setSource(e.target.value)}>
              {SOURCES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="secondary"
            disabled={!filtered.length}
            onClick={() => downloadCsv(filtered)}
          >
            Download CSV
          </button>
        </div>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!events && !error && <p className="muted">Loading history…</p>}
        {events && !events.length && (
          <div className="empty-state">
            <h3>No autofill activity yet</h3>
            <p>Lookups and applied values appear here after you use Fill from a DOI, Find works, or Autofill with AI.</p>
          </div>
        )}
        {events && events.length > 0 && (
          <div className="table-scroll">
            <table className="history-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Action</th>
                  <th>Source</th>
                  <th>Input</th>
                  <th>Field / value</th>
                  <th>Format</th>
                  <th>Size</th>
                  <th>Results</th>
                  <th>Status</th>
                  <th>Source link</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((e) => (
                  <tr key={e.id}>
                    <td className="nowrap">{new Date(e.created_at).toLocaleString()}</td>
                    <td>
                      <span className={"tag " + e.action}>{e.action}</span>
                    </td>
                    <td>{e.source}</td>
                    <td>
                      <small className="muted">{e.input_type}</small>
                      <div className="mono">{e.input_value || "–"}</div>
                    </td>
                    <td>
                      {e.field ? (
                        <>
                          <div className="mono">{e.field}</div>
                          {e.value && <small className="value-text">{e.value}</small>}
                        </>
                      ) : (
                        "–"
                      )}
                    </td>
                    <td className="mono">{e.format || "–"}</td>
                    <td className="nowrap">{sizeLabel(e.response_bytes)}</td>
                    <td>{e.result_count}</td>
                    <td>
                      <span className={"tag " + (e.status === "ok" ? "ok" : "warn")}>{e.status.replace("_", " ")}</span>
                    </td>
                    <td>
                      {e.source_url ? (
                        <a href={e.source_url} target="_blank" rel="noreferrer">
                          Open
                        </a>
                      ) : (
                        "–"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filtered.length && <p className="muted">No entries match these filters.</p>}
          </div>
        )}
      </section>
    </>
  );
}
