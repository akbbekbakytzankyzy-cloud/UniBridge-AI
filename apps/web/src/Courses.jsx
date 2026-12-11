import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { Icon } from "./icons.jsx";
import { Skeleton, useNoticeToast } from "./ui.jsx";
import { useI18n } from "./i18n.jsx";
export default function Courses({ user, onCount }) {
  const { t } = useI18n();
  const [courses, setCourses] = useState([]),
    [selected, setSelected] = useState(null),
    [docs, setDocs] = useState([]),
    [query, setQuery] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    _toast = useNoticeToast(notice),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  async function refresh() {
    const d = await api("/courses");
    setCourses(d.courses);
    onCount(d.courses.length);
  }
  useEffect(() => {
    let active = true;
    api("/courses")
      .then((d) => {
        if (active) {
          setCourses(d.courses);
          onCount(d.courses.length);
        }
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
  }, [user.id, onCount]);
  useEffect(() => {
    setDocs([]);
    setQuery("");
    if (!selected) return;
    let active = true;
    api(`/courses/${selected.id}/documents`)
      .then((d) => {
        if (active) setDocs(d.documents);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [selected]);
  async function run(fn) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const submit = (fn) => (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    run(() => fn(Object.fromEntries(new FormData(f)), f));
  };
  return (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!selected ? (
        <>
          <div className="page-heading">
            <div>
              <p className="eyebrow">{t("ACADEMICS")}</p>
              <h1>
                {user.role === "teacher" ? "Teaching courses" : "My courses"}
              </h1>
              <p>
                {t("Course spaces and learning materials available to your account.")}
              </p>
            </div>
          </div>
          <div className="source-note">
            <span className="status-dot" /> {t("Courses and materials managed in UniBridgeAI.")}
          </div>
          {loading ? (
            <Skeleton lines={3} label="Loading courses" />
          ) : courses.length ? (
            <div className="cards course-list">
              {courses.map((c, i) => (
                <button
                  className="course"
                  onClick={() => setSelected(c)}
                  key={c.id}
                >
                  <div className={"course-cover tone-" + (i % 3)}>
                    <Icon name="courses" size={38} />
                    <span>{c.code}</span>
                  </div>
                  <div className="course-body">
                    <h3>{c.title}</h3>
                    <p>{c.teacher_name}</p>
                    <span>
                      {t("Open course")} <Icon name="arrow" size={16} />
                    </span>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <section className="empty-state">
              <Icon name="courses" size={36} />
              <h3>{t("No courses assigned yet")}</h3>
              <p>
                {user.role === "teacher"
                  ? "Create a course to start building your teaching workspace."
                  : "Your courses will appear after a teacher enrolls your UniBridgeAI account."}
              </p>
            </section>
          )}
          {user.role === "teacher" && (
            <section className="panel">
              <h2>{t("Create a course")}</h2>
              <form
                className="inline"
                onSubmit={submit(async (v, f) => {
                  await api("/courses", v);
                  await refresh();
                  f.reset();
                  setNotice(t("Course created."));
                })}
              >
                <label>
                  {t("Course code")}
                  <input
                    name="code"
                    minLength={2}
                    maxLength={30}
                    required
                    placeholder={t("e.g. AI-101")}
                  />
                </label>
                <label>
                  {t("Course name")}
                  <input
                    name="title"
                    minLength={2}
                    maxLength={150}
                    required
                    placeholder={t("Course title")}
                  />
                </label>
                <button disabled={busy}>{t("Create course")}</button>
              </form>
            </section>
          )}
        </>
      ) : (
        <>
          <button
            className="text-button"
            disabled={busy}
            onClick={() => setSelected(null)}
          >
            {t("← All courses")}
          </button>
          <div className="page-heading">
            <div>
              <p className="eyebrow">{selected.code}</p>
              <h1>{selected.title}</h1>
              <p>{selected.teacher_name}</p>
            </div>
          </div>
          <section className="panel">
            <form
              className="inline"
              onSubmit={(e) => {
                e.preventDefault();
                run(async () =>
                  setDocs(
                    (
                      await api(
                        `/courses/${selected.id}/documents?q=${encodeURIComponent(query)}`,
                      )
                    ).documents,
                  ),
                );
              }}
            >
              <label>
                {t("Find course material")}
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  maxLength={200}
                  placeholder={t("Search by keyword")}
                />
              </label>
              <button disabled={busy}>{t("Search")}</button>
            </form>
          </section>
          {docs.length ? (
            docs.map((d) => (
              <article className="panel" key={d.id}>
                <span className="tag">{t("Learning material")}</span>
                <h3>{d.title}</h3>
                <p className="document">{d.content}</p>
              </article>
            ))
          ) : (
            <section className="empty-state compact">
              <Icon name="records" />
              <h3>{t("No materials found")}</h3>
              <p>{t("Published course materials will appear here.")}</p>
            </section>
          )}
          {user.role === "teacher" && (
            <div className="two-column">
              <section className="panel">
                <h2>{t("Add learning material")}</h2>
                <form
                  onSubmit={submit(async (v, f) => {
                    await api(`/courses/${selected.id}/documents`, v);
                    setDocs(
                      (await api(`/courses/${selected.id}/documents`))
                        .documents,
                    );
                    setQuery("");
                    f.reset();
                    setNotice(t("Material published."));
                  })}
                >
                  <label>
                    {t("Title")}
                    <input name="title" required maxLength={200} />
                  </label>
                  <label>
                    {t("Content")}
                    <textarea
                      name="content"
                      required
                      rows={5}
                      maxLength={100000}
                    />
                  </label>
                  <button disabled={busy}>{t("Publish material")}</button>
                </form>
              </section>
              <section className="panel">
                <h2>{t("Enroll a student")}</h2>
                <p>{t("Use an existing UniBridgeAI student account.")}</p>
                <form
                  onSubmit={submit(async (v, f) => {
                    await api(`/courses/${selected.id}/enrollments`, v);
                    f.reset();
                    setNotice(t("Student enrolled."));
                  })}
                >
                  <label>
                    {t("Student email")}
                    <input name="email" type="email" required />
                  </label>
                  <button disabled={busy}>{t("Enroll student")}</button>
                </form>
              </section>
            </div>
          )}
        </>
      )}
    </>
  );
}
