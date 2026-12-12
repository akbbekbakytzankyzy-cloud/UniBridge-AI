import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";
import DocumentUpload from "./DocumentUpload.jsx";
import { DraftsToConfirm } from "./BrowserImports.jsx";

// "Auto-fill with AI": the owner picks the sources and whether cloud AI may read
// them; the server picks the model. The owner reviews the suggestions and ticks what to fill.
// Nothing is saved until "Fill selected fields".
export default function AutofillButton({ profile, dirty, onApplied, setNotice }) {
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  return (
    <>
      <button type="button" disabled={dirty} onClick={() => setOpen(true)}>
        {t("Auto-fill with AI")}
      </button>
      {dirty && <p className="muted">{t("Save your profile changes before using AI autofill.")}</p>}
      {open && (
        <AutofillDialog
          profile={profile}
          onClose={() => {
            setOpen(false);
            api("/faculty/profile").then((r) => onApplied(r.profile)).catch((e) => setNotice(e.message));
          }}
          onApplied={(next, message) => {
            onApplied(next);
            setNotice(message);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function AutofillDialog({ profile, onClose, onApplied }) {
  const { t } = useI18n();
  const [options, setOptions] = useState(null);
  const [chosen, setChosen] = useState(new Set());
  const [consent, setConsent] = useState(false);
  const [items, setItems] = useState([]);
  const [picked, setPicked] = useState({});
  const [used, setUsed] = useState(null);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draftRevision, setDraftRevision] = useState(0);
  const [sourceText, setSourceText] = useState("");

  useEffect(() => {
    api("/autofill/options")
      .then((o) => {
        setOptions(o);
        setChosen(new Set(o.sources.map((s) => s.key)));
        setConsent(Boolean(o.cloud?.savedGrant));
      })
      .catch((e) => setError(e.message));
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const cloudOffered = Boolean(options?.cloud.available);
  const toggle = (key) =>
    setChosen((current) => {
      const next = new Set(current);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });

  async function findValues(sourceKeys = [...chosen], cloudConsent = cloudOffered && consent) {
    setBusy(true);
    setError("");
    setInfo("");
    setItems([]);
    try {
      const r = await api("/autofill/profile/suggest", {
        sources: sourceKeys,
        cloudConsent,
        sourceText: sourceText.trim(),
      });
      setItems(r.suggestions || []);
      setPicked(Object.fromEntries((r.suggestions || []).map((s) => [s.field, true])));
      setUsed({ provider: r.provider, model: r.model });
      setInfo(
        (r.suggestions || []).length
          ? t("Every suggestion shows its source. Untick anything you do not want.")
          : t(r.note || "No suggestions found in the chosen sources."),
      );
    } catch (e) {
      setError(
        e.status === 503
          ? t("The AI model did not answer. Ask the administrator to check Ollama or OpenRouter on the server.")
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }

  async function fill() {
    const values = Object.fromEntries(items.filter((s) => picked[s.field]).map((s) => [s.field, s.value]));
    if (!Object.keys(values).length) return;
    setBusy(true);
    setError("");
    try {
      const current = await api("/faculty/profile");
      const r = await api("/autofill/profile/apply", {
        revision: current.profile.revision,
        values,
        provider: used.provider,
        model: used.model,
      });
      if (!r.applied.length) {
        setInfo(t("These fields are already filled. Refresh the profile to review the latest values."));
        return;
      }
      onApplied(
        { ...current.profile, revision: r.revision, details: r.details },
        `${t("Filled")} ${r.applied.length} ${t("field(s) and saved your profile.")}`,
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <section
        className="modal autofill"
        role="dialog"
        aria-modal="true"
        aria-labelledby="autofill-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-head">
          <h2 id="autofill-title">{t("Auto-fill with AI")}</h2>
          <button type="button" className="icon-btn" aria-label={t("Close")} onClick={onClose}>
            ×
          </button>
        </header>
        <p className="muted">
          {t("Fills only empty fields from the sources you choose. Review the suggestions before applying them; selected values are saved immediately.")}
        </p>
        {!options && !error && <p>{t("Loading sources…")}</p>}
        {options && (
          <>
            <fieldset className="autofill-sources">
              <legend>{t("Sources")}</legend>
              {options.sources.length === 0 && (
                <p className="empty">{t("No accepted imports or confirmed records yet.")}</p>
              )}
              {options.sources.map((s) => (
                <label key={s.key} className="inline-check">
                  <input
                    type="checkbox"
                    checked={chosen.has(s.key)}
                    disabled={busy}
                    onChange={() => toggle(s.key)}
                  />{" "}
                  {s.label.startsWith("Imported: ") ? `${t("Imported:")} ${s.label.slice(10)}` : t(s.label)} <small className="muted">({s.count})</small>
                </label>
              ))}
            </fieldset>
            <DocumentUpload disabled={busy} onImported={async (_file, documentConsent) => {
              setDraftRevision((value) => value + 1);
              const next = await api("/autofill/options");
              setOptions(next);
              const keys = next.sources.map((source) => source.key);
              setChosen(new Set(keys));
              setConsent(documentConsent);
              await findValues(keys, documentConsent);
            }} />
            <label>
              {t("Academic profile text")}
              <textarea rows={6} maxLength={12000} value={sourceText} disabled={busy}
                onChange={(e) => setSourceText(e.target.value)} />
            </label>
            <p className="muted">
              {t("Paste text from your academic profile or CV here. No desktop app is needed. Include only information you want to use; do not paste passwords or private HR data.")}
            </p>
            <p className="muted scope-note">
              {t("Autofill fills only empty profile fields: name, department, position, degree, ORCID and OpenAlex ID. Publications, projects and certificates are not created here; add them through Link attachment, Paste text from a page.")}
            </p>
            {!chosen.size && !sourceText.trim() && (
              <p role="status">{t("Paste academic text above or accept an imported page in Link attachment to enable autofill.")}</p>
            )}
            {cloudOffered && (options?.cloud?.savedGrant ? <small className="muted">{t("OpenRouter is allowed in Data access.")}</small> : (
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={consent}
                  disabled={busy}
                  onChange={(e) => setConsent(e.target.checked)}
                />{" "}
                {t("Send the selected sources to OpenRouter for this request.")}
              </label>
            ))}
            <small className="muted">
              {cloudOffered
                ? t("Without this, the local model on the server does the work.")
                : t("Cloud AI is not configured on the server, so the local model does the work.")}
            </small>
            <button
              type="button"
              disabled={busy || (!chosen.size && !sourceText.trim())}
              onClick={() => findValues()}
            >
              {t(busy && !items.length ? "Working…" : "Find values")}
            </button>
          </>
        )}
        {error && (
          <p role="alert" className="error">
            {t(error)}
          </p>
        )}
        {info && <p role="status">{info}</p>}
        {used && items.length > 0 && (
          <p className="muted">
            {t("Suggested by")} {t(used.provider === "cloud" ? "cloud" : "local")} {t("model")} {used.model}
          </p>
        )}
        {items.map((s) => (
          <label key={s.field} className="suggestion">
            <input
              type="checkbox"
              checked={!!picked[s.field]}
              disabled={busy}
              onChange={(e) => setPicked((p) => ({ ...p, [s.field]: e.target.checked }))}
            />
            <span>
              <strong>{t(s.field)}</strong>: {s.value}
              <small className="muted"> · {t("source")} {s.source}: {s.reason}</small>
            </span>
          </label>
        ))}
        {items.length > 0 && (
          <button type="button" disabled={busy} onClick={fill}>
            {t("Fill selected fields")}
          </button>
        )}
        <DraftsToConfirm key={draftRevision} />
      </section>
    </div>
  , document.body);
}
