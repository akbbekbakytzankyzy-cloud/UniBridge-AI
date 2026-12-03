import React, { useEffect, useState } from "react";
import { api } from "./api.js";
import { Icon } from "./icons.jsx";
import { useI18n } from "./i18n.jsx";

const EVENT_LABELS = {
  import: "Page snapshot awaiting review",
  accepted: "Accepted source snapshot",
  draft: "Extracted record awaiting confirmation",
  unverified: "Imported publication awaiting verification",
  confirmed: "Publication confirmed",
};

export function AcademicUpdates({ navigate }) {
  const { t, locale } = useI18n();
  const [items, setItems] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    api("/updates/activity")
      .then((data) => { if (active) setItems(data.items || []); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, []);

  return (
    <section className="panel academic-activity" aria-label={t("Academic updates")}>
      <div className="section-heading">
        <h2>{t("Academic updates")}</h2>
        <span className="muted">{t("From your saved sources")}</span>
      </div>
      {!items && !error && <p className="muted">{t("Checking your recent activity…")}</p>}
      {error && <p className="muted">{t("Recent activity could not be loaded. Try again later.")}</p>}
      {items?.length === 0 && (
        <div className="update-empty">
          <span className="empty-icon"><Icon name="research" size={26} /></span>
          <div>
            <h3>{t("No academic updates yet")}</h3>
            <p>{t("Imported pages, review drafts and publications will appear here with their sources.")}</p>
            <button type="button" className="text-button" onClick={() => navigate("Link attachment")}>
              {t("Review your linked sources")} <Icon name="arrow" size={15} />
            </button>
          </div>
        </div>
      )}
      {items?.length > 0 && (
        <ul className="academic-activity-list">
          {items.map((item) => {
            const isPublication = item.kind === "publication";
            const label = isPublication ? EVENT_LABELS[item.status]
              : item.kind === "import" && item.status === "accepted" ? EVENT_LABELS.accepted
                : EVENT_LABELS[item.kind];
            const date = new Date(item.created_at);
            return (
              <li key={`${item.kind}:${item.id}`}>
                <div className="academic-activity-icon"><Icon name={isPublication ? "research" : "records"} size={17} /></div>
                <div className="academic-activity-content">
                  <span className="academic-activity-kind">{t(label || "Academic record saved")}</span>
                  <strong>{item.title}</strong>
                  <small>{item.source} · {Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}</small>
                </div>
                <button type="button" className="secondary" onClick={() => navigate(isPublication ? "Publications" : "Link attachment")}>
                  {t("Review")}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
