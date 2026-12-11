import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";

// Teacher-only forms for the Timetable and Gradebook pages.
// The server checks course ownership again on every request.

function useTeachingCourses() {
  const [courses, setCourses] = useState(null),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api("/portal/teaching/courses")
      .then((d) => active && setCourses(d.courses))
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, []);
  return { courses, error };
}

function NoCourses({ navigate }) {
  const { t } = useI18n();
  return (
    <p className="muted">
      {t("Create a course in My courses first, then add students to it.")}
      {navigate && (
        <>
          {" "}
          <button type="button" className="text-button" onClick={() => navigate("My courses")}>
            {t("Create a course")}
          </button>
        </>
      )}
    </p>
  );
}

const sessionTypes = ["Lecture", "Practice", "Lab", "Seminar", "Exam", "Class"];

export function TimetableEditor({ defaultDate, onCreated, navigate }) {
  const { t } = useI18n();
  const { courses, error: loadError } = useTeachingCourses();
  const [form, setForm] = useState({
      course: "",
      title: "",
      date: defaultDate,
      start: "09:00",
      end: "10:30",
      room: "",
      session_type: "Lecture",
    }),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => setForm((f) => ({ ...f, date: defaultDate })), [defaultDate]);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const courseId = form.course || courses?.[0]?.id || "";

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      // The browser's local time zone turns the date and times into exact moments.
      const starts = new Date(`${form.date}T${form.start}`),
        ends = new Date(`${form.date}T${form.end}`);
      const { event } = await api(`/portal/teaching/courses/${courseId}/timetable`, {
        title: form.title,
        starts_at: starts.toISOString(),
        ends_at: ends.toISOString(),
        room: form.room,
        session_type: form.session_type,
      });
      setNotice(`Added “${event.title}”.`);
      setForm({ ...form, title: "" });
      onCreated(event);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel teaching-editor">
      <h2>{t("Add a class")}</h2>
      {loadError && <p className="error">{loadError}</p>}
      {courses && !courses.length && <NoCourses navigate={navigate} />}
      {courses?.length > 0 && (
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <div className="teaching-grid">
              <label>
                {t("Course")}
                <select value={courseId} onChange={set("course")}>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("Topic")}
                <input
                  required
                  minLength={2}
                  maxLength={160}
                  value={form.title}
                  onChange={set("title")}
                  placeholder={t("e.g. SQL joins")}
                />
              </label>
              <label>
                {t("Type")}
                <select value={form.session_type} onChange={set("session_type")}>
                  {sessionTypes.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label>
                {t("Date")}
                <input type="date" required value={form.date} onChange={set("date")} />
              </label>
              <label>
                {t("Starts")}
                <input type="time" required value={form.start} onChange={set("start")} />
              </label>
              <label>
                {t("Ends")}
                <input type="time" required value={form.end} onChange={set("end")} />
              </label>
              <label>
                {t("Room")}
                <input maxLength={60} value={form.room} onChange={set("room")} placeholder="e.g. C1.2" />
              </label>
            </div>
            <button type="submit">{busy ? "Adding…" : "Add to timetable"}</button>
          </fieldset>
        </form>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
    </section>
  );
}

export function GradeEditor({ onSaved, editing, navigate }) {
  const { t } = useI18n();
  const { courses, error: loadError } = useTeachingCourses();
  const [course, setCourse] = useState(""),
    [students, setStudents] = useState([]),
    [form, setForm] = useState({ student_id: "", assessment: "", score: "", feedback: "" }),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const courseId = course || courses?.[0]?.id || "";

  useEffect(() => {
    if (!courseId) return;
    let active = true;
    setStudents([]);
    api(`/portal/teaching/courses/${courseId}/students`)
      .then((d) => active && setStudents(d.students))
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [courseId]);

  // "Edit" in the gradebook table fills the form with that row.
  useEffect(() => {
    if (!editing) return;
    setCourse(editing.course_id);
    setForm({
      student_id: editing.student_id,
      assessment: editing.assessment,
      score: editing.score ?? "",
      feedback: editing.feedback || "",
    });
  }, [editing]);

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const studentId = form.student_id || students[0]?.id || "";

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(
        `/portal/teaching/courses/${courseId}/results`,
        {
          student_id: studentId,
          assessment: form.assessment,
          score: Number(form.score),
          feedback: form.feedback,
        },
        "PUT",
      );
      setNotice(t("Saved as unpublished. Publish it when students should see it."));
      setForm({ ...form, score: "", feedback: "" });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel teaching-editor">
      <h2>{t("Enter a grade")}</h2>
      {loadError && <p className="error">{loadError}</p>}
      {courses && !courses.length && <NoCourses navigate={navigate} />}
      {courses?.length > 0 && (
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <div className="teaching-grid">
              <label>
                {t("Course")}
                <select
                  value={courseId}
                  onChange={(e) => {
                    setCourse(e.target.value);
                    setForm({ ...form, student_id: "" });
                  }}
                >
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("Student")}
                <select value={studentId} onChange={set("student_id")} required>
                  {!students.length && <option value="">{t("No students enrolled")}</option>}
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("Assessment")}
                <input
                  required
                  maxLength={80}
                  value={form.assessment}
                  onChange={set("assessment")}
                  placeholder={t("e.g. Midterm")}
                />
              </label>
              <label>
                {t("Score (0–100)")}
                <input
                  type="number"
                  required
                  min={0}
                  max={100}
                  step={0.01}
                  value={form.score}
                  onChange={set("score")}
                />
              </label>
              <label className="wide">
                {t("Feedback for the student (optional)")}
                <input maxLength={1000} value={form.feedback} onChange={set("feedback")} />
              </label>
            </div>
            <button type="submit" disabled={!studentId}>
              {busy ? "Saving…" : "Save grade"}
            </button>
          </fieldset>
        </form>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
    </section>
  );
}

