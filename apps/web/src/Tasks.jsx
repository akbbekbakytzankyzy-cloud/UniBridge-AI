import React, { useEffect, useMemo, useState } from "react";
import { api } from "./api.js";
import { Icon } from "./icons.jsx";
import { useToast } from "./ui.jsx";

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
};

// The task list needs exactly these three grants.
const TASK_SCOPES = ["mail_metadata", "mail_content", "ai_assistant"];

const todayIso = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

function useAccess() {
  const [scopes, setScopes] = useState(null);
  const reload = () =>
    api("/tasks/access")
      .then((d) => setScopes(d.scopes))
      .catch(() => setScopes([]));
  useEffect(() => {
    reload();
  }, []);
  const granted = useMemo(() => new Set((scopes || []).filter((s) => s.granted).map((s) => s.scope)), [scopes]);
  return { scopes, granted, reload };
}

export function DataAccessDialog({ open, onClose, onChanged }) {
  const { scopes, granted, reload } = useAccess();
  const [busy, setBusy] = useState("");
  const toast = useToast();
  if (!open) return null;
  async function toggle(scope, value) {
    setBusy(scope);
    try {
      await api("/tasks/access", { scope, granted: value }, "PUT");
      await reload();
      onChanged?.();
      toast.success(value ? `Allowed: ${ACCESS_LABELS[scope].title}` : `Stopped: ${ACCESS_LABELS[scope].title}`);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Data access" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Data access</h2>
          <button type="button" className="tour-close" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <p className="muted">
          You decide what the portal may read. Nothing is read until you allow it, and you can switch any item off at any time.
        </p>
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
                <strong>{ACCESS_LABELS[s.scope].title}</strong>
                <small>{ACCESS_LABELS[s.scope].text}</small>
              </span>
            </label>
          ))}
        </div>
        <small className="muted">Currently allowed: {granted.size} of {Object.keys(ACCESS_LABELS).length}.</small>
      </div>
    </div>
  );
}

