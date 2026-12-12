import React, { useState } from "react";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";

const EMPTY = { title: "", role: "", funder: "", start_year: "", end_year: "" };

// Research projects and grants linked to the teacher's own publications. Only
// the owner sees these links; other faculty never receive them. The list is
// loaded by the parent page, which also reads it for the publication cards.
export default function ProjectsPanel({ projects = [], publications = [], onChanged, onOpenPublication }) {
  const { t } = useI18n();
  const [form, setForm] = useState(EMPTY);
  const [pick, setPick] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const byId = new Map(publications.map((p) => [p.id, p]));

  async function run(action) {
    setBusy(true);
    setError("");
    try {
      await action();
      await onChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function create(e) {
    e.preventDefault();
    run(async () => {
      await api("/faculty/projects", {
        title: form.title.trim(),
        role: form.role.trim(),
        funder: form.funder.trim(),
        start_year: form.start_year ? Number(form.start_year) : null,
        end_year: form.end_year ? Number(form.end_year) : null,
      });
      setForm(EMPTY);
    });
  }

  return (
    <section className="panel">
      <h2>{t("Projects and grants")}</h2>
      <p className="muted">
        {t("Link your publications to the projects they came from. Only you see these links.")}
      </p>
      <form onSubmit={create} className="name-variant-form">
        <label>
          {t("Project title")}
          <input required maxLength={300} value={form.title} disabled={busy} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </label>
        <label>
          {t("Role")}
          <input maxLength={120} value={form.role} disabled={busy} onChange={(e) => setForm({ ...form, role: e.target.value })} />
        </label>
        <label>
          {t("Funder")}
          <input maxLength={200} value={form.funder} disabled={busy} onChange={(e) => setForm({ ...form, funder: e.target.value })} />
        </label>
        <label>
          {t("Start year")}
          <input type="number" min={1800} max={2200} value={form.start_year} disabled={busy} onChange={(e) => setForm({ ...form, start_year: e.target.value })} />
        </label>
        <label>
          {t("End year")}
          <input type="number" min={1800} max={2200} value={form.end_year} disabled={busy} onChange={(e) => setForm({ ...form, end_year: e.target.value })} />
        </label>
        <button type="submit" className="secondary" disabled={busy || !form.title.trim()}>
          {t("Add project")}
        </button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}

      {projects.length === 0 ? (
        <p className="muted">{t("No projects yet.")}</p>
      ) : (
        projects.map((project) => {
          const linked = project.publication_ids.map((id) => byId.get(id)).filter(Boolean);
          const free = publications.filter((p) => !project.publication_ids.includes(p.id));
          const years = [project.start_year, project.end_year].filter(Boolean).join("–");
          return (
            <article key={project.id} id={"project-" + project.id} className="panel">
              <strong>{project.title}</strong>
              <p className="muted">
                {[project.role, project.funder, years].filter(Boolean).join(" · ")}
              </p>
              <p>{t("Linked publications")}</p>
              {linked.length === 0 ? (
                <p className="muted">{t("No publications linked yet.")}</p>
              ) : (
                <ul>
                  {linked.map((p) => (
                    <li key={p.id}>
                      <button type="button" className="text-button nav-link" onClick={() => onOpenPublication?.(p.id)}>
                        {p.title}
                      </button>{" "}
                      <button type="button" className="text-button" disabled={busy} onClick={() => run(() => api(`/faculty/projects/${project.id}/publications/${p.id}`, undefined, "DELETE"))}>
                        {t("Unlink")}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {free.length > 0 && (
                <div className="name-variant-form">
                  <label>
                    {t("Link a publication")}
                    <select value={pick[project.id] || ""} disabled={busy} onChange={(e) => setPick({ ...pick, [project.id]: e.target.value })}>
                      <option value="">{t("Choose a publication")}</option>
                      {free.map((p) => (
                        <option key={p.id} value={p.id}>{p.title}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy || !pick[project.id]}
                    onClick={() => run(() => api(`/faculty/projects/${project.id}/publications`, { publication_id: pick[project.id] }))}
                  >
                    {t("Link")}
                  </button>
                </div>
              )}
              <button type="button" className="text-button" disabled={busy} onClick={() => run(() => api(`/faculty/projects/${project.id}`, undefined, "DELETE"))}>
                {t("Remove project")}
              </button>
            </article>
          );
        })
      )}
    </section>
  );
}
