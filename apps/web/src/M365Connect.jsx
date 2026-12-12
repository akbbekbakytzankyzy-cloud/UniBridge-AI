import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";

// Link attachment: one Microsoft 365 sign-in for Outlook mail and Teams chats.
// Microsoft returns the browser to /?m365=<result>.
const results = {
  connected: "Microsoft 365 connected.",
  denied: "Microsoft sign-in was cancelled.",
  error: "Microsoft sign-in did not complete. Try again.",
};

export default function M365Connect() {
  const { t } = useI18n();
  const [status, setStatus] = useState(null),
    [messages, setMessages] = useState(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);

  const load = () =>
    api("/m365/status")
      .then(setStatus)
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
    const params = new URLSearchParams(window.location.search);
    const result = params.get("m365");
    if (result) {
      (result === "connected" ? setNotice : setError)(t(results[result] || results.error));
      params.delete("m365");
      const rest = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    }
  }, []);

  async function run(action) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (status && !status.configured)
    return (
      <section className="panel m365-connect">
        <h2>{t("Outlook and Teams")}</h2>
        <p className="muted">{t("Microsoft 365 is not configured on this server yet.")}</p>
      </section>
    );

  const connected = Boolean(status?.connected);
  const services = status?.connection?.services || [];

  return (
    <section className="panel m365-connect">
      <h2>{t("Outlook and Teams")}</h2>
      <p className="muted">
        {t("Sign in with your university Microsoft account. The portal reads your mail and chats only to show what needs attention today.")}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {!connected && (
        <button
          type="button"
          disabled={busy || !status}
          onClick={() =>
            run(async () => {
              const { url } = await api("/m365/connect", { services: ["mail", "chat"] });
              window.location.assign(url);
            })
          }
        >
          {t("Sign in to Outlook and Teams")}
        </button>
      )}
      {connected && (
        <>
          <p>
            <strong>{status.connection.account_name}</strong>{" "}
            <span className="muted">
              {services.includes("mail") ? t("Outlook mail") : ""}
              {services.includes("mail") && services.includes("chat") ? " · " : ""}
              {services.includes("chat") ? t("Teams chats") : ""}
            </span>
          </p>
          {status.connection.last_error && <p className="error">{status.connection.last_error}</p>}
          <div className="m365-actions">
            {services.includes("mail") && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => run(async () => setMessages((await api("/m365/mail")).messages))}
              >
                {t("Show latest emails")}
              </button>
            )}
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api("/m365", undefined, "DELETE");
                  setMessages(null);
                  await load();
                })
              }
            >
              {t("Disconnect")}
            </button>
          </div>
          {messages && (
            <ul className="m365-mail">
              {messages.length === 0 && <li className="muted">{t("No emails found.")}</li>}
              {messages.map((m, i) => (
                <li key={i} className={m.isRead ? "" : "is-unread"}>
                  <strong>{m.subject || t("(no subject)")}</strong>
                  <span className="muted">
                    {m.from} · {new Date(m.received).toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
