import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import BrowserImports, { DraftsToConfirm } from "./BrowserImports.jsx";
import FieldMapping from "./FieldMapping.jsx";
import OneDriveSync from "./OneDriveSync.jsx";
import M365Connect from "./M365Connect.jsx";
import ImportHistory from "./ImportHistory.jsx";
import { useI18n } from "./i18n.jsx";

export default function UniversityAccounts() {
  const { t } = useI18n();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [imports, setImports] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [draftsRefresh, setDraftsRefresh] = useState(0);
  const load = () => api("/university-accounts").then(setData);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  async function update(id, loginHint) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(
        `/university-accounts/${id}`,
        loginHint === null ? undefined : { loginHint },
        loginHint === null ? "DELETE" : "PUT",
      );
      await load();
      setNotice(
        loginHint === null
          ? "Saved account removed."
          : "Username saved for reference. Page import remains manual.",
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="link-attachment">
      <header className="link-attachment-hero panel">
        <span className="eyebrow">{t("YOUR DATA SOURCES")}</span>
        <h1>{t("Link attachment")}</h1>
        <p>{t("Bring your academic and work information together. Choose a source, import a page or file, then review its content and any AI suggestions before accepting them.")}</p>
      </header>
      <section className="link-attachment-steps" aria-label={t("How source attachment works")}>
        <div><strong>01</strong><span>{t("Choose a source")}</span></div>
        <div><strong>02</strong><span>{t("Import a page or connect OneDrive")}</span></div>
        <div><strong>03</strong><span>{t("Review and confirm suggested records")}</span></div>
      </section>
      <section className="panel link-attachment-section">
        <div className="link-attachment-section-head">
          <div>
            <span className="eyebrow">{t("UNIVERSITY ACCOUNTS")}</span>
            <h2>{t("Remember your university usernames")}</h2>
          </div>
          <span className="tag neutral">{t("Manual import")}</span>
        </div>
        <p>{t("Save a username for reference across your devices. This is not a live DU, LMS or MyDU connection; sign in on the official site yourself and import the page in the desktop app. Never enter a university password here.")}</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{t(notice)}</p>}
      {!data && !error && <p>{t("Loading accounts…")}</p>}
      <div className="link-attachment-accounts">{data?.providers.map((p) => {
        const account = data.accounts.find((a) => a.provider === p.id);
        return (
          <form
            key={`${p.id}:${account?.updated_at || "new"}`}
            className="link-attachment-account"
            onSubmit={(e) => {
              e.preventDefault();
              update(p.id, new FormData(e.currentTarget).get("loginHint"));
            }}
          >
            <h2>{p.name}</h2>
            <p className="muted">
              {account
                ? t("Username saved · manual import")
                : t("No username saved")}
            </p>
            <label>
              {t("University email or username")}
              <input
                name="loginHint"
                autoComplete="off"
                defaultValue={account?.login_hint || ""}
                maxLength={254}
                required
                disabled={busy}
              />
            </label>
            <div className="link-attachment-actions"><button disabled={busy} type="submit">
              {t("Save username")}
            </button>{" "}
            {account && (
              <button
                className="secondary"
                disabled={busy}
                type="button"
                onClick={() => update(p.id, null)}
              >
                {t("Remove")}
              </button>
            )}{" "}
            <a href={p.url} target="_blank" rel="noopener noreferrer">
              {t("Open ")}{p.name}
            </a>
            </div>
          </form>
        );
      })}</div>
      </section>
      <OneDriveSync onSynced={() => setImports((n) => n + 1)} />
      <M365Connect />
      <BrowserImports key={imports} onDraftsChanged={() => setDraftsRefresh((n) => n + 1)} />
      <DraftsToConfirm key={draftsRefresh} />
      <FieldMapping />
      <section className="link-attachment-history">
        <button type="button" className="secondary" aria-expanded={historyOpen} onClick={() => setHistoryOpen((open) => !open)}>{t("Detailed import history")}</button>
        {historyOpen && <ImportHistory key={`history-${imports}`} />}
      </section>
    </div>
  );
}
