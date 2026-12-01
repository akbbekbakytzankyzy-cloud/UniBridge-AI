import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { DoiLookup, AuthorLookup, WebAssist } from "./Autofill.jsx";
import { EmptyState } from "./PortalSections.jsx";
import { Skeleton, useToast } from "./ui.jsx";
import { Icon } from "./icons.jsx";

const emptyDraft = { title: "", year: "", doi: "", venue: "", authors: "" };
const PUBLICATION_FIELDS = [
  { key: "title", label: "Title", required: true, maxLength: 500 },
  { key: "year", label: "Publication year", type: "year" },
  { key: "doi", label: "DOI (10.xxxx/...)" },
  { key: "venue", label: "Journal or conference" },
  { key: "authors", label: "Authors", maxLength: 2000 },
];
const WEB_FIELDS = [
  { key: "name_latin", label: "Full name (Latin)" },
  { key: "department", label: "Department" },
  { key: "position", label: "Position" },
  { key: "degree", label: "Academic degree" },
  { key: "degree_field", label: "Degree field" },
  { key: "academic_title", label: "Academic title" },
  { key: "orcid", label: "ORCID" },
  { key: "openalex_id", label: "OpenAlex author ID" },
];
function Field({ field, value, onChange }) {
  const numeric = ["year", "number"].includes(field.type);
  return (
    <label>
      {field.label}
      {field.required ? " *" : ""}
      <input
        required={field.required}
        type={numeric ? "number" : field.type === "date" ? "date" : "text"}
        min={field.min ?? (numeric ? 1800 : undefined)}
        max={field.max ?? (numeric ? 2200 : undefined)}
        step={field.type === "number" ? "any" : undefined}
        maxLength={numeric ? undefined : 300}
        value={value ?? ""}
        onChange={(e) =>
          onChange(
            numeric && e.target.value !== ""
              ? Number(e.target.value)
              : e.target.value,
          )
        }
      />
    </label>
  );
}

