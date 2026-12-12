import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { useToast } from "./ui.jsx";
import { Icon } from "./icons.jsx";
import { useI18n } from "./i18n.jsx";

// "What's new?": suggests publications found in the user's public ORCID record
// that are not in the portal yet. Nothing is added until the user says so.
export function UpdatesBanner({ user, navigate }) {
  const [state, setState] = useState(null);
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const { t, locale } = useI18n();

  const load = () =>
    api("/updates")
      .then((d) => setState(d))
      .catch(() => setState({ status: "unavailable" }));
  useEffect(() => {
    load();
  }, []);

  async function allowOrcid() {
    setBusy(true);
    try {
      await api("/tasks/access", { scope: "orcid_updates", granted: true }, "PUT");
      toast.success(t("ORCID updates are on. You can switch them off in Data access."));
      await load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  const works = (state?.new_works || []).filter((w) => !dismissed.has(w.put_code));
  const work = works[Math.min(index, works.length - 1)];
  const changes = (state?.changed_records || []).filter((c) => !dismissed.has(c.put_code));
  const change = changes[0];

  // Applies only the fields ORCID reports for a record the owner already has.
  async function applyChange() {
    if (!change) return;
    setBusy(true);
    try {
      await api("/updates/apply-change", { put_code: change.put_code });
      toast.success(t("Your publication was updated from ORCID."));
      setDismissed((s) => new Set(s).add(change.put_code));
      await load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function keepChange() {
    if (!change) return;
    setBusy(true);
    try {
      await api("/updates/dismiss", { put_code: change.put_code });
      setDismissed((s) => new Set(s).add(change.put_code));
      await load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function addWork() {
    if (!work) return;
    setBusy(true);
    try {
      await api("/updates/add", { put_code: work.put_code });
      toast.success(t("Added to your publications as unverified."), {
        label: t("Open in Publications"),
        onClick: () => navigate("Publications"),
      });
      setDismissed((s) => new Set(s).add(work.put_code));
      setIndex(0);
      await load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function skip() {
    if (!work) return;
    setBusy(true);
    try {
      await api("/updates/dismiss", { put_code: work.put_code });
      setDismissed((s) => new Set(s).add(work.put_code));
      setIndex(0);
      await load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!state) return null;

  const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
  const last = state.last_filled
    ? new Date(state.last_filled).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" })
    : null;

  return (
    <section className="updates-banner" aria-label={t("What's new?")}>
      <div className="updates-icon" aria-hidden="true">
        <Icon name="ai" size={22} />
      </div>
      <div className="updates-body">
        <h2>{t("What's new?")}</h2>

        {state.status === "consent_required" && (
          <>
            <p>
              {cap(t("allow the portal to check your public ORCID record. It will tell you about new works missing from your publications. Nothing is added without your answer."))}
            </p>
            <div className="updates-actions">
              <button type="button" onClick={allowOrcid} disabled={busy}>{t("Allow ORCID updates")}</button>
            </div>
          </>
        )}

        {state.status === "no_orcid" && (
          <>
            <p>{t("Add your ORCID iD in My profile to check for new works.")}</p>
            <div className="updates-actions">
              <button type="button" className="secondary" onClick={() => navigate("My profile")}>{t("Open My profile")}</button>
            </div>
          </>
        )}

        {state.status === "unavailable" && (
          <p>{t("ORCID is unavailable right now. The next scheduled check will retry.")}</p>
        )}

        {state.status === "ok" && !work && (
          <p>
            {t("No ORCID suggestions need review right now.")} {last && <>{" "}{t("Your last publication was added on")} {last}.</>}
          </p>
        )}

        {state.status === "ok" && work && (
          <>
            <p>
              {cap(t("your ORCID record has a publication missing from your list:"))} <strong>“{work.title}”</strong>
              {work.year ? ` (${work.year})` : ""}. {t("Review this public ORCID work before adding it as unverified.")}
            </p>
            <div className="updates-provenance">
              <span>{t("Source: public ORCID works")}</span>
              {work.doi && <span>DOI: {work.doi}</span>}
              {work.venue && <span>{work.venue}</span>}
              {state.checked_at && <span>{t("Last checked")}: {new Date(state.checked_at).toLocaleString(locale)}</span>}
              <a href={`https://orcid.org/${state.orcid}`} target="_blank" rel="noopener noreferrer">{t("Open ORCID source")}</a>
            </div>
            {works.length > 1 && (
              <div className="updates-pager">
                <button type="button" className="secondary" disabled={index === 0} onClick={() => setIndex((i) => i - 1)}>{t("Previous")}</button>
                <span>{index + 1} {t("of")} {works.length}</span>
                <button type="button" className="secondary" disabled={index >= works.length - 1} onClick={() => setIndex((i) => i + 1)}>{t("Next")}</button>
              </div>
            )}
            <div className="updates-actions">
              <button type="button" onClick={addWork} disabled={busy}>{t("Add as unverified")}</button>
              <button type="button" className="secondary" onClick={skip} disabled={busy}>{t("Dismiss suggestion")}</button>
            </div>
          </>
        )}

        {state.status === "ok" && change && (
          <>
            <p>
              {cap(t("your ORCID record changed a publication you already have."))}{" "}
              <strong>“{change.current.title}”</strong>{change.current.year ? ` (${change.current.year})` : ""}
            </p>
            <div className="updates-provenance">
              <span>{t("Now")}: {change.current.title}{change.current.year ? ` (${change.current.year})` : ""}</span>
              <span>{t("In ORCID")}: {change.incoming.title}{change.incoming.year ? ` (${change.incoming.year})` : ""}</span>
              {change.incoming.doi && <span>DOI: {change.incoming.doi}</span>}
            </div>
            {changes.length > 1 && <p className="muted">{t("More changes are waiting after this one.")}</p>}
            <div className="updates-actions">
              <button type="button" onClick={applyChange} disabled={busy}>{t("Update my record")}</button>
              <button type="button" className="secondary" onClick={keepChange} disabled={busy}>{t("Keep my version")}</button>
            </div>
          </>
        )}

        <div className="updates-sources">
          <span>{t("This check reads public ORCID works only. Imported pages and saved records appear in Academic updates below.")}</span>
        </div>
      </div>
    </section>
  );
}
