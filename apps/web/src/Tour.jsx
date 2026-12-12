import React, { useCallback, useEffect, useState } from "react";
import { useI18n } from "./i18n.jsx";

// Guided tour: highlights real elements in the portal one by one.
// Steps with `page` open that page first. Steps with `teacherOnly` are
// skipped for students. The last step has no target and points to the FAQ.
export const TOUR_STEPS = [
  {
    title: "Navigation",
    text: "All sections are grouped here. Click any item to open it.",
    target: ".sidebar nav",
    page: "Dashboard",
  },
  {
    title: "Quick search",
    text: "Find any section fast. Ctrl+K (Cmd+K on Mac) opens the same search.",
    target: ".global-search",
  },
  {
    title: "Theme",
    text: "Switch between the light and dark theme. Your choice is remembered.",
    target: ".theme-toggle",
  },
  {
    title: "AI assistant",
    text: "Ask a question. The assistant uses cloud AI when available and switches to a local model if needed.",
    target: ".assistant-fab",
  },
  {
    title: "AI autofill",
    text: "On your profile, press Auto-fill with AI to use accepted imports and confirmed records.",
    target: ".faculty-content button",
    page: "My profile",
    teacherOnly: true,
  },
  {
    title: "Review imported information",
    text: "Review imported snapshots before accepting them. Accepted data can be used for profile autofill.",
    target: null,
    page: "Link attachment",
  },
  {
    title: "Need this guide again?",
    text: "Press the ? button in the top bar at any time to start this tour.",
    target: ".help-button",
    page: "Dashboard",
  },
  {
    title: "That's the tour",
    text: "For details, go to the FAQ.",
    target: null,
  },
];

const CARD_WIDTH = 340;

export function GuidedTour({ open, steps, navigate, onClose, onOpenFaq }) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState(null);
  const step = steps[index];
  const last = index === steps.length - 1;

  useEffect(() => {
    if (open) setIndex(0);
  }, [open]);

  // Open the step's page, then find and highlight its target.
  useEffect(() => {
    if (!open || !step) return undefined;
    if (step.page) navigate(step.page);
    let frame;
    const locate = () => {
      const el = step.target ? document.querySelector(step.target) : null;
      if (!el) {
        setRect(null);
        return;
      }
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      frame = setTimeout(() => setRect(el.getBoundingClientRect()), 350);
    };
    const timer = setTimeout(locate, step.page ? 350 : 0);
    return () => {
      clearTimeout(timer);
      clearTimeout(frame);
    };
    // navigate is recreated on each render; the step index drives this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, index]);

  // Keep the highlight aligned while the page scrolls or resizes.
  useEffect(() => {
    if (!open || !step?.target) return undefined;
    const update = () => {
      const el = document.querySelector(step.target);
      if (el) setRect(el.getBoundingClientRect());
    };
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, step]);

  const next = useCallback(() => {
    if (last) onClose();
    else setIndex((i) => i + 1);
  }, [last, onClose]);
  const back = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.target instanceof Element && e.target.closest("input, textarea, select, button")) return;
      if (e.key === "ArrowRight" || e.key === "Enter") {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        back();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, next, back, onClose]);

  if (!open || !step) return null;

  const centred = !step.target || !rect;
  let style = {};
  let side = "below";
  let arrowX = 24;
  if (!centred) {
    const below = rect.bottom + 230 < window.innerHeight;
    side = below ? "below" : "above";
    const left = Math.min(
      Math.max(16, rect.left),
      window.innerWidth - CARD_WIDTH - 16,
    );
    arrowX = Math.min(
      Math.max(20, rect.left + rect.width / 2 - left - 7),
      CARD_WIDTH - 34,
    );
    style = below
      ? { top: rect.bottom + 18, left }
      : { top: Math.max(16, rect.top - 230), left };
  }

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-label={t("Guided tour")}>
      {centred ? (
        <div className="tour-dim" onMouseDown={onClose} />
      ) : (
        <div
          className="tour-spotlight"
          style={{
            top: rect.top - 8,
            left: rect.left - 8,
            width: rect.width + 16,
            height: rect.height + 16,
          }}
        />
      )}
      <div
        className={"tour-card" + (centred ? " is-centred" : "")}
        data-side={side}
        style={centred ? undefined : { ...style, "--arrow-x": arrowX + "px" }}
      >
        <div className="tour-head">
          <span className="tour-count">
            {t("Step")} {index + 1} {t("of")} {steps.length}
          </span>
          <button
            type="button"
            className="tour-close"
            aria-label={t("Close guide")}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <h3>{t(step.title)}</h3>
        <p>{t(step.text)}</p>
        {last && (
          <button
            type="button"
            className="tour-faq"
            onClick={() => {
              onOpenFaq();
            }}
          >
            {t("Open FAQ")}
          </button>
        )}
        <div className="tour-foot">
          <div className="tour-dots" aria-hidden="true">
            {steps.map((s, i) => (
              <span key={s.title} className={i === index ? "is-on" : ""} />
            ))}
          </div>
          <div className="tour-actions">
            <button type="button" className="secondary" onClick={onClose}>{t("Skip guide")}</button>
            <button
              type="button"
              className="secondary"
              onClick={back}
              disabled={index === 0}
            >
              {t("Back")}
            </button>
            <button type="button" onClick={next}>
              {t(last ? "Done" : "Next")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
