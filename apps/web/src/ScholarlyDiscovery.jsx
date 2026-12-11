import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";

const ORCID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;
const AUTHOR_ID = /^A\d+$/;

// OpenAlex is a public scholarly index. These are candidates for the signed-in
// teacher to review, never confirmed authorship or an automatic import.
export default function ScholarlyDiscovery({ initialOrcid = "", onAdded }) {
  const { t } = useI18n();
  const savedOrcid = ORCID.test(initialOrcid) ? initialOrcid : "";
  const [searchBy, setSearchBy] = useState(savedOrcid ? "orcid" : "name");
  const [value, setValue] = useState(savedOrcid);
  const [granted, setGranted] = useState(null);
  const [allowLookup, setAllowLookup] = useState(false);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    api("/tasks/access")
      .then(({ scopes }) => {
        if (active) setGranted(Boolean(scopes?.find((s) => s.scope === "scholarly_discovery")?.granted));
      })
      .catch(() => { if (active) setError(t("Could not load data access settings.")); });
    return () => { active = false; };
  }, [t]);

  async function enableDiscovery() {
    setBusy("access");
    setError("");
    try {
      await api("/tasks/access", { scope: "scholarly_discovery", granted: true }, "PUT");
      setGranted(true);
      setNotice(t("OpenAlex discovery is enabled. You can turn it off in Data access."));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  // Consent given for a name search also covers choosing one author from its results.
  const [authorConsent, setAuthorConsent] = useState(false);

  function selectSearch(kind, nextValue = "") {
    setSearchBy(kind);
    setValue(nextValue);
    setResult(null);
    setError("");
    setNotice("");
    if (kind === "author_id" && authorConsent && granted) {
      runSearch(kind, nextValue.trim());
      return;
    }
    setAllowLookup(false);
  }

  async function runSearch(kind, input) {
    if ((kind === "name" && input.length < 3) ||
        (kind === "orcid" && !ORCID.test(input)) ||
        (kind === "author_id" && !AUTHOR_ID.test(input))) {
      setError(t("Enter a name, ORCID iD or OpenAlex author ID in the selected format."));
      return;
    }
    setBusy("search");
    setError("");
    setNotice("");
    setResult(null);
    try {
      setResult(await api("/faculty/publications/discover", {
        searchBy: kind,
        value: input,
        allowPublicLookup: true,
      }));
    } catch (e) {
      setError(e.message);
      if (e.status === 403) setGranted(false);
    } finally {
      setBusy("");
    }
  }

  async function search(event) {
    event.preventDefault();
    if (!granted || !allowLookup) return;
    setAuthorConsent(searchBy === "name");
    setAllowLookup(false); // Every new name search needs a fresh, explicit choice.
    await runSearch(searchBy, value.trim());
  }

  async function addWork(work) {
    setBusy(work.id);
    setError("");
    setNotice("");
    try {
      await api("/faculty/publications/discover/add", {
        workId: work.id,
        allowPublicLookup: true,
        confirmAdd: true,
      });
      setResult((current) => current && ({
        ...current,
        publications: current.publications.map((item) =>
          item.id === work.id ? { ...item, already_saved: true } : item),
      }));
      setNotice(t("Publication added as unverified. Review it in your publications."));
      await onAdded?.();
    } catch (e) {
      if (e.status === 409) setResult((current) => current && ({
        ...current,
        publications: current.publications.map((item) =>
          item.id === work.id ? { ...item, already_saved: true } : item),
      }));
      if (e.status === 403) setGranted(false);
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  async function chooseAuthor(author) {
    setSearchBy("author_id");
    setValue(author.id);
    setBusy("search");
    setError("");
    setNotice("");
    setResult(null);
    try {
      setResult(await api("/faculty/publications/discover", {
        searchBy: "author_id", value: author.id, allowPublicLookup: true,
      }));
    } catch (e) { setError(e.message); }
    finally { setBusy(""); }
  }

  const placeholder = searchBy === "orcid" ? "0000-0000-0000-0000"
    : searchBy === "author_id" ? "A1234567890" : t("Professor's full name");
  const authors = result?.authors || [];
  const works = result?.publications || [];

  return (
    <section className="panel scholarly-discovery" aria-label={t("Find public scholarly works")}>
      <h2>{t("Find public scholarly works")}</h2>
      <p className="muted">
        {t("Search OpenAlex for public academic records. A matching name does not prove authorship. Choose the right author and review each work before adding it to your profile.")}
      </p>
      {granted === false && (
        <div className="notice">
          <p>{t("OpenAlex discovery needs permission to look up your name or ORCID in a public index. You can revoke it in Data access.")}</p>
          <button type="button" onClick={enableDiscovery} disabled={Boolean(busy)}>
            {t("Allow OpenAlex discovery")}
          </button>
        </div>
      )}
      <form onSubmit={search}>
        <fieldset disabled={Boolean(busy) || granted !== true}>
          <div className="field-grid">
            <label>
              {t("Search by")}
              <select value={searchBy} onChange={(e) => selectSearch(e.target.value)}>
                <option value="name">{t("Name")}</option>
                <option value="orcid">ORCID iD</option>
                <option value="author_id">OpenAlex author ID</option>
              </select>
            </label>
            <label>
              {t("Search value")}
              <input value={value} onChange={(e) => setValue(e.target.value)}
                placeholder={placeholder} maxLength={120} required />
            </label>
          </div>
          <label className="access-row scholarly-consent">
            <input type="checkbox" checked={allowLookup} onChange={(e) => setAllowLookup(e.target.checked)} />
            <span>{t("I allow this public OpenAlex search for the value entered above.")}</span>
          </label>
          <button type="submit" className="secondary scholarly-search" disabled={!allowLookup || !value.trim()}>
            {busy === "search" ? t("Searching OpenAlex…") : t("Search OpenAlex")}
          </button>
        </fieldset>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {result && (
        <div className="scholarly-discovery-results">
          <p className="muted">{t("Source: OpenAlex public index. Only the first page is shown; nothing is added automatically.")}</p>
          {result.search_by === "name" && (
            <>
              <h3>{t("Choose your author record")}</h3>
              {authors.length === 0 && <p>{t("No matching author records found. Try an ORCID iD or a different name.")}</p>}
              {authors.map((author) => (
                <article className="panel" key={author.id}>
                  <h4>{author.name}</h4>
                  <p className="muted">
                    {[author.orcid && `ORCID ${author.orcid}`,
                      author.institutions?.join(", "),
                      author.works_count != null && `${author.works_count} ${t("indexed works")}`]
                      .filter(Boolean).join(" · ")}
                  </p>
                  <a href={author.source_url} target="_blank" rel="noopener noreferrer">{t("View author in OpenAlex")}</a>{" "}
                  <button type="button" disabled={Boolean(busy)} onClick={() => chooseAuthor(author)}>
                    {t("View publications to import")}
                  </button>
                </article>
              ))}
            </>
          )}
          {result.search_by !== "name" && (
            <>
              <h3>{t("Publication candidates")}</h3>
              {works.length === 0 && <p>{t("No public works found for this author in the first OpenAlex page.")}</p>}
              {works.map((work) => (
                <article className="panel" key={work.id}>
                  <h4>{work.title}{work.year ? ` · ${work.year}` : ""}</h4>
                  <p className="muted">{[work.authors, work.venue, work.doi && `DOI: ${work.doi}`].filter(Boolean).join(" · ")}</p>
                  <p><a href={work.source_url} target="_blank" rel="noopener noreferrer">{t("View source in OpenAlex")}</a></p>
                  <p className="muted">{t("This index entry is a candidate, not proof that it belongs to you.")}</p>
                  <button type="button" disabled={Boolean(busy) || work.already_saved} onClick={() => addWork(work)}>
                    {work.already_saved ? t("Already saved") : busy === work.id ? t("Adding…") : t("Import into my publications")}
                  </button>
                </article>
              ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}
