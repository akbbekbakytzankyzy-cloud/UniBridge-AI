import React from "react";
import { Icon } from "./icons.jsx";
import { useI18n } from "./i18n.jsx";

const GUIDE = [
  {
    title: "Find any section fast",
    body: "Press Ctrl+K (Cmd+K on Mac) and type a page name. Use the arrow keys and Enter to open it.",
    where: "Anywhere in the portal",
  },
  {
    title: "Fill your faculty profile with AI",
    body: "Save your profile, then choose Auto-fill with AI. Select accepted imports or confirmed records, review the suggestions and fill the fields you want.",
    where: "My profile",
    faculty: true,
  },
  {
    title: "Review imported information",
    body: "Connect OneDrive or import a page in the desktop app. Review each snapshot before accepting it; accepted data can then be used for autofill.",
    where: "University accounts and imported data",
  },
  {
    title: "Chat with the AI assistant",
    body: "Open the assistant panel and ask a question. To include your records in a cloud request, allow sending them for this chat; otherwise the local model uses them on the server.",
    where: "Assistant button",
  },
  {
    title: "Create a task list",
    body: "Open Notifications, grant the data access you want, then create a task list from the selected day's emails. Review and save the draft.",
    where: "Dashboard and Task lists",
  },
  {
    title: "Generate a department form",
    body: "Save your profile first. Then generate a form from one of the templates and download it as CSV or JSON.",
    where: "Department forms",
    faculty: true,
  },
  {
    title: "Switch the colour theme",
    body: "Use the moon or sun button in the top bar. Your choice is remembered in this browser.",
    where: "Top bar",
  },
];

const FAQ = [
  {
    q: "Why are there no autofill suggestions?",
    a: "Autofill uses accepted imports and confirmed records. Review and accept a source first, then try again with an available AI model.",
  },
  {
    q: "Is my data sent to a cloud AI provider?",
    a: "Your question may go to the cloud model when available. Your saved records are sent only after you allow it for that chat; otherwise record-based answers use the local model on the server.",
  },
  {
    q: "Can I trust AI suggestions?",
    a: "Check each suggestion against its source. Only the fields you select are applied to your profile.",
  },
  {
    q: "Why does my profile not save?",
    a: "Fields marked * are required. If you see a revision conflict, reload the page and review your changes before saving again.",
  },
  {
    q: "Are my publications verified?",
    a: "No. Manual and imported records remain unverified until they are confirmed.",
  },
  {
    q: "Why are timetable and grades empty?",
    a: "They show data when courses have entries. AITU systems are not connected automatically, so records currently come from this portal.",
  },
  {
    q: "Can I export my information?",
    a: "Department forms use your saved profile and publications and can be downloaded as CSV or JSON.",
  },
  {
    q: "I forgot my password. What now?",
    a: "Self-service password reset is not available yet. Contact the portal administrator.",
  },
];

export function HelpPage({ teacher, navigate }) {
  const { t } = useI18n();
  const steps = GUIDE.filter((s) => teacher || !s.faculty);
  return (
    <>
      <header className="help-hero">
        <span className="help-hero-icon" aria-hidden="true">
          <Icon name="help" size={26} />
        </span>
        <div>
          <p className="eyebrow">{t("HELP CENTRE")}</p>
          <h1>{t("Guide and FAQ")}</h1>
          <p className="muted">{t("Short steps for common tasks and answers to frequent questions.")}</p>
        </div>
      </header>

      <section className="panel">
        <h2>{t("Quick guide")}</h2>
        <ol className="guide-steps">
          {steps.map((s, i) => (
            <li key={s.title} className="guide-step">
              <span className="guide-number">{i + 1}</span>
              <div>
                <h3>{t(s.title)}</h3>
                <p>{t(s.body)}</p>
                <small>{t("Where:")} <strong>{t(s.where)}</strong></small>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="panel">
        <h2>{t("Frequently asked questions")}</h2>
        <div className="faq">
          {FAQ.map((item) => (
            <details key={item.q} className="faq-item">
              <summary>{t(item.q)}</summary>
              <p>{t(item.a)}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="panel help-contact">
        <div>
          <h2>{t("Still need help?")}</h2>
          <p className="muted">{t("Open the section you are working in, or contact the portal administrator.")}</p>
        </div>
        <button type="button" className="secondary" onClick={() => navigate("Dashboard")}>
          {t("Back to dashboard")}
        </button>
      </section>
    </>
  );
}
