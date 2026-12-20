import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api.js";
import { Icon } from "./icons.jsx";
import { useToast } from "./ui.jsx";
import { useI18n } from "./i18n.jsx";
import { extensionDownload } from "./extension-download.js";

// Everything here runs only after the user allows it. Access can be changed at any time.
export const ACCESS_LABELS = {
  agent_discovery: {
    title: "Let the assistant check my ORCID for new publications every night",
    text: "Once a day it asks OpenAlex only for works linked to my ORCID iD. Your name is not sent. It only suggests works in Publications; you add each one yourself.",
  },
  cloud_ai: {
    title: "Use OpenRouter for my academic AI tasks",
    text: "One permission for autofill, page and document imports, field mapping and the assistant. You are not asked again while it is on. Personal contact and HR details stay on the local model. Turning it off also withdraws the older OpenRouter grants below.",
  },
  mail_metadata: {
    title: "See my emails",
    text: "Sender, subject and time of the emails for the day you choose.",
  },
  mail_content: {
    title: "Read the content of my emails",
    text: "The body text, so tasks can describe what to do.",
  },
  ai_assistant: {
    title: "Let the AI assistant write the list",
    text: "Sends the emails above to the local AI model on this server. Without it, one task is made per email.",
  },
  orcid_updates: {
    title: "Track my ORCID updates",
    text: "Reads the public works in my ORCID record to suggest new publications for the What's new banner.",
  },
  scholarly_discovery: {
    title: "Search public academic publications",
    text: "Searches OpenAlex by my name or ORCID only when I also approve each search. I review every publication before adding it. No personal-life or general social web search.",
  },
  cloud_record_ai: {
    title: "Use OpenRouter for questions about my academic records",
    text: "When I ask about my records, send only the needed academic profile or publication tool results to OpenRouter. Passwords and contact details are excluded. I can turn this off anytime.",
  },
  cloud_profile_ai: {
    title: "Use OpenRouter first for my academic profile",
    text: "Auto-fill, page imports and field mapping send only the academic data I chose to OpenRouter, and use the local model only if the cloud is unavailable. I can turn this off anytime.",
  },
  expert_search: {
    title: "Show my research profile in expert search",
    text: "Other faculty can find me by my research interests and publication titles and abstracts. Only my name and a short part of my interests are shown. Contact and HR details are never shown. Embeddings are made on the local server. I can turn this off anytime.",
  },
};

// The task list needs exactly these three grants.
const TASK_SCOPES = ["mail_metadata", "mail_content", "ai_assistant"];

// One date format everywhere: 03.12.2026 (day.month.year), whatever the UI language.
const fmtDate = (value) => {
  const [y, m, d] = String(value || "").slice(0, 10).split("-");
  return y && m && d ? `${d}.${m}.${y}` : String(value || "");
};

const todayIso = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

// Send the browser's exact local day boundaries. Filtering by UTC calendar
// date would place messages received after local midnight on the wrong day.
const dayBounds = (date) => {
  const [year, month, day] = date.split("-").map(Number);
  return {
    day_start: new Date(year, month - 1, day).toISOString(),
    day_end: new Date(year, month - 1, day + 1).toISOString(),
  };
};

