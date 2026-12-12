import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { useI18n } from "./i18n.jsx";

const ACTIONS = { create: "Added", update: "Changed", delete: "Removed" };
const ENTITIES = { publication: "publication", name_variant: "name spelling" };

// The teacher's own change journal. Shows what changed and when, never the content.
export default function ActivityLog() {
  const { t } = useI18n();
  const [events, setEvents] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/faculty/audit?limit=50")
      .then((d) => setEvents(d.events))
      .catch((e) => setError(e.message));
  }, []);

  return (
    <section className="panel">
      <h2>{t("Change log")}</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {!events && !error && <p className="muted">{t("Loading…")}</p>}
      {events && events.length === 0 && <p className="muted">{t("No changes yet.")}</p>}
      {events && events.length > 0 && (
        <ul className="muted">
          {events.map((e, i) => (
            <li key={i}>
              {t(ACTIONS[e.action] || e.action)} {t(ENTITIES[e.entity] || e.entity)} · {new Date(e.created_at).toLocaleString()}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
