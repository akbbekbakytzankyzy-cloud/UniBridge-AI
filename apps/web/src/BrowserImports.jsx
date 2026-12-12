import { useCloudAiGranted } from "./cloudAccess.js";
import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { invoke } from "@tauri-apps/api/core";
import DuImportReview from "./DuImportReview.jsx";
import DocumentUpload from "./DocumentUpload.jsx";
import { useI18n } from "./i18n.jsx";

const SOURCES = [
  { name: "Digital University", url: "https://du.astanait.edu.kz/", type: "University" },
  { name: "AITU LMS", url: "https://lms.astanait.edu.kz/", type: "University" },
  { name: "MyDU", url: "https://my-du.astanait.edu.kz/", type: "University" },
  { name: "ORCID", url: "https://orcid.org/", type: "Research" },
  { name: "ResearchGate", url: "https://www.researchgate.net/", type: "Research" },
  { name: "LinkedIn", url: "https://www.linkedin.com/", type: "Professional" },
  { name: "Scopus", url: "https://www.scopus.com/", type: "Research" },
];
const supportedHosts = new Set(SOURCES.flatMap((source) => {
  const host = new URL(source.url).hostname;
  return host.startsWith("www.") ? [host, host.slice(4)] : [host];
}));
const normalizedHost = (host) => host.replace(/^www\./, "");