function useAccess(enabled) {
  const [scopes, setScopes] = useState(null);
  const [error, setError] = useState("");
  const reload = () => {
    setError("");
    return api("/tasks/access")
      .then((d) => setScopes(d.scopes))
      .catch((e) => {
        setScopes(null);
        setError(e.message);
      });
  };
  useEffect(() => {
    if (enabled) reload();
    // Reload when this dialog opens, not while it is hidden.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  const granted = useMemo(() => new Set((scopes || []).filter((s) => s.granted).map((s) => s.scope)), [scopes]);
  return { scopes, granted, reload, error };
}

// Mail permissions only do something once Outlook is connected in Link attachment.
const MAIL_SCOPES = ["mail_metadata", "mail_content", "ai_assistant"];

function AccessSettings({ onChanged, teacher = false }) {
  const { scopes, granted, reload, error } = useAccess(true);
  const [busy, setBusy] = useState("");
  const [outlook, setOutlook] = useState(null);
  const [extensionConnections, setExtensionConnections] = useState([]);
  const [extensionCode, setExtensionCode] = useState("");
  const [extensionError, setExtensionError] = useState("");
  const toast = useToast();
  const { t } = useI18n();
  useEffect(() => {
    api("/m365/status")
      .then((d) => setOutlook(Boolean(d.connected && (d.connection?.services || []).includes("mail"))))
      .catch(() => setOutlook(false));
  }, []);
  const reloadExtensions = () => api("/browser-assistant/connections")
    .then((data) => setExtensionConnections(data.connections || []))
    .catch(() => setExtensionError(t("Could not load connections.")));
  useEffect(() => {
    if (!teacher) return;
    reloadExtensions();
    window.addEventListener("focus", reloadExtensions);
    return () => window.removeEventListener("focus", reloadExtensions);
  }, [teacher]);
  useEffect(() => {
    if (!extensionCode) return;
    const timer = setTimeout(() => setExtensionCode(""), 300000);
    return () => clearTimeout(timer);
  }, [extensionCode]);
  async function toggle(scope, value) {
    setBusy(scope);
    try {
      await api("/tasks/access", { scope, granted: value }, "PUT");
      await reload();
      onChanged?.();
      toast.success(`${t(value ? "Allowed:" : "Stopped:")} ${t(ACCESS_LABELS[scope].title)}`);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy("");
    }
  }
  async function pairExtension() {
    setBusy("browser-extension");
    setExtensionError("");
    setExtensionCode("");
    try {
      const result = await api("/browser-assistant/pair", {});
      setExtensionCode(result.code);
      await reloadExtensions();
    } catch (e) {
      setExtensionError(e.message);
    } finally {
      setBusy("");
    }
  }
  async function revokeExtension(id) {
    setBusy(id);
    setExtensionError("");
    try {
      await api(`/browser-assistant/connections/${encodeURIComponent(id)}`, undefined, "DELETE");
      await reloadExtensions();
    } catch (e) {
      setExtensionError(e.message);
    } finally {
      setBusy("");
    }
  }
  return (
      <>
        <p className="muted">
          {t("You decide what the portal may read. Nothing is read until you allow it, and you can switch any item off at any time.")}
        </p>
        {error && <p className="error" role="alert">{error} <button type="button" className="secondary" onClick={reload}>{t("Retry")}</button></p>}
        {!scopes && !error && <p className="muted">{t("Loading…")}</p>}
        <div className="access-list">
          {(scopes || []).map((s) => (
            <label key={s.scope} className="access-row">
              <input
                type="checkbox"
                checked={s.granted}
                disabled={busy === s.scope}
                onChange={(e) => toggle(s.scope, e.target.checked)}
              />
              <span>
                <strong>{t(ACCESS_LABELS[s.scope]?.title || s.scope)}</strong>
                <small>{t(ACCESS_LABELS[s.scope]?.text || "")}</small>
                {MAIL_SCOPES.includes(s.scope) && outlook === false && (
                  <em className="access-note">{t("Outlook is not connected yet. Sign in under Link attachment.")}</em>
                )}
              </span>
            </label>
          ))}
        </div>
        {scopes && <small className="muted">{t("Currently allowed:")} {granted.size} {t("of")} {Object.keys(ACCESS_LABELS).length}.</small>}
        {teacher && <section className="access-extension">
          <h3>{t("UniBridge browser extension")}</h3>
          <p>{t("Sign in on DU, MyDU or LMS and allow the extension to read your portal profile. Sign in separately for your UniBridge library.")}</p>
          <a href={extensionDownload} download>{t("Download browser extension (ZIP)")}</a>
          <small>{t("Extract the ZIP. Under Extensions, turn on Developer mode and load the unpacked folder.")}</small>
          <details><summary>{t("Legacy extension 2.0")}</summary>
          <p className="muted">{t("Pair the extension with a one-time code. It can ask UniBridge AI to map publication fields; it never receives your UniBridge password or OpenRouter key.")}</p>
          <button type="button" className="secondary" disabled={Boolean(busy)} onClick={pairExtension}>{t("Create one-time pairing code")}</button>
          {extensionCode && <div role="status"><p>{t("UniBridge site:")} <code>{window.location.origin}</code></p><p>{t("Enter this code in the extension within five minutes:")} <code>{extensionCode}</code></p></div>}
          </details>
          {extensionError && <p className="error" role="alert">{t(extensionError)}</p>}
          {extensionConnections.map((connection) => (
            <div className="access-extension-connection" key={connection.connection_id}>
              <span>{connection.label} · {new Date(connection.created_at).toLocaleString()}</span>
              <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => revokeExtension(connection.connection_id)}>{t("Revoke")}</button>
            </div>
          ))}
        </section>}
      </>
  );
}

export function DataAccessPage({ teacher }) {
  const { t } = useI18n();
  return (
    <div className="content-column">
      <section className="panel">
        <span className="eyebrow">{t("YOUR CHOICES")}</span>
        <h1>{t("Data access")}</h1>
        <AccessSettings teacher={teacher} />
      </section>
    </div>
  );
}

export function DataAccessDialog({ open, onClose, onChanged }) {
  const { t } = useI18n();
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  // Render into <body>: a transformed card above would trap this fixed overlay.
  return createPortal(
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={t("Data access")} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t("Data access")}</h2>
          <button type="button" className="tour-close" aria-label={t("Close")} onClick={onClose}>×</button>
        </div>
        <AccessSettings onChanged={onChanged} />
      </div>
    </div>
  , document.body);
}