export function useGradeActions(onChange, setError) {
  return async (action, r) => {
    if (action === "delete" && !window.confirm(`Delete “${r.assessment}” for ${r.student_name}?`))
      return;
    try {
      await api(`/portal/teaching/courses/${r.course_id}/results/${action}`, {
        student_id: r.student_id,
        assessment: r.assessment,
      });
      onChange();
    } catch (e) {
      setError(e.message);
    }
  };
}

// Home page for teachers: the next classes and grades that are not published yet.
const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function TeacherToday({ navigate }) {
  const { t, locale } = useI18n();
  const [today, setToday] = useState(null),
    [upcoming, setUpcoming] = useState(null),
    [pending, setPending] = useState(null),
    [due, setDue] = useState(null),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const now = new Date();
    const todayDate = localDate(now);
    const yesterday = new Date(now.getTime() - 86400000);
    const week = new Date(now.getTime() + 7 * 86400000);
    Promise.all([
      api(`/portal/timetable?from=${localDate(yesterday)}&to=${localDate(week)}`),
      api("/portal/academic-records"),
      api(`/tasks/due?date=${todayDate}`),
    ])
      .then(([timetable, records, dueTasks]) => {
        if (!active) return;
        const nowMs = Date.now();
        const sameDay = (iso) => localDate(new Date(iso)) === todayDate;
        setToday(timetable.events.filter((e) => sameDay(e.starts_at)).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at)));
        setUpcoming(timetable.events.filter((e) => Date.parse(e.starts_at) >= nowMs).slice(0, 5));
        setPending(records.records.filter((x) => !x.published_at && x.score !== null).slice(0, 5));
        setDue(dueTasks.tasks);
      })
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, []);

  const when = (iso) =>
    new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const clock = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const dateLabel = new Date().toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });

  return (
    <section className="teacher-today" aria-label={t("Today")}>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="panel today-focus">
        <div className="section-heading">
          <h2>{t("Today")}</h2>
          <span className="muted">{dateLabel}</span>
        </div>
        <div className="today-columns">
          <div>
            <h3>{t("Classes today")}</h3>
            {!today ? (
              <p className="muted">{t("Loading…")}</p>
            ) : today.length ? (
              <ul className="today-list">
                {today.map((e) => (
                  <li key={e.id}>
                    <strong>{clock(e.starts_at)}</strong> {e.title}
                    <span className="muted">
                      {" "}
                      · {e.code}
                      {e.room ? ` · ${e.room}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">{t("No classes today.")}</p>
            )}
          </div>
          <div>
            <div className="section-heading">
              <h3>{t("Tasks due today")}</h3>
              <button type="button" className="text-button" onClick={() => navigate("Task lists")}>
                {t("Open task lists")}
              </button>
            </div>
            {!due ? (
              <p className="muted">{t("Loading…")}</p>
            ) : due.length ? (
              <ul className="today-list">
                {due.map((task) => (
                  <li key={task.id} className={task.done ? "muted" : undefined}>
                    {task.done ? "✓ " : ""}
                    {task.title}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">{t("No tasks due today.")}</p>
            )}
          </div>
        </div>
      </div>
      <div className="panel">
        <div className="section-heading">
          <h2>{t("Next classes")}</h2>
          <button type="button" className="text-button" onClick={() => navigate("Timetable")}>
            {t("Open timetable")}
          </button>
        </div>
        {!upcoming ? (
          <p className="muted">{t("Loading…")}</p>
        ) : upcoming.length ? (
          <ul className="today-list">
            {upcoming.map((e) => (
              <li key={e.id}>
                <strong>{e.title}</strong>
                <span className="muted">
                  {" "}
                  · {e.code} · {when(e.starts_at)}
                  {e.room ? ` · ${e.room}` : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t("No classes in the next 7 days. Add one from the timetable.")}</p>
        )}
      </div>
      <div className="panel">
        <div className="section-heading">
          <h2>{t("Grades waiting to be published")}</h2>
          <button type="button" className="text-button" onClick={() => navigate("Academic records")}>
            {t("Open gradebook")}
          </button>
        </div>
        {!pending ? (
          <p className="muted">{t("Loading…")}</p>
        ) : pending.length ? (
          <ul className="today-list">
            {pending.map((r) => (
              <li key={`${r.course_id}-${r.student_id}-${r.assessment}`}>
                <strong>{r.student_name}</strong>
                <span className="muted">
                  {" "}
                  · {r.code} · {r.assessment} · {r.score}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t("Every grade is published.")}</p>
        )}
      </div>
    </section>
  );
}
