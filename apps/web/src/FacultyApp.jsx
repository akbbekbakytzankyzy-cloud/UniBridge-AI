import React, { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import AutofillButton from "./AutofillDialog.jsx";
import ScholarlyDiscovery from "./ScholarlyDiscovery.jsx";
import PublicationResources from "./PublicationResources.jsx";
import NameVariants from "./NameVariants.jsx";
import ActivityLog from "./ActivityLog.jsx";
import ResearchProfile from "./ResearchProfile.jsx";
import CoauthorGraph from "./CoauthorGraph.jsx";
import { useI18n } from "./i18n.jsx";
// Publication sources that came from an import (green in the list); "manual" is not.
const IMPORTED_SOURCES = ["orcid", "openalex", "doi", "file", "du"];

function Field({ field, value, onChange, imported }) {
  const { t } = useI18n();
  const numeric = ["year", "number"].includes(field.type);
  return (
    <label className={imported ? "imported-field" : undefined}>
      {t(field.label)}
      {field.required ? " *" : ""}
      {imported && (
        <small className="imported-tag">
          {imported.source === "du" ? t("Imported from DU") : t("Imported")}
        </small>
      )}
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

export default function FacultyWorkspace({ user, tab, onDirtyChange, visible = true }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [schema, setSchema] = useState(null),
    [profile, setProfile] = useState(null),
    [publications, setPublications] = useState([]),
    [exports, setExports] = useState([]),
    [dirty, setDirty] = useState(false),
    [imported, setImported] = useState({});
  const [editingPub, setEditingPub] = useState(null);
  // Bumped after a name spelling changes so the change log reloads.
  const [journalVersion, setJournalVersion] = useState(0);
  // Possible duplicates found before a manual save; the teacher confirms or cancels.
  const [similarPubs, setSimilarPubs] = useState([]);
  const skipDuplicateCheck = useRef(false);
  // Green marks: profile fields that still hold what an accepted import brought in.
  useEffect(() => {
    if (!profile) return;
    api("/browser-imports/provenance/fields")
      .then((d) => setImported(d.fields || {}))
      .catch(() => setImported({}));
  }, [profile?.revision]);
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
  // Imports (DU, OneDrive, ORCID) change the profile on another page, so read it
  // again when the teacher comes back — unless there are unsaved edits.
  useEffect(() => {
    if (dirty || !schema || !visible) return;
    let active = true;
    Promise.all([api("/faculty/profile"), api("/faculty/publications")])
      .then(([p, pubs]) => {
        if (!active) return;
        setProfile(p.profile);
        setPublications(pubs.publications);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, visible]);
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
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
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
    </>
  );

  return (
    <div className="faculty-content">
      {alert}
      {!schema || !profile ? (
        <p className="empty">
          {error
            ? "Unable to load your profile. Reload to retry."
            : "Loading your profile…"}
        </p>
      ) : (
        <>
          {tab === "My profile" && (
            <>
              <h1>{t("My profile")}</h1>
              <p className="muted">
                {t("Work email:")} {user.email}{t(". Fields marked * are required.")}
              </p>
              <AutofillButton
                profile={profile}
                dirty={dirty}
                onApplied={(p) => setProfile(p)}
                setNotice={setNotice}
              />
              <form
                className="profile-form"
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
                    <h2>{t("Personal and employment details")}</h2>
                    <div className="field-grid">
                      {schema.fields.map((f) => (
                        <Field
                          key={f.key}
                          field={f}
                          value={profile.details[f.key]}
                          imported={imported[f.key]}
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
                        <h2>{t(collection.label)}</h2>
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
                              {t("Remove entry")}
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
                          {t("Add entry")}
                        </button>
                      </section>
                    ),
                  )}
                  <div className="savebar">
                    <span>
                      {dirty
                        ? t("Unsaved changes")
                        : profile.revision
                          ? t("Saved revision") + " " + profile.revision
                          : t("Not saved yet")}
                    </span>
                    <button disabled={busy}>{t("Save profile")}</button>
                  </div>
                </fieldset>
              </form>
            </>
          )}
          {tab === "My profile" && (
            <>
              <ResearchProfile />
              <NameVariants onChanged={() => setJournalVersion((v) => v + 1)} />
              <ActivityLog key={journalVersion} />
            </>
          )}
          {tab === "Publications" && (
            <>
              <h1>{t("Publications")}</h1>
              <p className="muted">
                {t("Manual records are unverified. Adding a record does not confirm authorship.")}
              </p>
              <ScholarlyDiscovery
                initialOrcid={profile.details?.orcid || ""}
                onAdded={async () => setPublications((await api("/faculty/publications")).publications)}
              />
              <CoauthorGraph />
              <section className="panel">
                <h2>{t("Add a publication")}</h2>
                <form
                  onSubmit={submit(async (v, f) => {
                    if (!skipDuplicateCheck.current) {
                      const query = new URLSearchParams({
                        title: v.title || "",
                        doi: v.doi || "",
                        year: v.year || "",
                      });
                      const { similar } = await api("/faculty/publications/similar?" + query);
                      if (similar.length) {
                        setSimilarPubs(similar);
                        return;
                      }
                    }
                    skipDuplicateCheck.current = false;
                    setSimilarPubs([]);
                    await api("/faculty/publications", {
                      ...v,
                      year: v.year ? Number(v.year) : null,
                    });
                    setPublications(
                      (await api("/faculty/publications")).publications,
                    );
                    f.reset();
                    setNotice(t("Publication added as unverified."));
                  })}
                >
                  <fieldset disabled={busy}>
                    <div className="field-grid">
                      {[
                        { key: "title", label: "Title", required: true },
                        {
                          key: "year",
                          label: "Publication year",
                          type: "year",
                        },
                        { key: "doi", label: "DOI (10.xxxx/...)" },
                        { key: "venue", label: "Journal or conference" },
                        { key: "authors", label: "Authors" },
                      ].map((f) => (
                        <label key={f.key}>
                          {t(f.label)}
                          <input
                            name={f.key}
                            required={f.required}
                            type={f.type ? "number" : "text"}
                            min={f.type ? 1800 : undefined}
                            max={f.type ? 2200 : undefined}
                            maxLength={
                              f.key === "authors"
                                ? 2000
                                : f.key === "title"
                                  ? 500
                                  : 300
                            }
                          />
                        </label>
                      ))}
                      <label>
                        {t("Abstract (optional)")}
                        <textarea name="abstract" rows={4} maxLength={5000} />
                      </label>
                    </div>
                    {similarPubs.length > 0 && (
                      <div className="muted" role="alert">
                        <p>{t("This may already be in your list:")}</p>
                        <ul>
                          {similarPubs.map((p) => (
                            <li key={p.id}>
                              {p.title}
                              {p.year ? ` (${p.year})` : ""}
                            </li>
                          ))}
                        </ul>
                        <button
                          type="button"
                          className="secondary"
                          onClick={(e) => {
                            const form = e.currentTarget.form;
                            if (!form.reportValidity()) return;
                            skipDuplicateCheck.current = true;
                            form.requestSubmit();
                          }}
                        >
                          {t("Add anyway")}
                        </button>{" "}
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => {
                            skipDuplicateCheck.current = false;
                            setSimilarPubs([]);
                          }}
                        >
                          {t("Cancel")}
                        </button>
                      </div>
                    )}
                    <button>{t("Add publication")}</button>
                  </fieldset>
                </form>
              </section>
              {publications.map((p) =>
                editingPub?.id === p.id ? (
                  <article className="panel" key={p.id}>
                    <h3>{t("Edit publication")}</h3>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        run(async () => {
                          const v = editingPub.values;
                          await api(
                            "/faculty/publications/" + p.id,
                            { ...v, year: v.year ? Number(v.year) : null },
                            "PUT",
                          );
                          setPublications(
                            (await api("/faculty/publications")).publications,
                          );
                          setEditingPub(null);
                          setNotice(t("Publication saved."));
                        });
                      }}
                    >
                      <fieldset disabled={busy}>
                        <div className="field-grid">
                          {[
                            { key: "title", label: "Title", required: true },
                            { key: "year", label: "Publication year", type: "year" },
                            { key: "doi", label: "DOI (10.xxxx/...)" },
                            { key: "venue", label: "Journal or conference" },
                            { key: "authors", label: "Authors" },
                          ].map((f) => (
                            <label key={f.key}>
                              {t(f.label)}
                              <input
                                name={f.key}
                                required={f.required}
                                type={f.type ? "number" : "text"}
                                min={f.type ? 1800 : undefined}
                                max={f.type ? 2200 : undefined}
                                value={editingPub.values[f.key] ?? ""}
                                onChange={(e) =>
                                  setEditingPub({
                                    ...editingPub,
                                    values: { ...editingPub.values, [f.key]: e.target.value },
                                  })
                                }
                              />
                            </label>
                          ))}
                          <label>
                            {t("Abstract (optional)")}
                            <textarea
                              name="abstract"
                              rows={4}
                              maxLength={5000}
                              value={editingPub.values.abstract ?? ""}
                              onChange={(e) =>
                                setEditingPub({
                                  ...editingPub,
                                  values: { ...editingPub.values, abstract: e.target.value },
                                })
                              }
                            />
                          </label>
                        </div>
                        <button>{t("Save")}</button>{" "}
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => setEditingPub(null)}
                        >
                          {t("Cancel")}
                        </button>
                      </fieldset>
                    </form>
                  </article>
                ) : (
                  <article
                    className={"panel" + (IMPORTED_SOURCES.includes(p.source) ? " imported" : "")}
                    key={p.id}
                  >
                    <span className="tag">
                      {p.verification_status} · {p.source}
                    </span>
                    <h3>{p.title}</h3>
                    <p>
                      {[p.authors, p.venue, p.year, p.doi]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {p.doi && (
                      <p>
                        <a
                          href={"https://doi.org/" + p.doi}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {t("Open article")}
                        </a>
                      </p>
                    )}
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        setEditingPub({
                          id: p.id,
                          values: {
                            title: p.title ?? "",
                            year: p.year ?? "",
                            doi: p.doi ?? "",
                            venue: p.venue ?? "",
                            authors: p.authors ?? "",
                            abstract: p.abstract ?? "",
                          },
                        })
                      }
                    >
                      {t("Edit")}
                    </button>{" "}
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
                      {t("Remove publication")}
                    </button>
                    <PublicationResources publication={p} />
                  </article>
                ),
              )}
              {!publications.length && (
                <p className="empty">{t("No publications added yet.")}</p>
              )}
            </>
          )}
          {tab === "Department forms" && (
            <>
              <h1>{t("Department forms")}</h1>
              <p className="muted">
                {t("Generate a private snapshot of your saved information. These are UniBridgeAI draft templates; compatibility with DU/my.du has not been validated.")}
              </p>
              {dirty && (
                <p className="notice">
                  {t("Save your profile changes before generating a form.")}
                </p>
              )}
              <div className="cards">
                {schema.templates.map((tpl) => (
                  <section className="panel" key={tpl.id}>
                    <span className="tag">{t("Template v")}{tpl.version}</span>
                    <h3>{t(tpl.name)}</h3>
                    <p>{t("Includes:")} {tpl.sections.map((x) => t(x)).join(", ")}.</p>
                    <button
                      disabled={busy || dirty || !profile.revision}
                      onClick={() =>
                        run(async () => {
                          await api("/faculty/exports", {
                            template_id: tpl.id,
                          });
                          setExports((await api("/faculty/exports")).exports);
                          setNotice(t("Form generated from your saved records."));
                        })
                      }
                    >
                      {t("Generate form")}
                    </button>
                  </section>
                ))}
              </div>
              <h2>{t("Generated snapshots")}</h2>
              {exports.map((ex) => (
                <section className="panel export-row" key={ex.id}>
                  <div>
                    <h3>
                      {t(schema.templates.find((tpl) => tpl.id === ex.template_id)
                        ?.name || ex.template_id)}
                    </h3>
                    <small>
                      {new Date(ex.created_at).toLocaleString()} · {t("Template v")}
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
                      {t("Download CSV")}
                    </a>
                    <a
                      href={
                        "/api/faculty/exports/" +
                        ex.id +
                        "/download?format=json"
                      }
                      download
                    >
                      {t("Download JSON")}
                    </a>
                  </div>
                </section>
              ))}
              {!exports.length && (
                <p className="empty">
                  {t("No forms generated yet. Save your profile to get started.")}
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