// Step-by-step flow: ask, ask for permission if needed, then create the list.
function TaskFlow({ date, count, onDone, onClose }) {
  const [step, setStep] = useState("ask");
  const [choices, setChoices] = useState({ mail_metadata: true, mail_content: true, ai_assistant: true });
  const [error, setError] = useState("");
  const [missing, setMissing] = useState([]);
  const toast = useToast();
  const { t, locale } = useI18n();

  async function generate() {
    setStep("working");
    setError("");
    try {
      const data = await api("/tasks/generate", { date, ...dayBounds(date), template: "checklist" });
      onDone(data);
    } catch (e) {
      setError(e.message);
      setStep("error");
    }
  }

  async function allowAndGenerate() {
    try {
      for (const [scope, value] of Object.entries(choices))
        await api("/tasks/access", { scope, granted: value }, "PUT");
      await generate();
    } catch (e) {
      setError(e.message);
      setStep("error");
    }
  }

  async function start() {
    setStep("working");
    try {
      const { scopes } = await api("/tasks/access");
      const granted = new Set(scopes.filter((s) => s.granted).map((s) => s.scope));
      const missingNow = TASK_SCOPES.filter((s) => !granted.has(s));
      setMissing(missingNow);
      if (missingNow.length) {
        // Boxes show what is really granted: already-allowed ones are ticked, the rest are not.
        setChoices(Object.fromEntries(TASK_SCOPES.map((s) => [s, granted.has(s)])));
        setStep("permission");
      } else {
        await generate();
      }
    } catch (e) {
      setError(e.message);
      setStep("error");
    }
  }

  // Render into <body>: a transformed card above would trap this fixed overlay.
  return createPortal(
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={t("Create task list")} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t("Create today's task list")}</h2>
          <button type="button" className="tour-close" aria-label={t("Close")} onClick={onClose}>×</button>
        </div>

        {step === "ask" && (
          <>
            <p>
              {t("Create a task list from")} <strong>{count} {t("emails")}</strong> {t("on")} {new Date(`${date}T12:00:00`).toLocaleDateString(locale)}? {t("Each task gets a date, title, description and deadline. You can edit the list afterwards.")}
            </p>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={onClose}>{t("Not now")}</button>
              <button type="button" onClick={start}>
                <Icon name="ai" size={16} /> {t("Yes, create list")}
              </button>
            </div>
          </>
        )}

        {step === "permission" && (
          <>
            <p>
              {t("Before I start, choose what I may use. You can change this later under Data access.")}
            </p>
            <div className="access-list">
              {TASK_SCOPES.map((scope) => [scope, ACCESS_LABELS[scope]]).map(([scope, label]) => (
                <label key={scope} className="access-row">
                  <input
                    type="checkbox"
                    checked={!!choices[scope]}
                    onChange={(e) => setChoices({ ...choices, [scope]: e.target.checked })}
                  />
                  <span>
                    <strong>{t(label.title)}</strong>
                    <small>{t(label.text)}</small>
                  </span>
                </label>
              ))}
            </div>
            <p className="hint">
              {t("All three permissions are required to create this list.")}
            </p>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={onClose}>{t("Cancel")}</button>
              <button
                type="button"
                onClick={allowAndGenerate}
                disabled={!Object.values(choices).every(Boolean)}
              >
                {t("Allow and create list")}
              </button>
            </div>
            {missing.length > 0 && <small className="muted">{t("Not yet allowed:")} {missing.map((m) => t(ACCESS_LABELS[m].title)).join(", ")}.</small>}
          </>
        )}

        {step === "working" && (
          <div className="working">
            <div className="skeleton-line" style={{ width: "80%" }} />
            <div className="skeleton-line" style={{ width: "60%" }} />
            <div className="skeleton-line" style={{ width: "70%" }} />
            <p className="muted">{t("Reading the emails and building your list…")}</p>
          </div>
        )}

        {step === "error" && (
          <>
            <p className="error" role="alert">{error}</p>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={onClose}>{t("Close")}</button>
              <button type="button" onClick={() => toast.info(t("Check the Data access settings and try again."))}>{t("How to fix")}</button>
            </div>
          </>
        )}
      </div>
    </div>
  , document.body);
}

