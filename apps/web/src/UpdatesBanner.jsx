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

  async function addWork() {
    setBusy(true);
    try {
      await api("/updates/add", { title: work.title, year: work.year, doi: work.doi, venue: work.venue || "" });
      toast.success(t("Added to your publications as unverified."));
      setDismissed((s) => new Set(s).add(work.put_code));
      setIndex(0);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  function skip() {
    setDismissed((s) => new Set(s).add(work.put_code));
    setIndex(0);
  }

  if (!state) return null;

  const name = user?.name || t("there");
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
              {name}, {t("allow the portal to check your public ORCID record. It will tell you about new works missing from your publications. Nothing is added without your answer.")}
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
          <p>{t("ORCID could not be reached right now. We will try again on your next visit.")}</p>
        )}

        {state.status === "ok" && !work && (
          <p>
            {name}, {t("nothing new in your ORCID record since you last checked.")} {last && <>{" "}{t("Your last publication was added on")} {last}.</>}
          </p>
        )}

        {state.status === "ok" && work && (
          <>
            <p>
              {name}, {t("your ORCID record has a publication missing from your list:")} <strong>“{work.title}”</strong>
              {work.year ? ` (${work.year})` : ""}. {last && <>{t("Your last publication was added on")} {last}. </>}{t("Add this publication to your list?")}
            </p>
            {works.length > 1 && (
              <div className="updates-pager">
                <button type="button" className="secondary" disabled={index === 0} onClick={() => setIndex((i) => i - 1)}>{t("Previous")}</button>
                <span>{index + 1} {t("of")} {works.length}</span>
                <button type="button" className="secondary" disabled={index >= works.length - 1} onClick={() => setIndex((i) => i + 1)}>{t("Next")}</button>
              </div>
            )}
            <div className="updates-actions">
              <button type="button" onClick={addWork} disabled={busy}>{t("Yes, add")}</button>
              <button type="button" className="secondary" onClick={skip}>{t("No, thanks")}</button>
            </div>
          </>
        )}

        <div className="updates-sources">
          <span>{t("Sources: ORCID (public works) · Scopus: not connected · LinkedIn: not connected")}</span>
        </div>
      </div>
    </section>
  );
}
