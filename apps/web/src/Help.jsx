import React from "react";
import { Icon } from "./icons.jsx";

const GUIDE = [
  {
    title: "Find any section fast",
    body: "Press Ctrl+K (Cmd+K on Mac) and type a page name. Use the arrow keys and Enter to open it.",
    where: "Anywhere in the portal",
  },
  {
    title: "Fill your faculty profile with AI",
    body: "Open My profile. Enter your name in the web search box, then press Autofill with AI. Review each suggestion, press Apply, and then Save profile.",
    where: "My profile, top of the page",
    faculty: true,
  },
  {
    title: "Add a publication from a DOI",
    body: "Paste a DOI into Fill from a DOI and press Fill form. Check the fields, then press Add publication. The record stays unverified.",
    where: "Publications, first card",
    faculty: true,
  },
  {
    title: "Import your works by ORCID",
    body: "Enter an ORCID or OpenAlex ID, press Find works, tick the works you want and press Import selected.",
    where: "Publications, second card",
    faculty: true,
  },
  {
    title: "Chat with the AI workspace",
    body: "Choose a local model and type your question. Enter sends, Shift+Enter starts a new line. Use Copy under a reply to keep it.",
    where: "AI workspace",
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
    q: "Why is web search not working?",
    a: "Web search needs a search key on the server and a local AI model. If you see \"not configured\", ask your administrator. DOI and ORCID lookups do not need a key.",
  },
  {
    q: "Is my data sent to the internet?",
    a: "Only the search terms you enter are sent to public sources: a name for web search, a DOI, or an ORCID. Your saved records and documents are not sent.",
  },
  {
    q: "Can I trust AI suggestions?",
    a: "Not automatically. Every suggestion shows its source link and is only applied when you press Apply. Check it against the source before you save.",
  },
  {
    q: "Why does my profile not save?",
    a: "Fields marked * are required. If you see \"changed in another session\", reload the page and enter your changes again.",
  },
  {
    q: "Are my publications verified?",
    a: "No. Manual and imported records are marked unverified until they are confirmed.",
  },
  {
    q: "Why are timetable and grades empty?",
    a: "They show data only when your courses have entries. The university system is not connected yet, so records come from the portal itself.",
  },
  {
    q: "Can I export my information?",
    a: "Yes. Department forms create a snapshot of your saved profile and publications, which you can download as CSV or JSON.",
  },
  {
    q: "I forgot my password. What now?",
    a: "Self-service reset is not available yet. Contact the portal administrator for a new password.",
  },
];

export function HelpPage({ teacher, navigate }) {
  const steps = GUIDE.filter((s) => teacher || !s.faculty);
  return (
    <>
      <header className="help-hero">
        <span className="help-hero-icon" aria-hidden="true">
          <Icon name="help" size={26} />
        </span>
        <div>
          <p className="eyebrow">HELP CENTRE</p>
          <h1>Guide and FAQ</h1>
          <p className="muted">
            Short steps for the most common tasks, and answers to frequent questions.
          </p>
        </div>
      </header>

      <section className="panel">
        <h2>Quick guide</h2>
        <ol className="guide-steps">
          {steps.map((s, i) => (
            <li key={s.title} className="guide-step">
              <span className="guide-number">{i + 1}</span>
              <div>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
                <small>
                  Where: <strong>{s.where}</strong>
                </small>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="panel">
        <h2>Frequently asked questions</h2>
        <div className="faq">
          {FAQ.map((item) => (
            <details key={item.q} className="faq-item">
              <summary>{item.q}</summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="panel help-contact">
        <div>
          <h2>Still need help?</h2>
          <p className="muted">
            Open the section you are working in, or contact the portal administrator.
          </p>
        </div>
        <button type="button" className="secondary" onClick={() => navigate("Dashboard")}>
          Back to dashboard
        </button>
      </section>
    </>
  );
}
