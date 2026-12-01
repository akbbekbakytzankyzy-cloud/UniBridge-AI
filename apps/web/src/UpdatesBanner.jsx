import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { useToast } from "./ui.jsx";
import { Icon } from "./icons.jsx";

// "What's new?": suggests publications found in the user's public ORCID record
// that are not in the portal yet. Nothing is added until the user says so.
export function UpdatesBanner({ user, navigate }) {
  const [state, setState] = useState(null);
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState(new Set());
  const [own, setOwn] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();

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
      toast.success("ORCID updates are on. You can switch them off in Data access.");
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
      toast.success("Added to your publications as unverified.");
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
    setOwn(false);
    setNote("");
    setIndex(0);
  }

  if (!state) return null;

  const name = user?.name || "there";
  const last = state.last_filled
    ? new Date(state.last_filled).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })
    : "not yet";

  return (
    <section className="updates-banner" aria-label="What's new">
      <div className="updates-icon" aria-hidden="true">
        <Icon name="ai" size={22} />
      </div>
      <div className="updates-body">
        <h2>What's new?</h2>

        {state.status === "consent_required" && (
          <>
            <p>
              {name}, allow the portal to check your public ORCID record. It will tell you about new works that are not in your
              publication list yet. Nothing is added without your answer.
            </p>
            <div className="updates-actions">
              <button type="button" onClick={allowOrcid} disabled={busy}>Allow ORCID updates</button>
            </div>
          </>
        )}

        {state.status === "no_orcid" && (
          <>
            <p>Add your ORCID iD in My profile, and this banner will start checking it for new works.</p>
            <div className="updates-actions">
              <button type="button" className="secondary" onClick={() => navigate("My profile")}>Open My profile</button>
            </div>
          </>
        )}

        {state.status === "unavailable" && (
          <p>ORCID could not be reached right now. This will be checked again on your next visit.</p>
        )}

        {state.status === "ok" && !work && (
          <p>
            {name}, nothing new in your ORCID record since you last checked. Your last publication was added on {last}.
          </p>
        )}

        {state.status === "ok" && work && (
          <>
            <p>
              {name}, your ORCID record has a publication <strong>“{work.title}”</strong>
              {work.year ? ` (${work.year})` : ""} that is not in your publication list yet. Your last publication was added on {last}.
              Add “{work.title}” to your publications list?
            </p>
            {works.length > 1 && (
              <div className="updates-pager">
                <button type="button" className="secondary" disabled={index === 0} onClick={() => setIndex((i) => i - 1)}>Previous</button>
                <span>{index + 1} of {works.length}</span>
                <button type="button" className="secondary" disabled={index >= works.length - 1} onClick={() => setIndex((i) => i + 1)}>Next</button>
              </div>
            )}
            {own ? (
              <form
                className="updates-own"
                onSubmit={(e) => {
                  e.preventDefault();
                  toast.success("Thanks, noted. Your answer is not stored.");
                  skip();
                }}
              >
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} placeholder="Tell us what to do with this work…" />
                <div className="updates-actions">
                  <button type="button" className="secondary" onClick={() => setOwn(false)}>Back</button>
                  <button disabled={!note.trim()}>Send</button>
                </div>
              </form>
            ) : (
              <div className="updates-actions">
                <button type="button" onClick={addWork} disabled={busy}>Yes, add</button>
                <button type="button" className="secondary" onClick={skip}>No, thanks</button>
                <button type="button" className="secondary" onClick={() => setOwn(true)}>Own answer</button>
              </div>
            )}
          </>
        )}

        <div className="updates-sources">
          <span>Sources: ORCID (public works) · Scopus: not connected · LinkedIn: not connected</span>
        </div>
      </div>
    </section>
  );
}