// Step-by-step flow: ask, ask for permission if needed, then create the list.
function TaskFlow({ date, count, onDone, onClose }) {
  const [step, setStep] = useState("ask");
  const [choices, setChoices] = useState({ mail_metadata: true, mail_content: true, ai_assistant: true });
  const [error, setError] = useState("");
  const [missing, setMissing] = useState([]);
  const toast = useToast();

  async function generate() {
    setStep("working");
    setError("");
    try {
      const data = await api("/tasks/generate", { date, template: "checklist" });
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
        setChoices(Object.fromEntries(TASK_SCOPES.map((s) => [s, true])));
        setStep("permission");
      } else {
        await generate();
      }
    } catch (e) {
      setError(e.message);
      setStep("error");
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Create task list" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Create today's task list</h2>
          <button type="button" className="tour-close" aria-label="Close" onClick={onClose}>×</button>
        </div>

        {step === "ask" && (
          <>
            <p>
              Create a task list from <strong>{count} email{count === 1 ? "" : "s"}</strong> on {date}? Each task gets a date, title,
              description and deadline. You can edit the list afterwards.
            </p>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={onClose}>Not now</button>
              <button type="button" onClick={start}>
                <Icon name="ai" size={16} /> Yes, create list
              </button>
            </div>
          </>
        )}

        {step === "permission" && (
          <>
            <p>
              Before I start, please choose what I may use. You can change these later under Data access.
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
                    <strong>{label.title}</strong>
                    <small>{label.text}</small>
                  </span>
                </label>
              ))}
            </div>
            <p className="hint">
              I need all three to build the list. Unticking one stops that step, and the list cannot be created.
            </p>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={onClose}>Cancel</button>
              <button
                type="button"
                onClick={allowAndGenerate}
                disabled={!Object.values(choices).every(Boolean)}
              >
                Allow and create list
              </button>
            </div>
            {missing.length > 0 && <small className="muted">Not yet allowed: {missing.map((m) => ACCESS_LABELS[m].title).join(", ")}.</small>}
          </>
        )}

        {step === "working" && (
          <div className="working">
            <div className="skeleton-line" style={{ width: "80%" }} />
            <div className="skeleton-line" style={{ width: "60%" }} />
            <div className="skeleton-line" style={{ width: "70%" }} />
            <p className="muted">Reading the emails and building your list…</p>
          </div>
        )}

        {step === "error" && (
          <>
            <p className="error" role="alert">{error}</p>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={onClose}>Close</button>
              <button type="button" onClick={() => toast.info("Check the Data access settings and try again.")}>How to fix</button>
            </div>
          </>
        )}
      </div>
    </div>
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

  async function load() {
    setError("");
    try {
      const data = await api(`/tasks/messages?date=${date}`);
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
      toast.success("Email added to your notifications.");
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
          <h2>Notifications</h2>
          <p className="muted">Emails received on the day you choose.</p>
        </div>
        <div className="notifications-tools">
          <label>
            Date received
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <button type="button" className="secondary" onClick={() => setShowAccess(true)}>
            Data access
          </button>
          <button type="button" onClick={() => setFlow(true)} disabled={messages === null}>
            <Icon name="ai" size={16} /> Create today's task list
          </button>
        </div>
      </div>

      {needsConsent && (
        <div className="consent-note">
          <strong>Allow access to see your emails.</strong>
          <span>Turn on "See my emails" under Data access. Nothing is read before that.</span>
          <button type="button" className="secondary" onClick={() => setShowAccess(true)}>
            Open Data access
          </button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {messages === null && <p className="muted">Loading…</p>}
      {messages && !messages.length && !needsConsent && (
        <p className="empty">No emails for this date. Add one below to try the feature.</p>
      )}
      {messages && messages.length > 0 && (
        <ul className="mail-list">
          {messages.map((m) => (
            <li key={m.id}>
              <div>
                <strong>{m.subject || "(no subject)"}</strong>
                <small>
                  {m.sender} · {new Date(m.received_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </small>
                {contentAccess ? (
                  <p>{m.body}</p>
                ) : (
                  <p className="muted">Content hidden. Allow "Read the content of my emails" to show it.</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <details className="add-mail">
        <summary>Add an email to this list</summary>
        <form onSubmit={importEmail}>
          <div className="add-mail-grid">
            <label>
              From
              <input name="sender" maxLength={200} />
            </label>
            <label>
              Time
              <input name="time" type="time" defaultValue="09:00" />
            </label>
            <label className="wide">
              Subject
              <input name="subject" maxLength={300} required />
            </label>
            <label className="wide">
              Body
              <textarea name="body" rows={3} maxLength={20000} />
            </label>
          </div>
          <button disabled={importing}>{importing ? "Adding…" : "Add email"}</button>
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
            toast.success(`Task list created (${data.created_by === "ai" ? "AI" : "from emails"}).`);
            navigate("Task lists", data.list_id);
          }}
        />
      )}
    </section>
  );
}

// Editable task list with the required fields.
export function TaskListsPage({ listId, navigate }) {
  const [lists, setLists] = useState(null);
  const [current, setCurrent] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [template, setTemplate] = useState("checklist");
  const [rowErrors, setRowErrors] = useState({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const loadLists = () => api("/tasks/lists").then((d) => setLists(d.lists)).catch((e) => setMessage(e.message));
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

  async function save(status) {
    setBusy(true);
    setMessage("");
    try {
      await api(`/tasks/lists/${current.id}`, {
        template,
        status,
        tasks: tasks.map((t) => ({ id: t.id, title: t.title, description: t.description, deadline: t.deadline || null, done: t.done })),
      }, "PUT");
      setRowErrors({});
      toast.success(status === "saved" ? "Task list saved." : "Draft saved.");
      loadLists();
    } catch (e) {
      if (e.rows) {
        setRowErrors(Object.fromEntries(e.rows.map((r) => [r.row, r.missing])));
        setMessage("Fill in the highlighted fields to save. Drafts can be saved with gaps.");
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
        <header className="page-heading"><div><p className="eyebrow">TASKS</p><h1>Task lists</h1></div></header>
        <div className="empty-state"><h3>No task lists yet</h3><p>Open Notifications on the Dashboard and create one from the day's emails.</p></div>
      </>
    );

  return (
    <>
      <header className="page-heading">
        <div>
          <p className="eyebrow">TASKS</p>
          <h1>Task lists</h1>
          <p className="muted">Every task needs a date, title, description and deadline before the list can be saved.</p>
        </div>
      </header>
      <div className="tasks-layout">
        <aside className="panel task-index">
          <h2>Lists</h2>
          {(lists || []).map((l) => (
            <button key={l.id} type="button" className={"task-index-item" + (current?.id === l.id ? " is-on" : "")} onClick={() => navigate("Task lists", l.id)}>
              <strong>{l.list_date.slice(0, 10)}</strong>
              <small>{l.task_count} tasks · {l.status}</small>
            </button>
          ))}
        </aside>
        <section className="panel">
          {current && (
            <>
              <div className="task-toolbar">
                <label>
                  Layout
                  <select value={template} onChange={(e) => setTemplate(e.target.value)}>
                    <option value="checklist">Checklist</option>
                    <option value="table">Table with deadlines</option>
                  </select>
                </label>
                <small className="muted">Date {current.list_date.slice(0, 10)} · {current.status === "saved" ? "saved" : "draft"} · made by {current.created_by === "ai" ? "AI assistant" : "rules from emails"}</small>
              </div>
              {message && <p className={rowErrors && Object.keys(rowErrors).length ? "error" : "hint"} role="status">{message}</p>}
              <div className={"task-rows " + template}>
                {tasks.map((t, i) => (
                  <div key={t.id || i} className={"task-row" + (rowErrors[i + 1] ? " has-error" : "")}>
                    <input type="checkbox" aria-label="Done" checked={t.done} onChange={(e) => update(i, { done: e.target.checked })} />
                    <label>
                      Title *
                      <input value={t.title} maxLength={200} onChange={(e) => update(i, { title: e.target.value })} />
                    </label>
                    <label>
                      Description *
                      <textarea rows={2} value={t.description} maxLength={1000} onChange={(e) => update(i, { description: e.target.value })} />
                    </label>
                    <label>
                      Deadline *
                      <input type="date" value={t.deadline || ""} onChange={(e) => update(i, { deadline: e.target.value || null })} />
                    </label>
                    <button type="button" className="secondary" onClick={() => setTasks((rows) => rows.filter((_, k) => k !== i))}>Remove</button>
                    {rowErrors[i + 1] && <small className="row-error">Missing: {rowErrors[i + 1].join(", ")}</small>}
                  </div>
                ))}
              </div>
              <div className="task-actions">
                <button type="button" className="secondary" onClick={() => setTasks((rows) => [...rows, { id: undefined, title: "", description: "", deadline: null, done: false }])}>
                  Add task
                </button>
                <div>
                  <button type="button" className="secondary" disabled={busy} onClick={() => save("draft")}>Save draft</button>
                  <button type="button" disabled={busy} onClick={() => save("saved")}>Save list</button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </>
  );
}
