import React, { useState } from "react";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";

export default function PublicationResources({ publication }) {
  const { t } = useI18n();
  const [items, setItems] = useState([]);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const base = `/faculty/publications/${publication.id}/resources`;
  const load = async () => setItems((await api(base)).resources);
  async function save(action) {
    setBusy(true); setError(""); setNotice("");
    try { await action(); await load(); setNotice(t("Publication document saved.")); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <details className="publication-resources" onToggle={(e) => { if (e.currentTarget.open) load().catch((err) => setError(err.message)); }}>
    <summary>{t("Full text and PDF")}</summary>
    {publication.source_url && <p><a href={publication.source_url} target="_blank" rel="noopener noreferrer">{t("Original publication source")}</a></p>}
    {items.map((item) => <p key={item.id}><a href={item.kind === "pdf" ? `/api${base}/${item.id}/download` : item.url} target="_blank" rel="noopener noreferrer">{t(item.kind === "pdf" ? "Download attached PDF" : "Open attached full text")}</a></p>)}
    <form onSubmit={(e) => { e.preventDefault(); save(() => api(base + "/link", { url })); }}>
      <label>{t("Public full-text link")}<input type="url" required value={url} disabled={busy} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></label>
      <button disabled={busy}>{t("Attach link")}</button>
    </form>
    <label>{t("Attach PDF (up to 5 MB)")}<input type="file" accept=".pdf,application/pdf" disabled={busy} onChange={(e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      save(async () => {
        if (file.size > 5 * 1024 * 1024) throw new Error(t("Choose a PDF file up to 5 MB."));
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 60000);
        try {
          const response = await fetch(`/api${base}/pdf`, { method: "POST", headers: { "Content-Type": "application/pdf" }, body: file, signal: controller.signal });
          if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || t("Could not upload the PDF."));
        } finally { clearTimeout(timer); }
      });
    }} /></label>
    <p className="muted">{t("Only you can download your attached PDF. An existing attachment of the same type is replaced.")}</p>
    {error && <p className="error" role="alert">{t(error)}</p>}
    {notice && <p role="status">{notice}</p>}
  </details>;
}