export default function FacultyWorkspace({ user, tab, onDirtyChange }) {
  const toast = useToast();
  const [aiRun, setAiRun] = useState(0);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [schema, setSchema] = useState(null),
    [profile, setProfile] = useState(null),
    [publications, setPublications] = useState([]),
    [exports, setExports] = useState([]),
    [dirty, setDirty] = useState(false),
    [draft, setDraft] = useState(emptyDraft);
  useEffect(() => {
    let active = true;
    Promise.all([
      api("/faculty/schema"),
      api("/faculty/profile"),
      api("/faculty/publications"),
      api("/faculty/exports"),
    ])
      .then(([s, p, pubs, ex]) => {
        if (active) {
          setSchema(s);
          setProfile(p.profile);
          setPublications(pubs.publications);
          setExports(ex.exports);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [user.id]);
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (notice) toast.success(notice);
  }, [notice, toast]);
  async function run(fn) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function submit(fn) {
    return (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      run(() => fn(Object.fromEntries(new FormData(f)), f));
    };
  }
  const requiredFields = schema ? schema.fields.filter((f) => f.required) : [];
  const requiredDone = profile
    ? requiredFields.filter(
        (f) => String(profile.details[f.key] ?? "").trim() !== "",
      ).length
    : 0;
  async function reloadPublications() {
    setPublications((await api("/faculty/publications")).publications);
  }
  const changeProfile = (key, value) => {
    setProfile((p) => ({ ...p, [key]: value }));
    setDirty(true);
  };
  const alert = (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

    </>
  );

  return (
    <div className="faculty-content">
      {alert}
      {!schema || !profile ? (
        error ? (
          <p className="empty">Unable to load your profile. Reload to retry.</p>
        ) : (
          <Skeleton lines={5} label="Loading your profile" />
        )
      ) : (
        <>
          {tab === "My profile" && (
            <>
              <h1>My profile</h1>
              <p className="muted">
                Work email: {user.email}. Fields marked * are required.
              </p>
              <div className="ai-autofill-bar">
                <div>
                  <strong>Need to fill your profile faster?</strong>
                  <span>Search public sources for your ORCID, degree and position. You review every suggestion first.</span>
                </div>
                <button
                  type="button"
                  className="ai-autofill-button"
                  onClick={() => {
                    setAiRun((n) => n + 1);
                    document
                      .getElementById("web-assist")
                      ?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                >
                  <Icon name="ai" size={17} />
                  Autofill with AI
                </button>
              </div>
              {requiredFields.length > 0 && (
                <div className="progress-card">
                  <div>
                    <strong>Required details</strong>
                    <span>
                      {requiredDone} of {requiredFields.length} complete
                    </span>
                  </div>
                  <div
                    className="progress"
                    role="progressbar"
                    aria-label="Required details complete"
                    aria-valuemin={0}
                    aria-valuemax={requiredFields.length}
                    aria-valuenow={requiredDone}
                  >
                    <span
                      style={{
                        width: `${(100 * requiredDone) / requiredFields.length}%`,
                      }}
                    />
                  </div>
                </div>
              )}
              <div id="web-assist">
              <WebAssist
                runSignal={aiRun}
                defaultQuery={
                  profile.details.name_latin ||
                  profile.details.name_cyrillic ||
                  ""
                }
                fields={WEB_FIELDS}
                onApply={(key, value) =>
                  changeProfile("details", { ...profile.details, [key]: value })
                }
              />
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    const { updated_at, ...payload } = profile;
                    setProfile(
                      (await api("/faculty/profile", payload, "PUT")).profile,
                    );
                    setDirty(false);
                    setNotice(
                      "Profile saved. You can now generate department forms.",
                    );
                  });
                }}
              >
                <fieldset disabled={busy}>
                  <section className="panel">
                    <h2>Personal and employment details</h2>
                    <div className="field-grid">
                      {schema.fields.map((f) => (
                        <Field
                          key={f.key}
                          field={f}
                          value={profile.details[f.key]}
                          onChange={(v) =>
                            changeProfile("details", {
                              ...profile.details,
                              [f.key]: v,
                            })
                          }
                        />
                      ))}
                    </div>
                  </section>
                  {Object.entries(schema.collections).map(
                    ([key, collection]) => (
                      <section className="panel" key={key}>
                        <h2>{collection.label}</h2>
                        {profile[key].map((entry, index) => (
                          <div className="record" key={index}>
                            <div className="field-grid">
                              {collection.fields.map((f) => (
                                <Field
                                  key={f.key}
                                  field={f}
                                  value={entry[f.key]}
                                  onChange={(v) =>
                                    changeProfile(
                                      key,
                                      profile[key].map((r, i) =>
                                        i === index ? { ...r, [f.key]: v } : r,
                                      ),
                                    )
                                  }
                                />
                              ))}
                            </div>
                            <button
                              type="button"
                              className="secondary"
                              onClick={() =>
                                changeProfile(
                                  key,
                                  profile[key].filter((_, i) => i !== index),
                                )
                              }
                            >
                              Remove entry
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          className="secondary"
                          disabled={profile[key].length >= 100}
                          onClick={() =>
                            changeProfile(key, [...profile[key], {}])
                          }
                        >
                          Add entry
                        </button>
                      </section>
                    ),
                  )}
                  <div className="savebar">
                    <span>
                      {dirty
                        ? "Unsaved changes"
                        : profile.revision
                          ? "Saved revision " + profile.revision
                          : "Not saved yet"}
                    </span>
                    <button disabled={busy}>Save profile</button>
                  </div>
                </fieldset>
              </form>
            </>
          )}
          {tab === "Publications" && (
            <>
              <h1>Publications</h1>
              <p className="muted">
                Manual records are unverified. Adding a record does not confirm
                authorship.
              </p>
              <div className="autofill-grid">
                <DoiLookup
                  onFound={(pub) =>
                    setDraft({
                      title: pub.title,
                      year: pub.year ? String(pub.year) : "",
                      doi: pub.doi || "",
                      venue: pub.venue || "",
                      authors: pub.authors || "",
                    })
                  }
                />
                <AuthorLookup onImported={() => reloadPublications().catch(() => {})} />
              </div>
              <section className="panel">
                <h2>Add a publication</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(async () => {
                      await api("/faculty/publications", {
                        ...draft,
                        year: draft.year ? Number(draft.year) : null,
                      });
                      await reloadPublications();
                      setDraft(emptyDraft);
                      setNotice("Publication added as unverified.");
                    });
                  }}
                >
                  <fieldset disabled={busy}>
                    <div className="field-grid">
                      {PUBLICATION_FIELDS.map((f) => (
                        <label key={f.key}>
                          {f.label}
                          <input
                            name={f.key}
                            required={f.required}
                            type={f.type ? "number" : "text"}
                            min={f.type ? 1800 : undefined}
                            max={f.type ? 2200 : undefined}
                            maxLength={f.maxLength ?? 300}
                            value={draft[f.key]}
                            onChange={(e) =>
                              setDraft({ ...draft, [f.key]: e.target.value })
                            }
                          />
                        </label>
                      ))}
                    </div>
                    <div className="form-actions">
                      <button>Add publication</button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setDraft(emptyDraft)}
                      >
                        Clear
                      </button>
                    </div>
                  </fieldset>
                </form>
              </section>
              {publications.map((p) => (
                <article className="panel" key={p.id}>
                  <div className="pub-meta">
                    <span className="tag">
                      {p.source === "openalex" ? "OpenAlex import" : "Manual entry"}
                    </span>
                    <span
                      className={
                        "tag " +
                        (p.verification_status === "unverified" ? "warn" : "ok")
                      }
                    >
                      {p.verification_status}
                    </span>
                  </div>
                  <h3>{p.title}</h3>
                  <p>
                    {[p.authors, p.venue, p.year, p.doi]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm("Remove this publication record?"))
                        run(async () => {
                          await api(
                            "/faculty/publications/" + p.id,
                            undefined,
                            "DELETE",
                          );
                          setPublications(
                            publications.filter((x) => x.id !== p.id),
                          );
                        });
                    }}
                  >
                    Remove publication
                  </button>
                </article>
              ))}
              {!publications.length && (
                <EmptyState
                  icon="research"
                  title="No publications yet"
                  description="Add one below, fill it from a DOI, or import your works by ORCID or OpenAlex ID."
                />
              )}
            </>
          )}
          {tab === "Department forms" && (
            <>
              <h1>Department forms</h1>
              <p className="muted">
                Generate a private snapshot of your saved information. These are
                UniBridgeAI draft templates; compatibility with DU/my.du has not
                been validated.
              </p>
              {dirty && (
                <p className="notice">
                  Save your profile changes before generating a form.
                </p>
              )}
              <div className="cards">
                {schema.templates.map((t) => (
                  <section className="panel" key={t.id}>
                    <span className="tag">Template v{t.version}</span>
                    <h3>{t.name}</h3>
                    <p>Includes: {t.sections.join(", ")}.</p>
                    <button
                      disabled={busy || dirty || !profile.revision}
                      onClick={() =>
                        run(async () => {
                          await api("/faculty/exports", {
                            template_id: t.id,
                          });
                          setExports((await api("/faculty/exports")).exports);
                          setNotice("Form generated from your saved records.");
                        })
                      }
                    >
                      Generate form
                    </button>
                  </section>
                ))}
              </div>
              <h2>Generated snapshots</h2>
              {exports.map((ex) => (
                <section className="panel export-row" key={ex.id}>
                  <div>
                    <h3>
                      {schema.templates.find((t) => t.id === ex.template_id)
                        ?.name || ex.template_id}
                    </h3>
                    <small>
                      {new Date(ex.created_at).toLocaleString()} · Template v
                      {ex.template_version}
                    </small>
                  </div>
                  <div className="download-links">
                    <a
                      href={
                        "/api/faculty/exports/" + ex.id + "/download?format=csv"
                      }
                      download
                    >
                      Download CSV
                    </a>
                    <a
                      href={
                        "/api/faculty/exports/" +
                        ex.id +
                        "/download?format=json"
                      }
                      download
                    >
                      Download JSON
                    </a>
                  </div>
                </section>
              ))}
              {!exports.length && (
                <EmptyState
                  icon="records"
                  title="No forms generated yet"
                  description="Save your profile, then generate a form from one of the templates above."
                />
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
