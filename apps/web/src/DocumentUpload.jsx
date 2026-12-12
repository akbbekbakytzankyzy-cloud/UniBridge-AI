import { useCloudAiGranted } from "./cloudAccess.js";
import React, { useState } from "react";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";

export default function DocumentUpload({ onImported, disabled = false }) {
  const { t } = useI18n();
  const [consent, setConsent] = useState(false);
  const cloudAi = useCloudAiGranted();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  async function upload(file) {
    if (!file) return;
    setBusy(true); setError(""); setStatus(t("Reading your document…"));
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("Upload a document up to 5 MB.");
      const response = await fetch("/api/document-imports", {
        method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Document-Name": encodeURIComponent(file.name) },
        body: file, signal: AbortSignal.timeout(60000),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setStatus(t("Document saved. AI is extracting academic records…"));
      try {
        await api(`/extraction/sources/${result.id}/extract`, { cloudConsent: consent });
        setStatus(t("AI processing complete. Review the suggested records and profile values."));
      } catch (e) {
        setError(e.message);
        setStatus(t("Document saved. AI processing failed; retry from saved sources."));
      }
      await onImported?.(result, consent);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <section className="document-upload">
    <h3>{t("Upload CV or academic document")}</h3>
    <p>{t("AI reads your file and prepares academic records and profile suggestions. No copying or typing is needed.")}</p>
    {cloudAi ? <small className="muted">{t("OpenRouter is allowed in Data access.")}</small> : (
<label className="inline-check"><input type="checkbox" checked={consent} disabled={busy || disabled} onChange={(e) => setConsent(e.target.checked)} />{t("Allow OpenRouter to process this document. Otherwise the local AI is used.")}</label>
)}
    <label>{t("Choose document (PDF, DOCX, XLSX, CSV; up to 5 MB)")}<input type="file" accept=".pdf,.docx,.xlsx,.csv,.txt,.md" disabled={busy || disabled} onChange={(e) => upload(e.target.files?.[0])} /></label>
    {status && <p role="status">{status}</p>}
    {error && <p className="error" role="alert">{t(error)}</p>}
  </section>;
}