function Source({ item, refresh, onDraftsChanged }) {
  const { t } = useI18n();
  const [consent, setConsent] = useState(false);
  const cloudAi = useCloudAiGranted();
  const [question, setQuestion] = useState(
    "Summarise my education, publications and achievements from this source. Cite [S1].",
  );
  const [answer, setAnswer] = useState("");
  const [fullText, setFullText] = useState(null);
  const loadFullText = async (e) => {
    if (!e.currentTarget.open || fullText !== null) return;
    try {
      setFullText((await api(`/browser-imports/${item.id}`)).import.content);
    } catch (err) {
      setFullText(t("Could not load the text: ") + err.message);
    }
  };
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function act(action) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  // A full DU profile gets its own structured review instead of raw text.
  if (item.kind === "du-profile")
    return (
      <article className="panel">
        <span className="tag">{t("DU profile")}</span>{" "}
        <a href={item.source_url} target="_blank" rel="noopener noreferrer">
          {item.source_url}
        </a>
        <p className="muted">
          {item.status === "accepted"
            ? t("Added to your profile")
            : t("Waiting for your review")}{" "}
          · {new Date(item.created_at).toLocaleString()}
        </p>
        <DuImportReview importId={item.id} onApplied={refresh} />
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            act(async () => {
              await api(`/browser-imports/${item.id}`, undefined, "DELETE");
              await refresh();
            })
          }
        >
          {t("Delete this DU snapshot")}
        </button>
        {error && <p className="error">{error}</p>}
      </article>
    );
  return (
    <article className="panel">
      {item.origin === "onedrive" && <span className="tag">OneDrive</span>}{" "}
      <a href={item.source_url} target="_blank" rel="noopener noreferrer">
        {item.title || item.source_url}
      </a>
      <p>
        {item.status === "accepted"
          ? t("Accepted snapshot")
          : t("Pending your review")}{" "}
        · {new Date(item.created_at).toLocaleString()}
      </p>
      <details onToggle={loadFullText}>
        <summary>{t("Review imported text")}</summary>
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {fullText ?? t("Loading…")}
        </pre>
      </details>
      {item.status === "pending" && (
        <button
          disabled={busy}
          onClick={() =>
            act(async () => {
              await api(`/browser-imports/${item.id}/accept`, {});
              await refresh();
            })
          }
        >
          {t("Accept this snapshot")}
        </button>
      )}{" "}
      <button
        disabled={busy}
        onClick={() =>
          act(async () => {
            await api(`/browser-imports/${item.id}`, undefined, "DELETE");
            await refresh();
          })
        }
      >
        {t("Delete snapshot")}
      </button>
      {item.status === "accepted" && (
        <ExtractButton item={item} act={act} busy={busy} onDraftsChanged={onDraftsChanged} />
      )}
      {item.status === "accepted" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            act(async () => {
              const result = await api("/ai/chat", {
                sourceId: item.id,
                cloudConsent: consent,
                messages: [{ role: "user", content: question }],
              });
              setAnswer(result.message.content);
            });
          }}
        >
          <label>
            {t("Question about this source")}
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={8000}
              required
              disabled={busy}
            />
          </label>
          {cloudAi ? <small className="muted">{t("OpenRouter is allowed in Data access.")}</small> : (
<label>
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              disabled={busy}
            />{" "}
            {t("Allow sending this saved snapshot (up to 14,000 characters) and my question to OpenRouter. Without this, the assistant uses the local model on the server.")}
          </label>
)}
          <button disabled={busy || !question.trim()}>{t("Ask AI about this source")}</button>
          <p>
            {t("Answers use this saved snapshot, not live account data. Accepting a snapshot does not automatically fill your profile.")}
          </p>
        </form>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {answer && <p style={{ whiteSpace: "pre-wrap" }}>{answer}</p>}
    </article>
  );
}
export default function BrowserImports({ onDraftsChanged }) {
  const { t } = useI18n();
  const [items, setItems] = useState([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [customSources, setCustomSources] = useState([]);
  const [customUrl, setCustomUrl] = useState("");
  const [customLabel, setCustomLabel] = useState("");
  const [desktop] = useState(() => Boolean(window.__TAURI_INTERNALS__));
  const [pageUrl, setPageUrl] = useState("");
  const [pasteSource, setPasteSource] = useState("du");
  const [pasteUrl, setPasteUrl] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [pasteNotice, setPasteNotice] = useState("");
  const [notice, setNotice] = useState("");
  const load = async () => setItems((await api("/browser-imports")).imports);
  const loadSources = async () => setCustomSources((await api("/source-links")).sources);
  useEffect(() => {
    load().catch((e) => setError(e.message));
    loadSources().catch((e) => setError(e.message));
  }, []);
  async function run(action) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function connect(url) {
    await run(async () => {
      const { code } = await api("/browser-imports/code", { sourceUrl: url });
      await invoke("open_university_browser", { url, code });
    });
  }
  function savePaste(e) {
    e.preventDefault();
    setPasteNotice("");
    run(async () => {
      await api("/browser-imports/paste", {
        source: pasteSource,
        sourceUrl: pasteSource === "other" ? pasteUrl.trim() : undefined,
        content: pasteText.trim(),
      });
      setPasteText("");
      setPasteNotice(t("Saved for review. Accept it below, then confirm the records you want."));
      await load();
    });
  }
  function addSource(e) {
    e.preventDefault();
    run(async () => {
      await api("/source-links", { url: customUrl.trim(), label: customLabel.trim() || undefined });
      setCustomUrl("");
      setCustomLabel("");
      await loadSources();
      setPasteUrl(customUrl.trim());
      setNotice(t("Source saved. Account authorization or a document import is still required."));
    });
  }
  function removeSource(hostname) {
    if (!window.confirm(t("Remove this attached website? Existing imported snapshots remain in your account."))) return;
    run(async () => {
      await api(`/source-links/${encodeURIComponent(hostname)}`, undefined, "DELETE");
      await loadSources();
    });
  }
  function openPage(e) {
    e.preventDefault();
    setError("");
    let url;
    try {
      url = new URL(pageUrl.trim());
    } catch {
      setError(t("Enter a complete HTTPS page URL."));
      return;
    }
    if (url.protocol !== "https:" || !new Set([...supportedHosts, ...customSources.map((source) => source.hostname)]).has(url.hostname) || url.port || url.username || url.password) {
      setError(t("This source is not supported for page import yet. Choose one of the listed services."));
      return;
    }
    connect(url.href);
  }
  async function importFile(file, input) {
    if (!file) return;
    await run(async () => {
      if (file.size > 1024 * 1024) throw new Error("Import file is too large");
      await api("/browser-imports/file", JSON.parse(await file.text()));
      await load();
      setNotice(t("Import saved. Review the text below and accept it before extracting records or autofilling your profile."));
      input.value = "";
    });
  }
  return (
    <section className="panel link-attachment-section">
      <DocumentUpload disabled={busy} onImported={async () => { await load(); onDraftsChanged?.(); }} />
      {notice && <p className="notice" role="status">{notice}</p>}
      <details><summary>{t("Import a browser extension snapshot")}</summary>
        <label>{t("Snapshot JSON file")}<input type="file" accept=".json,application/json" disabled={busy} onChange={(e) => importFile(e.target.files?.[0], e.target)} /></label>
      </details>
      <div className="link-attachment-section-head"><div>
        <span className="eyebrow">{t("ACADEMIC AND PROFESSIONAL")}</span>
        <h2>{t("Import pages from your sources")}</h2>
      </div><span className="tag neutral">{t("Review required")}</span></div>
      <p>
        {t("In the desktop app, open a source and sign in on its own website. On the profile or publication page, choose “Import this page to UniBridgeAI”. The saved page waits for your review; it does not automatically change your profile.")}
      </p>
      {!desktop && (
        <p role="status" className="link-attachment-web-note">
          {t("The built-in browser is available in the installed Windows/macOS desktop app. This web preview cannot inspect other tabs.")}
        </p>
      )}
      <form className="link-attachment-specific" onSubmit={addSource}>
        <h3>{t("Attach another website")}</h3>
        <p className="muted">{t("Save a public HTTPS website and choose its pages to import in the updated desktop app. This does not connect an account or search the site automatically.")}</p>
        <div className="link-attachment-custom-inputs">
          <input type="text" aria-label={t("Source name")} placeholder={t("Source name")} value={customLabel} maxLength={80} onChange={(e) => setCustomLabel(e.target.value)} disabled={busy} />
          <input type="url" aria-label={t("Source HTTPS URL")} placeholder="https://example.org/profile" value={customUrl} maxLength={2048} onChange={(e) => setCustomUrl(e.target.value)} required disabled={busy} />
          <button type="submit" disabled={busy}>{t("Attach website")}</button>
        </div>
        <small className="muted">{t("Only public HTTPS domains are accepted. Sign in on the source site itself; never enter its password here. Removing a source stops new imports but keeps snapshots you already confirmed.")}</small>
      </form>
      <div className="link-attachment-source-grid">
        {[...SOURCES, ...customSources.map((entry) => ({ name: entry.label, url: entry.source_url, type: "Custom", customHost: entry.hostname }))].map((source) => {
          const host = new URL(source.url).hostname;
          const count = items.filter((item) => {
            try { return normalizedHost(new URL(item.source_url).hostname) === normalizedHost(host); }
            catch { return false; }
          }).length;
          return <article className="link-attachment-source" key={source.url}>
            <div className="link-attachment-source-top"><strong>{source.name}</strong><span>{t(source.type)}</span></div>
            <p className="muted">{count ? `${count} ${t(count === 1 ? "saved page" : "saved pages")}` : t("No pages imported")}</p>
            {desktop ? <button type="button" className="secondary" disabled={busy} onClick={() => connect(source.url)}>{t("Open in desktop app")}</button>
              : <a href={source.url} target="_blank" rel="noopener noreferrer">{t("Open official website")}</a>}
            {source.customHost && <button type="button" className="link-button" disabled={busy} onClick={() => removeSource(source.customHost)}>{t("Remove source")}</button>}
          </article>;
        })}
      </div>
      {desktop && <form className="link-attachment-specific" onSubmit={openPage}>
        <label htmlFor="specific-source-page">{t("Open a specific profile or publication page")}</label>
        <div><input id="specific-source-page" type="url" value={pageUrl} onChange={(e) => setPageUrl(e.target.value)} placeholder="https://orcid.org/..." required disabled={busy} />
        <button type="submit" disabled={busy}>{t("Open page")}</button></div>
        <small className="muted">{t("Use one of the listed services or a website you attached above. Do not paste a sign-in link or password.")}</small>
      </form>}
      <section className="panel link-attachment-specific paste-import">
        <h3>{t("Paste text from a page")}</h3>
        <p className="muted">{t("Open the official page yourself, select its text (Ctrl+A, then Ctrl+C) and paste it here. Nothing is saved to your records until you accept and confirm it.")}</p>
        <form onSubmit={savePaste}>
          <label>{t("Source")}
            <select value={pasteSource} onChange={(e) => setPasteSource(e.target.value)}>
              <option value="du">{t("Digital University")}</option>
              <option value="lms">AITU LMS</option>
              <option value="mydu">MyDU</option>
              <option value="other">{t("Other attached website")}</option>
            </select>
          </label>
          {pasteSource === "other" && (
            <label>{t("Website address")}
              <input value={pasteUrl} onChange={(e) => setPasteUrl(e.target.value)} placeholder="https://example.org/profile" maxLength={2000} />
            </label>
          )}
          <label>{t("Page text")}
            <textarea rows={6} value={pasteText} onChange={(e) => setPasteText(e.target.value)} maxLength={300000} />
          </label>
          <button disabled={busy || pasteText.trim().length < 20 || (pasteSource === "other" && !pasteUrl.trim())}>{t("Save for review")}</button>
        </form>
        {pasteNotice && <p role="status" className="hint">{pasteNotice}</p>}
      </section>
      <div className="link-attachment-section-head link-attachment-imported-head"><h3>{t("Saved page snapshots")}</h3><button type="button" className="secondary" disabled={busy} onClick={() => run(load)}>{t("Refresh imports")}</button></div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!items.length && <p>{t("No snapshots imported yet.")}</p>}
      {items.map((item) => (
        <Source key={item.id} item={item} refresh={load} onDraftsChanged={onDraftsChanged} />
      ))}
    </section>
  );
}

function ExtractButton({ item, act, busy, onDraftsChanged }) {
  const { t } = useI18n();
  const [cloudConsent, setCloudConsent] = useState(false);
  const cloudAi = useCloudAiGranted();
  const [result, setResult] = useState("");
  return (
    <div>
      {cloudAi ? <small className="muted">{t("OpenRouter is allowed in Data access.")}</small> : (
<label>
        <input
          type="checkbox"
          checked={cloudConsent}
          onChange={(e) => setCloudConsent(e.target.checked)}
          disabled={busy}
        />{" "}
        {t("I agree to send this page text to OpenRouter.")}
      </label>
)}
      <br />
      <small className="muted">{t("Without this, the local model on the server reads the page.")}</small>
      <br />
      <button
        disabled={busy}
        onClick={() =>
          act(async () => {
            const r = await api(`/extraction/sources/${item.id}/extract`, {
              cloudConsent,
            });
            setResult(
              `${r.drafts} ${t("draft record(s) created. Review them in \"Drafts to confirm\" below.")}`,
            );
            onDraftsChanged?.();
          })
        }
      >
        {t("Read records from this page")}
      </button>
      {result && <p role="status">{result}</p>}
    </div>
  );
}

export function DraftsToConfirm() {
  const { t } = useI18n();
  const [drafts, setDrafts] = useState([]);
  const [error, setError] = useState("");
  const load = () =>
    api("/extraction/drafts")
      .then((d) => setDrafts(d.drafts))
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);
  const decide = async (id, action) => {
    try {
      await api(`/extraction/drafts/${id}/${action}`, {});
      await load();
    } catch (e) {
      setError(e.message);
    }
  };
  return (
    <section className="panel">
      <h2>{t("Drafts to confirm")}</h2>
      <p className="muted">
        {t("Nothing here is saved to your records until you confirm it.")}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {drafts.map((d) => (
        <article className="panel" key={d.id}>
          <span className="tag">
            {d.record_type} · {t("from")} {d.model}
          </span>
          <h3>{d.data.title}</h3>
          <ul>
            {Object.entries(d.data)
              .filter(([k]) => k !== "title")
              .map(([k, v]) => (
                <li key={k}>
                  {k}: {String(v)}
                </li>
              ))}
          </ul>
          {d.missing_fields.length > 0 && (
            <p>{t("Not found on the page: ")} {d.missing_fields.join(", ")}</p>
          )}
          {d.warnings.map((w) => (
            <p key={w} className="error">
              {w}
            </p>
          ))}
          <button onClick={() => decide(d.id, "confirm")}>{t("Confirm")}</button>{" "}
          <button className="secondary" onClick={() => decide(d.id, "reject")}>
            {t("Reject")}
          </button>
        </article>
      ))}
      {!drafts.length && <p className="empty">{t("No drafts waiting.")}</p>}
    </section>
  );
}
