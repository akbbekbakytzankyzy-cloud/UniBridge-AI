import React, { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { Icon } from "./icons.jsx";
import { Skeleton, useNoticeToast } from "./ui.jsx";
import { useI18n } from "./i18n.jsx";
import {
  GradeEditor,
  TimetableEditor,
  useGradeActions,
} from "./TeachingTools.jsx";
export function EmptyState({ icon = "records", title, description, action }) {
  return (
    <section className="empty-state">
      <div className="empty-icon">
        <Icon name={icon} size={30} />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </section>
  );
}
export function PageHeading({
  eyebrow = "CAMPUS WORKSPACE",
  title,
  description,
  action,
}) {
  return (
    <div className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}
const dateString = (d) => new Date(d).toISOString().slice(0, 10);
function monday() {
  const now = new Date();
  const d = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()),
  );
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return dateString(d);
}
export function Timetable({ user }) {
  const teacher = user?.role === "teacher";
  const [from, setFrom] = useState(monday),
    [events, setEvents] = useState([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [reload, setReload] = useState(0);
  async function removeEvent(e) {
    if (!window.confirm(`Remove “${e.title}” from the timetable?`)) return;
    try {
      await api(`/portal/teaching/timetable/${e.id}`, undefined, "DELETE");
      setEvents((list) => list.filter((x) => x.id !== e.id));
    } catch (err) {
      setError(err.message);
    }
  }
  const days = Array.from(
    { length: 7 },
    (_, i) => new Date(Date.parse(from) + i * 86400000),
  );
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api(
      `/portal/timetable?from=${from}&to=${dateString(Date.parse(from) + 7 * 86400000)}`,
    )
      .then((d) => {
        if (active) setEvents(d.events);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [from, reload]);
  return (
    <>
      <PageHeading
        title="Timetable"
        eyebrow="ACADEMICS"
        description={
          teacher
            ? "Schedule classes for your courses. Enrolled students see them in their timetable."
            : "Your weekly teaching and learning schedule."
        }
      />
      {teacher && (
        <TimetableEditor
          defaultDate={from}
          onCreated={(e) => {
            const day = dateString(e.starts_at);
            const weekStart = dateString(
              Date.parse(day) - ((new Date(day).getUTCDay() + 6) % 7) * 86400000,
            );
            if (weekStart === from) setReload((n) => n + 1);
            else setFrom(weekStart);
          }}
        />
      )}
      <div className="panel calendar-panel">
        <div className="section-heading">
          <h2>
            {days[0].toLocaleDateString("en-GB", {
              day: "numeric",
              month: "long",
            })}{" "}
            –{" "}
            {days[6].toLocaleDateString("en-GB", {
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
          </h2>
          <div className="button-group">
            <button
              className="secondary"
              aria-label="Previous week"
              onClick={() =>
                setFrom(dateString(Date.parse(from) - 7 * 86400000))
              }
            >
              ←
            </button>
            <button className="secondary" onClick={() => setFrom(monday())}>
              This week
            </button>
            <button
              className="secondary"
              aria-label="Next week"
              onClick={() =>
                setFrom(dateString(Date.parse(from) + 7 * 86400000))
              }
            >
              →
            </button>
          </div>
        </div>
        <div className="week-strip">
          {days.map((d) => (
            <div
              key={d.toISOString()}
              className={
                dateString(d) === dateString(new Date()) ? "today" : ""
              }
            >
              <small>
                {d.toLocaleDateString("en-GB", {
                  weekday: "short",
                  timeZone: "UTC",
                })}
              </small>
              <strong>{d.getUTCDate()}</strong>
            </div>
          ))}
        </div>
        {error ? (
          <p role="alert" className="error">
            {error}
          </p>
        ) : loading ? (
          <Skeleton lines={4} label="Loading schedule" />
        ) : events.length ? (
          <div className="event-list">
            {events.map((e) => (
              <article key={e.id}>
                <div className="event-time">
                  {new Date(e.starts_at).toLocaleString("en-GB", {
                    weekday: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
                <div>
                  <h3>{e.title}</h3>
                  <p>
                    {e.code} · {e.session_type} ·{" "}
                    {e.room || "Room not assigned"}
                  </p>
                </div>
                {e.editable && (
                  <button
                    type="button"
                    className="text-button event-remove"
                    onClick={() => removeEvent(e)}
                  >
                    Remove
                  </button>
                )}
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            icon="calendar"
            title="No timetable entries for this week"
            description={
              teacher
                ? "Use “Add a class” above to schedule one for this week."
                : "Your teachers have not scheduled classes for these dates yet."
            }
          />
        )}
      </div>
    </>
  );
}
export function AcademicRecords({ user }) {
  const teacher = user.role === "teacher";
  const [records, setRecords] = useState(null),
    [error, setError] = useState(""),
    [reload, setReload] = useState(0),
    [editing, setEditing] = useState(null),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState("all"),
    [course, setCourse] = useState("all");
  const refresh = () => setReload((n) => n + 1);
  const gradeAction = useGradeActions(refresh, setError);
  const courses = [...new Map((records || []).map((r) => [r.code, r.code + " — " + r.title])).entries()];
  const visible = (records || []).filter(
    (r) =>
      (status === "all" || (status === "published") === Boolean(r.published_at)) &&
      (course === "all" || r.code === course) &&
      (!query.trim() || `${r.student_name} ${r.assessment}`.toLowerCase().includes(query.trim().toLowerCase())),
  );
  useEffect(() => {
    let active = true;
    api("/portal/academic-records")
      .then((d) => {
        if (active) setRecords(d.records);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [user.id, reload]);
  const average = (() => {
    const scores = (records || [])
      .filter((r) => r.score !== null && (teacher || r.published_at))
      .map((r) => Number(r.score));
    return scores.length
      ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)
      : null;
  })();
  return (
    <>
      <PageHeading
        eyebrow="ACADEMICS"
        title={teacher ? "Gradebook" : "Academic record"}
        description={
          teacher
            ? "Enter grades for students in your courses. Students see a grade only after you publish it."
            : "Published assessment results associated with your account."
        }
      />
      {teacher && <GradeEditor onSaved={refresh} editing={editing} />}
      <div className="source-note">
        UniBridgeAI assessment records. Official transcript certification is not
        implemented.
        {average && (
          <>
            {" "}
            Average score: <strong>{average}</strong> / 100.
          </>
        )}
      </div>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : records === null ? (
        <Skeleton lines={4} label="Loading records" />
      ) : records.length ? (
        <>
        {teacher && (
          <div className="grade-filters" role="search">
            <input
              type="search"
              aria-label="Search students or assessments"
              placeholder="Search student or assessment"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select aria-label="Course" value={course} onChange={(e) => setCourse(e.target.value)}>
              <option value="all">All courses</option>
              {courses.map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
            <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">All statuses</option>
              <option value="published">Published</option>
              <option value="unpublished">Not published</option>
            </select>
            <span className="muted grade-count">
              {visible.length} of {records.length}
            </span>
          </div>
        )}
        {!visible.length && <p className="muted">No grades match these filters.</p>}
        {visible.length > 0 && (
        <div className="panel table-scroll">
          <table>
            <thead>
              <tr>
                <th>Course</th>
                {user.role === "teacher" && <th>Student</th>}
                <th>Assessment</th>
                <th>Score / 100</th>
                <th>Feedback</th>
                <th>Status</th>
                {teacher && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={`${r.course_id}-${r.student_id}-${r.assessment}`}>
                  <td>
                    <strong>{r.code}</strong>
                    <br />
                    {r.title}
                  </td>
                  {teacher && <td>{r.student_name}</td>}
                  <td>{r.assessment}</td>
                  <td>{r.score ?? "—"}</td>
                  <td>{r.feedback || "—"}</td>
                  <td>
                    <span className={r.published_at ? "status ok" : "status muted"}>
                      {r.published_at ? "Published" : "Unpublished"}
                    </span>
                  </td>
                  {teacher && (
                    <td className="grade-actions">
                      <button
                        type="button"
                        className="text-button"
                        onClick={() =>
                          gradeAction(r.published_at ? "unpublish" : "publish", r)
                        }
                      >
                        {r.published_at ? "Unpublish" : "Publish"}
                      </button>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => {
                          setEditing({ ...r });
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="text-button danger"
                        onClick={() => gradeAction("delete", r)}
                      >
                        Delete
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
        </>
      ) : (
        <EmptyState
          title="No assessment records yet"
          description={
            teacher
              ? "Use “Enter a grade” above to add the first result."
              : "Your teachers have not published any results yet."
          }
        />
      )}
    </>
  );
}
const services = [
  {
    id: "transcript",
    name: "Academic transcript",
    text: "Prepare a request for your academic record.",
  },
  {
    id: "certificate",
    name: "University certificate",
    text: "Prepare a certificate request for university services.",
  },
  {
    id: "it-support",
    name: "IT support",
    text: "Describe a technical issue with your campus systems.",
  },
  {
    id: "profile-correction",
    name: "Data correction",
    text: "Record details that need to be corrected.",
  },
];
export function ServiceRequests() {
  const [requests, setRequests] = useState([]),
    [selected, setSelected] = useState("transcript"),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    _toast = useNoticeToast(notice),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api("/portal/requests")
      .then((d) => {
        if (active) setRequests(d.requests);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <>
      <PageHeading
        title="Services & requests"
        description="Keep your university service requests in one place."
      />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="service-grid">
        {services.map((s) => (
          <button
            className={"service-card " + (selected === s.id ? "selected" : "")}
            key={s.id}
            onClick={() => setSelected(s.id)}
          >
            <Icon name={s.id === "it-support" ? "help" : "records"} />
            <h3>{s.name}</h3>
            <p>{s.text}</p>
          </button>
        ))}
      </div>
      <div className="two-column">
        <section className="panel">
          <h2>{services.find((s) => s.id === selected).name}</h2>
          <p>
            Drafts are private to your account. University department submission
            is not connected.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const data = Object.fromEntries(new FormData(form));
              setBusy(true);
              setError("");
              setNotice("");
              try {
                const d = await api("/portal/requests", {
                  ...data,
                  service: selected,
                });
                setRequests([d.request, ...requests]);
                form.reset();
                setNotice(
                  "Draft saved. It has not been sent to a university department.",
                );
              } catch (err) {
                setError(err.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset disabled={busy}>
              <label>
                Subject
                <input name="subject" required minLength={3} maxLength={160} />
              </label>
              <label>
                Request details
                <textarea
                  name="description"
                  required
                  minLength={3}
                  maxLength={4000}
                  rows={4}
                />
              </label>
              <button>Save request draft</button>
            </fieldset>
          </form>
        </section>
        <section className="panel">
          <h2>My saved drafts</h2>
          {requests.length ? (
            requests.map((r) => (
              <article className="request-item" key={r.id}>
                <span className="tag">Draft · not sent</span>
                <h3>{r.subject}</h3>
                <p>{r.description}</p>
                <small>{new Date(r.created_at).toLocaleDateString()}</small>
              </article>
            ))
          ) : (
            <div className="muted padded">No request drafts saved yet.</div>
          )}
        </section>
      </div>
    </>
  );
}
export function StudentProfile({ user }) {
  const [profile, setProfile] = useState(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    _toast = useNoticeToast(notice),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api("/portal/student-profile")
      .then((d) => {
        if (active) setProfile(d.profile);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [user.id]);
  return (
    <>
      <PageHeading
        title="My profile"
        description="Your account and contact information."
      />
      <section className="panel identity-panel">
        <span className="avatar large">{user.name.slice(0, 1)}</span>
        <div>
          <h2>{user.name}</h2>
          <p>{user.email}</p>
          <span className="tag">Student account</span>
        </div>
      </section>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {profile && (
        <section className="panel">
          <h2>Contact details</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setNotice("");
              setError("");
              try {
                setProfile(
                  (
                    await api(
                      "/portal/student-profile",
                      {
                        preferred_name: profile.preferred_name,
                        phone: profile.phone,
                      },
                      "PUT",
                    )
                  ).profile,
                );
                setNotice("Contact details saved.");
              } catch (err) {
                setError(err.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset disabled={busy}>
              <div className="field-grid">
                <label>
                  Preferred name
                  <input
                    value={profile.preferred_name}
                    maxLength={120}
                    onChange={(e) =>
                      setProfile({ ...profile, preferred_name: e.target.value })
                    }
                  />
                </label>
                <label>
                  Phone
                  <input
                    value={profile.phone}
                    maxLength={40}
                    onChange={(e) =>
                      setProfile({ ...profile, phone: e.target.value })
                    }
                  />
                </label>
              </div>
              <button>Save contact details</button>
            </fieldset>
          </form>
        </section>
      )}
      <section className="panel">
        <h2>Academic information</h2>
        <p>
          Programme, group and year of study will appear after academic
          enrollment is set up.
        </p>
      </section>
    </>
  );
}
// The assistant side panel. It knows the page the user is on and sends that
// label with each question. Cloud is offered first, local second.
// Keep model output as React text, while rendering its common emphasis marks.
// No HTML from a provider response is interpreted or inserted into the page.
function assistantText(content) {
  return content.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**"))
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`"))
      return <code key={index}>{part.slice(1, -1)}</code>;
    return part;
  });
}

export function AIWorkspace({ teacher = false, page = "", onClose }) {
  const { t } = useI18n();
  const [connection, setConnection] = useState(null);
  const [grounded, setGrounded] = useState(false);
  const [cloudConsent, setCloudConsent] = useState(false);
  const [savedCloudConsent, setSavedCloudConsent] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(teacher);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const threadRef = useRef(null);
  const requestRef = useRef(null);
  useEffect(() => () => requestRef.current?.abort(), []);
  // The server picks the model. Records stay local until the owner consents
  // to sending the selected data to OpenRouter.
  const cloud = Boolean(connection?.cloud?.available);
  const local = Boolean(connection?.local?.available);
  const cloudAllowed = cloud && (!grounded || cloudConsent || savedCloudConsent);
  const online = cloudAllowed || local;
  const connectionLabel = cloudAllowed
    ? connection?.cloud?.status === "connected" ? t("Cloud connected") : t("Cloud configured")
    : local ? t("Local backup") : cloud ? t("Cloud consent needed") : t("Not connected");
  const connectionVerified = cloudAllowed ? connection?.cloud?.status === "connected" : local;
  const locked = busy || messages.length > 0;

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  useEffect(() => {
    if (threadRef.current)
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
  }, [messages, busy]);

  const refresh = async () => {
    try {
      const [data, access] = await Promise.all([
        api("/ai/status"),
        teacher ? api("/tasks/access").catch(() => null) : Promise.resolve(null),
      ]);
      setConnection(data);
      const savedGrant = Boolean(access?.scopes?.some((scope) => scope.scope === "cloud_record_ai" && scope.granted));
      setSavedCloudConsent(savedGrant);
      if (savedGrant && messages.length === 0) setGrounded(true);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  };
  useEffect(() => {
    refresh();
  }, []);

  const suggestions = grounded
    ? [t("How many publications do I have, and from which years?"), t("Which of my publications are not verified yet?")]
    : [t("What can I do in UniBridgeAI?"), t("How do I add a publication?")];

  async function send(e) {
    e?.preventDefault();
    if (busy || !prompt.trim() || !online) return;
    const question = prompt.trim();
    const context = [
      ...messages.slice(-10).map(({ role, content }) => ({ role, content })),
      { role: "user", content: question },
    ];
    setBusy(true);
    setElapsed(0);
    setError("");
    const request = new AbortController();
    requestRef.current = request;
    try {
      const data = await api("/ai/chat", {
        messages: context,
        // Local chat queries only the specific records needed for this question.
        // Both providers use the record tools: the model asks only for the
        // records a question needs, instead of receiving the whole profile.
        grounding: grounded ? "tools" : "none",
        cloudConsent: cloudConsent || undefined,
        context: page || undefined,
      }, "POST", { signal: request.signal });
      setMessages((previous) => [
        ...previous,
        { role: "user", content: question },
        {
          ...data.message,
          truncated: data.truncated,
          grounding: data.grounding,
          toolsUsed: data.toolsUsed,
          fallback: data.fallback === true,
        },
      ]);
      setPrompt("");
      if (cloudAllowed) setConnection((current) => current && ({
        ...current,
        cloud: { ...current.cloud, status: data.provider === "openrouter" ? "connected" : "configured" },
      }));
    } catch (err) {
      if (cloudAllowed) setConnection((current) => current && ({
        ...current,
        cloud: { ...current.cloud, status: "configured" },
      }));
      setError(err.message);
    } finally {
      requestRef.current = null;
      setBusy(false);
    }
  }

  return (
    <div className="assistant">
      <header className="assistant-head">
        <div className="assistant-title-row">
          <img className="assistant-avatar-img assistant-avatar-lg" src="/brand/assistant-avatar.png" alt="" width="44" height="44" />
          <div>
          <h2>{t("AI assistant")}</h2>
          <p className="assistant-context">{t("Looking at:")} {page ? t(page) : "UniBridgeAI"}</p>
          </div>
        </div>
        <div className="assistant-controls">
          <span className={"assistant-status " + (connectionVerified ? "ok" : "off")} title={connectionLabel}>
            {connectionLabel}
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label={t("Settings")}
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <Icon name="help" size={18} />
          </button>
        </div>
        {onClose && (
          <button
            type="button"
            className="assistant-close"
            aria-label={t("Close assistant")}
            title={t("Close assistant")}
            onClick={onClose}
          >
            ×
          </button>
        )}
      </header>

      {settingsOpen && (
        <section className="assistant-settings" aria-label={t("Assistant settings")}>
          {teacher && (
            <label className="check">
              <input
                type="checkbox"
                checked={grounded}
                disabled={locked}
                onChange={(e) => {
                  setGrounded(e.target.checked);
                  if (!e.target.checked) setCloudConsent(false);
                }}
              />
              {t("Use my profile and publications")}
            </label>
          )}
          {teacher && (
            <p className="assistant-hint">
              {t("General questions do not access your records. Turn this on for questions about your profile or publications.")}
            </p>
          )}
          {cloud && grounded && !savedCloudConsent && (
            <label className="check">
              <input
                type="checkbox"
                checked={cloudConsent}
                disabled={busy}
                onChange={(e) => setCloudConsent(e.target.checked)}
              />
              {t("Allow sending my selected data to OpenRouter for this chat")}
            </label>
          )}
          {cloud && grounded && savedCloudConsent && (
            <p className="assistant-hint">{t("OpenRouter can use selected academic records because you allowed it in Data access. Revoke this anytime there.")}</p>
          )}
          <div className="assistant-settings-actions">
            <button type="button" className="ghost" onClick={refresh} disabled={busy}>
              {t("Refresh status")}
            </button>
            <button
              type="button"
              className="ghost"
              disabled={busy || !messages.length}
              onClick={() => {
                setMessages([]);
                setCloudConsent(false);
                setError("");
              }}
            >
              {t("New conversation")}
            </button>
          </div>
          {connection?.roles && (
            <details className="assistant-roles">
              <summary>{t("Models by task")}</summary>
              <ul>
                {connection.roles.map((r) => (
                  <li key={r.id}>
                    <strong>{r.title}</strong>
                    <span>{cloudAllowed ? r.cloud || "—" : r.local || "—"}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {connection && !cloud && !local && (
            <p className="assistant-hint">
              {connection?.error || connection?.local?.error}
            </p>
          )}
        </section>
      )}

      <div ref={threadRef} className="assistant-thread" role="log" aria-label={t("Conversation")} aria-live="polite">
        {!messages.length && (
          <div className="assistant-empty">
            <p>{t("How can I help?")}</p>
            <div className="assistant-suggestions">
              {suggestions.map((text) => (
                <button key={text} type="button" onClick={() => setPrompt(text)} disabled={busy}>
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div className={"bubble " + m.role} key={i}>
            <div className="bubble-text">{m.role === "assistant" ? assistantText(m.content) : m.content}</div>
            {(m.toolsUsed?.length > 0 || m.grounding || m.truncated || m.fallback) && (
              <small className="bubble-meta">
                {m.toolsUsed?.length > 0 && <>{t("Looked up:")} {m.toolsUsed.join(", ")}. </>}
                {m.grounding && (
                  <>{t("Used")} {m.grounding.included} {t("of")} {m.grounding.publications} {t("publications.")} </>
                )}
                {m.fallback && <>{t("Cloud AI did not answer, so the local model replied.")} </>}
                {m.truncated && <>{t("Reply was cut short.")}</>}
              </small>
            )}
          </div>
        ))}
        {busy && <div className="bubble assistant typing">{elapsed > 8 ? `${t("Still working…")} ${elapsed}s` : t("Thinking…")}</div>}
      </div>

      {error && (
        <p className="assistant-error" role="alert">
          {t(error)}
        </p>
      )}
      {busy && <div className="assistant-request-status" role="status">
        <span>{t("Waiting for AI")}: {elapsed}s</span>
        <button type="button" className="ghost" onClick={() => requestRef.current?.abort()}>{t("Cancel request")}</button>
      </div>}

      <form className="composer" onSubmit={send}>
        <textarea
          aria-label={t("Your message")}
          value={prompt}
          disabled={busy}
          maxLength={4000}
          rows={1}
          placeholder={t("Write a message")}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button
          type="submit"
          className="send"
          aria-label={t("Send")}
          disabled={busy || !online || !prompt.trim()}
        >
          <Icon name="arrow" size={18} />
        </button>
      </form>
    </div>
  );
}