// Lightbulb suggestions: a deadline found in an email, or a task the assistant proposed.
// Accepting adds one task to the list for its day; "change" lets the owner edit it first.
export function SuggestionsPanel() {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState(null);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => api("/tasks/suggestions").then((d) => setItems(d.suggestions)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  async function resolve(id, action, body) {
    setBusy(true);
    setError("");
    try {
      await api(`/tasks/suggestions/${id}/${action}`, body, "POST");
      setItems((rows) => rows.filter((r) => r.id !== id));
      setEditing(null);
      if (action === "accept") toast.success(t("Added to your task list."));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel suggestions" aria-label={t("Suggestions")}>
      <div className="section-heading">
        <h2>
          <Icon name="bulb" size={18} /> {t("Suggestions")}
        </h2>
        {items && items.length > 0 && <span className="count-badge">{items.length}</span>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {items === null ? (
        <p className="muted">{t("Loading…")}</p>
      ) : items.length === 0 ? (
        <p className="muted">{t("No suggestions. The lightbulb lists deadlines from your emails and tasks the assistant proposes.")}</p>
      ) : (
        <ul className="suggestion-list">
          {items.map((s) => (
            <li key={s.id} className="suggestion">
              {editing?.id === s.id ? (
                <div className="suggestion-edit">
                  <label>
                    {t("Title")}
                    <input value={editing.title} maxLength={200} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
                  </label>
                  <label>
                    {t("Description")}
                    <input value={editing.description} maxLength={1000} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
                  </label>
                  <label>
                    {t("Deadline")}
                    <input type="date" value={editing.deadline || ""} onChange={(e) => setEditing({ ...editing, deadline: e.target.value || null })} />
                  </label>
                  <div className="suggestion-actions">
                    <button type="button" disabled={busy || !editing.title.trim()} onClick={() => resolve(s.id, "accept", { title: editing.title.trim(), description: editing.description.trim(), deadline: editing.deadline })}>
                      {t("Save and add")}
                    </button>
                    <button type="button" className="secondary" onClick={() => setEditing(null)}>{t("Cancel")}</button>
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <strong>{s.title}</strong>
                    <small className="muted">
                      {" "}
                      · {s.deadline ? fmtDate(s.deadline) : t("No deadline")} · {t(s.kind === "task_from_message" ? "From an email" : "Proposed by the assistant")}
                    </small>
                  </div>
                  <div className="suggestion-actions">
                    <button type="button" disabled={busy} onClick={() => resolve(s.id, "accept", {})}>{t("Yes, add")}</button>
                    <button type="button" className="secondary" disabled={busy} onClick={() => resolve(s.id, "dismiss", {})}>{t("No")}</button>
                    <button type="button" className="secondary" disabled={busy} onClick={() => setEditing({ id: s.id, title: s.title, description: s.description || "", deadline: s.deadline })}>{t("Change")}</button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function NotificationsPanel({ navigate }) {
  const [date, setDate] = useState(todayIso());
  const [messages, setMessages] = useState(null);
  const [contentAccess, setContentAccess] = useState(false);
  const [needsConsent, setNeedsConsent] = useState(false);
  const [error, setError] = useState("");
  const [showAccess, setShowAccess] = useState(false);
  const [flow, setFlow] = useState(false);
  const [importing, setImporting] = useState(false);
  const toast = useToast();
  const { t, locale } = useI18n();

  async function load() {
    setError("");
    try {
      const query = new URLSearchParams({ date, ...dayBounds(date) });
      const data = await api(`/tasks/messages?${query}`);
      setMessages(data.messages);
      setContentAccess(data.content_access);
      setNeedsConsent(false);
    } catch (e) {
      if (e.code === "consent_required") setNeedsConsent(true);
      setMessages([]);
      if (!/Consent required/i.test(e.message)) setError(e.message);
    }
  }

  useEffect(() => {
    load();
    // reload when the date changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  async function importEmail(e) {
    e.preventDefault();
    const form = e.currentTarget; // read before the await: the event is gone afterwards
    const f = Object.fromEntries(new FormData(form));
    setImporting(true);
    try {
      await api("/tasks/messages", {
        sender: f.sender || "",
        subject: f.subject || "",
        body: f.body || "",
        received_at: new Date(`${date}T${f.time || "09:00"}:00`).toISOString(),
      });
      form.reset();
      toast.success(t("Email added to your notifications."));
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setImporting(false);
    }
  }

  return (
    <section className="panel notifications">
      <div className="notifications-head">
        <div>
          <h2>{t("Notifications")}</h2>
          <p className="muted">{t("Emails received on the day you choose.")}</p>
        </div>
        <div className="notifications-tools">
          <label>
            {t("Date received")}
            <input type="date" value={date} onChange={(e) => setDate(e.target.value || todayIso())} />
          </label>
          <button type="button" className="secondary" onClick={() => setShowAccess(true)}>
            {t("Data access")}
          </button>
          <button type="button" onClick={() => setFlow(true)} disabled={!messages?.length}>
            <Icon name="ai" size={16} /> {t("Create today's task list")}
          </button>
        </div>
      </div>

      <SuggestionsPanel />
      {needsConsent && (
        <div className="consent-note">
          <strong>{t("Allow access to see your emails.")}</strong>
          <span>{t('Turn on "See my emails" under Data access. Nothing is read before that.')}</span>
          <button type="button" className="secondary" onClick={() => setShowAccess(true)}>
            {t("Open Data access")}
          </button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {messages === null && <p className="muted">{t("Loading…")}</p>}
      {messages && !messages.length && !needsConsent && (
        <p className="empty">{t("No emails for this date. Add one below to try the feature.")}</p>
      )}
      {messages && messages.length > 0 && (
        <ul className="mail-list">
          {messages.map((m) => (
            <li key={m.id}>
              <div>
                <strong>{m.subject || t("(no subject)")}</strong>
                <small>
                  {m.sender} · {new Date(m.received_at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}
                </small>
                {contentAccess ? (
                  <p>{m.body}</p>
                ) : (
                  <p className="muted">{t('Content hidden. Allow "Read the content of my emails" to show it.')}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <details className="add-mail">
        <summary>{t("Add an email to this list")}</summary>
        <form onSubmit={importEmail}>
          <div className="add-mail-grid">
            <label>
              {t("From")}
              <input name="sender" maxLength={200} />
            </label>
            <label>
              {t("Time")}
              <input name="time" type="time" defaultValue="09:00" />
            </label>
            <label className="wide">
              {t("Subject")}
              <input name="subject" maxLength={300} required />
            </label>
            <label className="wide">
              {t("Body")}
              <textarea name="body" rows={3} maxLength={20000} />
            </label>
          </div>
          <button disabled={importing}>{t(importing ? "Adding…" : "Add email")}</button>
        </form>
      </details>

      <DataAccessDialog open={showAccess} onClose={() => { setShowAccess(false); load(); }} onChanged={load} />
      {flow && (
        <TaskFlow
          date={date}
          count={messages?.length || 0}
          onClose={() => setFlow(false)}
          onDone={(data) => {
            setFlow(false);
            toast.success(`${t("Task list created")} (${t(data.created_by === "ai" ? "AI" : "from emails")}).`);
            navigate("Task lists", data.list_id);
          }}
        />
      )}
    </section>
  );
}

// Notion-style task list: one compact line per row, inline editing, drag to reorder,
// a row menu for type/indent/description/duplicate/delete, and autosave of drafts.
// Saving as a finished list still requires a title, description and deadline per task.
let rowKeySeq = 0;
const newRow = (indent = 0) => ({ id: undefined, _key: `row-${++rowKeySeq}`, kind: "task", indent, title: "", description: "", deadline: null, done: false });
const clampIndent = (n) => Math.min(3, Math.max(0, n));
const ROW_KINDS = ["task", "heading", "note"];
const KIND_LABEL = { task: "To-do", heading: "Heading", note: "Note" };

function TaskRow({ task, index, error, t, menuOpen, dragArmed, dropSide, onChange, onKeyDown, onMenu, onMenuAction, onArm, onDisarm, dragHandlers }) {
  const kind = task.kind || "task";
  const isTask = kind === "task";
  const [showDescription, setShowDescription] = useState(false);
  const showDesc = isTask && (showDescription || !!task.description);
  const classes = ["nt-row", `kind-${kind}`];
  if (isTask && task.done) classes.push("is-done");
  if (error) classes.push("has-error");
  if (dropSide) classes.push(`drop-${dropSide}`);
  return (
    <div
      className={classes.join(" ")}
      style={{ paddingLeft: (task.indent || 0) * 28 }}
      draggable={dragArmed}
      {...dragHandlers}
    >
      <button
        type="button"
        className="text-button nt-handle"
        aria-label={t("Drag to reorder")}
        title={t("Drag to reorder")}
        onMouseDown={onArm}
        onMouseUp={onDisarm}
      >
        ⋮⋮
      </button>
      {isTask ? (
        <button
          type="button"
          className={"nt-check" + (task.done ? " is-checked" : "")}
          aria-pressed={!!task.done}
          aria-label={t(task.done ? "Mark as not done" : "Mark as done")}
          title={t(task.done ? "Mark as not done" : "Mark as done")}
          onClick={() => onChange({ done: !task.done })}
        >
          {task.done && (
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </button>
      ) : (
        <span className="nt-check-spacer" aria-hidden="true" />
      )}
      <div className="nt-main">
        <input
          data-task-title={index}
          className="nt-title"
          value={task.title}
          maxLength={200}
          placeholder={t(KIND_LABEL[kind])}
          aria-label={t("Title")}
          onChange={(e) => onChange({ title: e.target.value })}
          onKeyDown={onKeyDown}
        />
        {showDesc && (
          <textarea
            className="nt-desc"
            rows={1}
            placeholder={t("Add a description")}
            aria-label={t("Description")}
            value={task.description}
            maxLength={1000}
            onChange={(e) => onChange({ description: e.target.value })}
          />
        )}
        {error && <small className="nt-error">{t("Missing:")} {error.map((field) => t(field)).join(", ")}</small>}
      </div>
      {isTask && (
        <input
          type="date"
          className="nt-date"
          aria-label={t("Deadline")}
          value={task.deadline || ""}
          onChange={(e) => onChange({ deadline: e.target.value || null })}
        />
      )}
      <button type="button" className="text-button nt-more" aria-label={t("Row actions")} aria-expanded={menuOpen} onClick={onMenu}>
        ⋯
      </button>
      {menuOpen && (
        <div className="nt-menu" role="menu">
          {ROW_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="menuitem"
              className={"text-button" + (k === kind ? " is-current" : "")}
              onClick={() => {
                onChange({ kind: k });
                onMenuAction("close");
              }}
            >
              {t(KIND_LABEL[k])}
            </button>
          ))}
          <hr />
          <button type="button" role="menuitem" className="text-button" onClick={() => onMenuAction("indent")}>{t("Indent")}</button>
          <button type="button" role="menuitem" className="text-button" onClick={() => onMenuAction("outdent")}>{t("Outdent")}</button>
          {isTask && (
            <button
              type="button"
              role="menuitem"
              className="text-button"
              onClick={() => {
                setShowDescription(true);
                onMenuAction("close");
              }}
            >
              {t("Add description")}
            </button>
          )}
          <button type="button" role="menuitem" className="text-button" onClick={() => onMenuAction("duplicate")}>{t("Duplicate")}</button>
          <button type="button" role="menuitem" className="text-button nt-danger" onClick={() => onMenuAction("delete")}>{t("Delete")}</button>
        </div>
      )}
    </div>
  );
}

export function TaskListsPage({ listId, navigate }) {
  const [lists, setLists] = useState(null);
  const [current, setCurrent] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [template, setTemplate] = useState("checklist");
  const [rowErrors, setRowErrors] = useState({});
  const [focusRow, setFocusRow] = useState(null);
  const [menuIndex, setMenuIndex] = useState(null);
  const [armed, setArmed] = useState(null);
  const [dragFrom, setDragFrom] = useState(null);
  const [overIndex, setOverIndex] = useState(null);
  const [saveState, setSaveState] = useState("saved");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [newDate, setNewDate] = useState(todayIso());
  const dirtyRef = useRef(false);
  const persistRef = useRef(null);
  const toast = useToast();
  const { t } = useI18n();

  const loadLists = () => api("/tasks/lists").then((d) => setLists(d.lists)).catch((e) => setMessage(e.message));

  async function createList() {
    setBusy(true);
    setMessage("");
    try {
      const d = await api("/tasks/lists", { date: newDate, template: "checklist" });
      await loadLists();
      navigate("Task lists", d.list_id);
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteList() {
    if (!window.confirm(t("Delete this task list? This cannot be undone."))) return;
    setBusy(true);
    try {
      await api(`/tasks/lists/${current.id}`, undefined, "DELETE");
      dirtyRef.current = false;
      setCurrent(null);
      await loadLists();
      navigate("Task lists");
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    loadLists();
  }, []);

  useEffect(() => {
    const id = listId || lists?.[0]?.id;
    if (!id) return;
    api(`/tasks/lists/${id}`)
      .then((d) => {
        dirtyRef.current = false;
        setCurrent(d.list);
        setTasks(d.tasks);
        setTemplate(d.list.template);
        setRowErrors({});
        setSaveState("saved");
      })
      .catch((e) => setMessage(e.message));
  }, [listId, lists]);

  // Every edit goes through here: it marks the list dirty for autosave and clears stale errors.
  function editTasks(change) {
    dirtyRef.current = true;
    setSaveState("dirty");
    setRowErrors({});
    setTasks(change);
  }
  const editRow = (i, patch) => editTasks((rows) => rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const setIndent = (i, indent) => editRow(i, { indent: clampIndent(indent) });

  function addAfter(i) {
    editTasks((rows) => {
      const indent = rows[i] ? rows[i].indent : 0;
      return [...rows.slice(0, i + 1), newRow(indent), ...rows.slice(i + 1)];
    });
    setFocusRow(i + 1);
  }

  function removeRow(i) {
    editTasks((rows) => rows.filter((_, k) => k !== i));
    setFocusRow(Math.max(0, i - 1));
  }

  function duplicateRow(i) {
    editTasks((rows) => {
      const copy = { ...rows[i], id: undefined, _key: `row-${++rowKeySeq}` };
      return [...rows.slice(0, i + 1), copy, ...rows.slice(i + 1)];
    });
  }

  function moveRow(from, to) {
    if (from === null || to < 0 || to >= tasks.length || from === to) return;
    editTasks((rows) => {
      const next = [...rows];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  }

  // Keyboard, close to Notion: Enter adds a line, Tab indents, Backspace on an empty line removes it,
  // Ctrl/Cmd+Enter marks a to-do done, arrows move between lines, Ctrl/Cmd+Shift+arrows move the line,
  // "/" on an empty line opens the block menu.
  function onTitleKey(e, i) {
    const row = tasks[i];
    const empty = !row.title && !row.description;
    if (e.key === "Escape") {
      setMenuIndex(null);
    } else if (e.key === "/" && !row.title) {
      e.preventDefault();
      setMenuIndex(i);
    } else if (e.key === "Tab") {
      e.preventDefault();
      setIndent(i, row.indent + (e.shiftKey ? -1 : 1));
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if ((row.kind || "task") === "task") editRow(i, { done: !row.done });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (empty && row.indent > 0) setIndent(i, row.indent - 1);
      else addAfter(i);
    } else if (e.key === "Backspace" && empty && tasks.length > 1) {
      e.preventDefault();
      removeRow(i);
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "ArrowUp") {
      e.preventDefault();
      moveRow(i, i - 1);
      setFocusRow(i - 1);
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "ArrowDown") {
      e.preventDefault();
      moveRow(i, i + 1);
      setFocusRow(i + 1);
    } else if (e.key === "ArrowUp" && e.currentTarget.selectionStart === 0 && i > 0) {
      e.preventDefault();
      setFocusRow(i - 1);
    } else if (e.key === "ArrowDown" && e.currentTarget.selectionEnd === e.currentTarget.value.length && i < tasks.length - 1) {
      e.preventDefault();
      setFocusRow(i + 1);
    }
  }

  function onRowMenuAction(i, action) {
    setMenuIndex(null);
    if (action === "indent") setIndent(i, tasks[i].indent + 1);
    else if (action === "outdent") setIndent(i, tasks[i].indent - 1);
    else if (action === "duplicate") duplicateRow(i);
    else if (action === "delete") removeRow(i);
  }

  // Focus follows the keyboard action after the rows re-render.
  useEffect(() => {
    if (focusRow === null) return;
    document.querySelector(`[data-task-title="${Math.min(focusRow, tasks.length - 1)}"]`)?.focus();
    setFocusRow(null);
  }, [tasks, focusRow]);

  // Close the row menu on any click outside it.
  useEffect(() => {
    if (menuIndex === null) return undefined;
    const onDown = (e) => {
      if (!e.target.closest(".nt-menu") && !e.target.closest(".nt-more")) setMenuIndex(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menuIndex]);

  function payload(status) {
    return {
      template,
      status,
      tasks: tasks.map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description,
        deadline: r.deadline || null,
        done: r.done,
        kind: r.kind || "task",
        indent: r.indent || 0,
      })),
    };
  }

  // Drafts may have gaps; a saved list must pass the required-field check on the server.
  async function persist(status) {
    if (!current) return false;
    const body = payload(status);
    if (status === "saved") setBusy(true);
    setSaveState("saving");
    try {
      await api(`/tasks/lists/${current.id}`, body, "PUT");
      dirtyRef.current = false;
      setSaveState("saved");
      if (status === "saved") {
        setRowErrors({});
        toast.success(t("Task list saved."));
        loadLists();
      }
      return true;
    } catch (e) {
      setSaveState("error");
      if (e.rows) {
        setRowErrors(Object.fromEntries(e.rows.map((r) => [r.row - 1, r.missing])));
        setMessage(t("Fill in the highlighted fields to save. Drafts can be saved with gaps."));
      } else {
        setMessage(e.message);
      }
      return false;
    } finally {
      if (status === "saved") setBusy(false);
    }
  }
  persistRef.current = persist;

  // Autosave: one draft save shortly after the last edit.
  useEffect(() => {
    if (!current || !dirtyRef.current) return undefined;
    const timer = setTimeout(() => persistRef.current?.("draft"), 1200);
    return () => clearTimeout(timer);
  }, [tasks, template, current]);

  // Leaving the page or switching lists saves pending edits first.
  useEffect(
    () => () => {
      if (dirtyRef.current) persistRef.current?.("draft");
    },
    [],
  );

  async function openList(id) {
    if (dirtyRef.current) await persistRef.current?.("draft");
    navigate("Task lists", id);
  }

  const saveLabel = {
    saved: t("All changes saved"),
    dirty: t("Unsaved changes"),
    saving: t("Saving…"),
    error: t("Couldn't save. Your changes are kept on this page; try again."),
  }[saveState];

  if (lists && !lists.length)
    return (
      <>
        <header className="page-heading"><div><p className="eyebrow">{t("TASKS")}</p><h1>{t("Task lists")}</h1></div></header>
        <section className="panel">
          <h3>{t("No task lists yet")}</h3>
          <p className="muted">{t("Make a list yourself, or create one from the day's emails on the Dashboard.")}</p>
          <div className="task-new">
            <label>
              {t("Date")}
              <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value || todayIso())} />
            </label>
            <button type="button" disabled={busy} onClick={createList}>{t("New task list")}</button>
          </div>
          {message && <p className="error" role="alert">{message}</p>}
        </section>
      </>
    );

  return (
    <>
      <header className="page-heading">
        <div>
          <p className="eyebrow">{t("TASKS")}</p>
          <h1>{t("Task lists")}</h1>
        </div>
      </header>
      <div className="tasks-layout">
        <aside className="panel task-index">
          <div className="task-new">
            <label>
              {t("Date")}
              <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value || todayIso())} />
            </label>
            <button type="button" className="secondary" disabled={busy} onClick={createList}>{t("New task list")}</button>
          </div>
          <div className="task-index-list">
            {(lists || []).map((l) => (
              <button key={l.id} type="button" className={"task-index-item text-button" + (current?.id === l.id ? " is-on" : "")} onClick={() => openList(l.id)}>
                <strong>{fmtDate(l.list_date)}</strong>
                <small>{l.task_count === 0 ? t("empty draft") : `${l.task_count} ${t(l.task_count === 1 ? "task" : "tasks")} · ${t(l.status)}`}</small>
              </button>
            ))}
          </div>
        </aside>
        <section className="panel notion-panel">
          {current && (
            <>
              <div className="task-toolbar">
                <label>
                  {t("Layout")}
                  <select value={template} onChange={(e) => { dirtyRef.current = true; setSaveState("dirty"); setTemplate(e.target.value); }}>
                    <option value="checklist">{t("Checklist")}</option>
                    <option value="table">{t("Table with deadlines")}</option>
                  </select>
                </label>
                <small className={"save-state save-" + saveState} role="status">{saveLabel}</small>
              </div>
              <h2 className="nt-list-title">{fmtDate(current.list_date)}</h2>
              <small className="muted task-hint">
                {t("Enter: new line · Tab: indent · Ctrl+Enter: done")}
              </small>
              {message && <p className={Object.keys(rowErrors).length ? "error" : "hint"} role="status">{message}</p>}
              <div className="nt-rows">
                {tasks.map((task, i) => {
                  const dropSide = overIndex === i && dragFrom !== null && dragFrom !== i ? (dragFrom < i ? "after" : "before") : null;
                  return (
                    <TaskRow
                      key={task.id || task._key || i}
                      task={task}
                      index={i}
                      t={t}
                      error={rowErrors[i] || null}
                      menuOpen={menuIndex === i}
                      dragArmed={armed === i}
                      dropSide={dropSide}
                      onChange={(patch) => editRow(i, patch)}
                      onKeyDown={(e) => onTitleKey(e, i)}
                      onMenu={() => setMenuIndex(menuIndex === i ? null : i)}
                      onMenuAction={(action) => (action === "close" ? setMenuIndex(null) : onRowMenuAction(i, action))}
                      onArm={() => setArmed(i)}
                      onDisarm={() => setArmed(null)}
                      dragHandlers={{
                        onDragStart: (e) => {
                          setDragFrom(i);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", "");
                        },
                        onDragOver: (e) => {
                          e.preventDefault();
                          setOverIndex(i);
                        },
                        onDrop: (e) => {
                          e.preventDefault();
                          moveRow(dragFrom, i);
                          setDragFrom(null);
                          setOverIndex(null);
                          setArmed(null);
                        },
                        onDragEnd: () => {
                          setDragFrom(null);
                          setOverIndex(null);
                          setArmed(null);
                        },
                      }}
                    />
                  );
                })}
              </div>
              <div className="nt-footer">
                <button type="button" className="text-button nt-add" onClick={() => (tasks.length ? addAfter(tasks.length - 1) : editTasks(() => [newRow(0)]))}>
                  + {t("New to-do")}
                </button>
                <div>
                  <button type="button" disabled={busy} onClick={() => persist("saved")}>{t("Save list")}</button>
                  <button type="button" className="secondary" disabled={busy} onClick={deleteList}>{t("Delete list")}</button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </>
  );
}
