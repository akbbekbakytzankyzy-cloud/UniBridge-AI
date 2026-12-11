import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api.js";
import { Icon } from "./icons.jsx";
import { useToast } from "./ui.jsx";
import { useI18n } from "./i18n.jsx";

// Everything here runs only after the user allows it. Access can be changed at any time.
export const ACCESS_LABELS = {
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

function AccessSettings({ onChanged }) {
  const { scopes, granted, reload, error } = useAccess(true);
  const [busy, setBusy] = useState("");
  const [outlook, setOutlook] = useState(null);
  const toast = useToast();
  const { t } = useI18n();
  useEffect(() => {
    api("/m365/status")
      .then((d) => setOutlook(Boolean(d.connected && (d.connection?.services || []).includes("mail"))))
      .catch(() => setOutlook(false));
  }, []);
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
      </>
  );
}

export function DataAccessPage() {
  const { t } = useI18n();
  return (
    <div className="content-column">
      <section className="panel">
        <span className="eyebrow">{t("YOUR CHOICES")}</span>
        <h1>{t("Data access")}</h1>
        <AccessSettings />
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

// Editable task list with the required fields.
// Stable keys for rows created in the editor (saved rows use their server id).
let rowKeySeq = 0;
const newRow = (indent = 0) => ({ id: undefined, _key: `row-${++rowKeySeq}`, kind: "task", indent, title: "", description: "", deadline: null, done: false });
const clampIndent = (n) => Math.min(3, Math.max(0, n));

export function TaskListsPage({ listId, navigate }) {
  const [lists, setLists] = useState(null);
  const [current, setCurrent] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [template, setTemplate] = useState("checklist");
  const [rowErrors, setRowErrors] = useState({});
  const [focusRow, setFocusRow] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const { t, locale } = useI18n();

  const loadLists = () => api("/tasks/lists").then((d) => setLists(d.lists)).catch((e) => setMessage(e.message));
  const [newDate, setNewDate] = useState(todayIso());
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
        setCurrent(d.list);
        setTasks(d.tasks);
        setTemplate(d.list.template);
        setRowErrors({});
      })
      .catch((e) => setMessage(e.message));
  }, [listId, lists]);

  const update = (i, patch) => setTasks((rows) => rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  // Notion-style rows: Enter adds a row below, Backspace on an empty row removes it,
  // Ctrl/Cmd+Enter toggles done. Focus moves to the row that the key press points at.
  useEffect(() => {
    if (focusRow === null) return;
    document.querySelector(`[data-task-title="${focusRow}"]`)?.focus();
    setFocusRow(null);
  }, [tasks, focusRow]);
  function addTaskAfter(i) {
    setRowErrors({});
    setTasks((rows) => [...rows.slice(0, i + 1), newRow(rows[i] ? rows[i].indent : 0), ...rows.slice(i + 1)]);
    setFocusRow(i + 1);
  }
  function removeTask(i) {
    setRowErrors({});
    setTasks((rows) => rows.filter((_, k) => k !== i));
    setFocusRow(Math.max(0, i - 1));
  }
  function onTitleKey(e, i) {
    if (e.key === "Tab") {
      e.preventDefault();
      update(i, { indent: clampIndent(tasks[i].indent + (e.shiftKey ? -1 : 1)) });
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if ((tasks[i].kind || "task") === "task") update(i, { done: !tasks[i].done });
    } else if (e.key === "Enter") {
      e.preventDefault();
      addTaskAfter(i);
    } else if (e.key === "Backspace" && !tasks[i].title && !tasks[i].description && tasks.length > 1) {
      e.preventDefault();
      removeTask(i);
    }
  }

  async function save(status) {
    setBusy(true);
    setMessage("");
    try {
      await api(`/tasks/lists/${current.id}`, {
        template,
        status,
        tasks: tasks.map((t) => ({
          id: t.id,
          title: t.title,
          description: t.description,
          deadline: t.deadline || null,
          done: t.done,
          kind: t.kind || "task",
          indent: t.indent || 0,
        })),
      }, "PUT");
      setRowErrors({});
      toast.success(t(status === "saved" ? "Task list saved." : "Draft saved."));
      loadLists();
    } catch (e) {
      if (e.rows) {
        setRowErrors(Object.fromEntries(e.rows.map((r) => [r.row, r.missing])));
        setMessage(t("Fill in the highlighted fields to save. Drafts can be saved with gaps."));
      } else {
        setMessage(e.message);
      }
    } finally {
      setBusy(false);
    }
  }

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
          <p className="muted">{t("Every task needs a date, title, description and deadline before the list can be saved.")}</p>
        </div>
      </header>
      <div className="tasks-layout">
        <aside className="panel task-index">
          <h2>{t("Lists")}</h2>
          <div className="task-new">
            <label>
              {t("Date")}
              <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value || todayIso())} />
            </label>
            <button type="button" className="secondary" disabled={busy} onClick={createList}>{t("New task list")}</button>
          </div>
          {(lists || []).map((l) => (
            <button key={l.id} type="button" className={"task-index-item" + (current?.id === l.id ? " is-on" : "")} onClick={() => navigate("Task lists", l.id)}>
              <strong>{fmtDate(l.list_date)}</strong>
              <small>{l.task_count === 0 ? t("empty draft") : `${l.task_count} ${t(l.task_count === 1 ? "task" : "tasks")} · ${t(l.status)}`}</small>
            </button>
          ))}
        </aside>
        <section className="panel">
          {current && (
            <>
              <div className="task-toolbar">
                <label>
                  {t("Layout")}
                  <select value={template} onChange={(e) => setTemplate(e.target.value)}>
                    <option value="checklist">{t("Checklist")}</option>
                    <option value="table">{t("Table with deadlines")}</option>
                  </select>
                </label>
                <small className="muted">{t("Date")} {fmtDate(current.list_date)} · {t(current.status === "saved" ? "saved" : "draft")} · {t("made by")} {t(current.created_by === "ai" ? "AI assistant" : current.created_by === "rules" ? "rules from emails" : "you")}</small>
              </div>
              {message && <p className={rowErrors && Object.keys(rowErrors).length ? "error" : "hint"} role="status">{message}</p>}
              <small className="muted task-hint">{t("Enter adds a task below. Backspace on an empty task removes it. Ctrl+Enter marks it done.")}</small>
              <div className={"task-rows " + template}>
                {tasks.map((task, i) => {
                  const kind = task.kind || "task";
                  return (
                    <div
                      key={task.id || task._key || i}
                      className={"task-row kind-" + kind + (rowErrors[i + 1] ? " has-error" : "")}
                      style={{ marginLeft: (task.indent || 0) * 28 }}
                    >
                      <div className="block-meta">
                        <select aria-label={t("Block type")} value={kind} onChange={(e) => update(i, { kind: e.target.value })}>
                          <option value="task">{t("Task")}</option>
                          <option value="heading">{t("Heading")}</option>
                          <option value="note">{t("Note")}</option>
                        </select>
                        <button type="button" className="text-button" aria-label={t("Indent")} disabled={task.indent >= 3} onClick={() => update(i, { indent: clampIndent(task.indent + 1) })}>→</button>
                        <button type="button" className="text-button" aria-label={t("Outdent")} disabled={!task.indent} onClick={() => update(i, { indent: clampIndent(task.indent - 1) })}>←</button>
                      </div>
                      {kind === "task" && <input type="checkbox" aria-label={t("Done")} checked={task.done} onChange={(e) => update(i, { done: e.target.checked })} />}
                      <label>
                        {t(kind === "task" ? "Title" : kind === "heading" ? "Heading" : "Note")}
                        {kind === "task" && " *"}
                        <input
                          data-task-title={i}
                          value={task.title}
                          maxLength={200}
                          onChange={(e) => update(i, { title: e.target.value })}
                          onKeyDown={(e) => onTitleKey(e, i)}
                        />
                      </label>
                      {kind === "task" && (
                        <>
                          <label>
                            {t("Description")} *
                            <textarea rows={2} value={task.description} maxLength={1000} onChange={(e) => update(i, { description: e.target.value })} />
                          </label>
                          <label>
                            {t("Deadline")} *
                            <input type="date" value={task.deadline || ""} onChange={(e) => update(i, { deadline: e.target.value || null })} />
                          </label>
                        </>
                      )}
                      <button type="button" className="secondary" onClick={() => removeTask(i)}>{t("Remove")}</button>
                      {rowErrors[i + 1] && <small className="row-error">{t("Missing:")} {rowErrors[i + 1].map((field) => t(field)).join(", ")}</small>}
                    </div>
                  );
                })}
              </div>
              <div className="task-actions">
                <button type="button" className="secondary" onClick={() => addTaskAfter(tasks.length - 1)}>
                  {t("Add task")}
                </button>
                <div>
                  <button type="button" className="secondary" disabled={busy} onClick={() => save("draft")}>{t("Save draft")}</button>
                  <button type="button" disabled={busy} onClick={() => save("saved")}>{t("Save list")}</button>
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
