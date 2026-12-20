import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { LanguageSelect, useI18n } from "./i18n.jsx";

export default function ConnectExtension({ user }) {
  const { t, language } = useI18n();
  const [identity, setIdentity] = useState(null);
  const [status, setStatus] = useState("");
  const teacher = user.role === "teacher";
  useEffect(() => {
    if (teacher) api("/browser-assistant/identity").then(setIdentity).catch(() => setStatus("error"));
    const finish = event => setStatus(event.detail === true ? "done" : "error");
    document.addEventListener("ub-connected", finish);
    return () => document.removeEventListener("ub-connected", finish);
  }, [teacher]);
  useEffect(() => {
    if (status !== "waiting") return;
    const timeout = setTimeout(() => setStatus("error"), 15000);
    return () => clearTimeout(timeout);
  }, [status]);
  function approve(search) {
    setStatus("waiting");
    document.dispatchEvent(new CustomEvent("ub-approve", {
      detail: JSON.stringify({ account: user.id, search, language }),
    }));
  }
  async function switchAccount() {
    setStatus("waiting");
    try {
      await api("/auth/logout", {});
      document.dispatchEvent(new Event("ub-logout"));
      window.location.reload();
    } catch { setStatus("error"); }
  }
  const primary = identity?.queries[0];
  return (
    <main className="extension-approval">
      <section className="panel">
        <LanguageSelect />
        <span className="eyebrow">UNIBRIDGE AI</span>
        <h1>{t("Connect browser extension")}</h1>
        <strong>{identity?.name || user.name}</strong>
        <p>{user.email}</p>
        {!teacher ? <p>{t("Sign in with a faculty account to access publications.")}</p>
          : status === "done" ? <p role="status">{t("Connected. Return to the university form.")}</p>
          : <>
            <p>{t("The extension can read your academic name, research IDs and publications until you sign out or this session expires.")}</p>
            {primary && <p>{t("Search enables public discovery in Data access and sends this search to OpenAlex once. You choose which work to use.")} <b>{primary.value}</b></p>}
            {status === "error" && <p role="alert">{t("Reopen the extension and start sign-in again.")}</p>}
            {identity && <div className="approval-actions">
              {primary && <button disabled={status === "waiting"} onClick={() => approve(true)}>{t("Connect and find papers")}</button>}
              <button className={primary ? "secondary" : ""} disabled={status === "waiting"} onClick={() => approve(false)}>{t("Use saved publications only")}</button>
            </div>}
          </>}
        <button type="button" className="link-button" disabled={status === "waiting"} onClick={switchAccount}>
          {t("Sign in with a different account")}
        </button>
        <a href="/" onClick={event => {
          event.preventDefault();
          window.history.replaceState({}, "", "/");
          window.location.reload();
        }}>{t("Back to UniBridge")}</a>
      </section>
    </main>
  );
}
