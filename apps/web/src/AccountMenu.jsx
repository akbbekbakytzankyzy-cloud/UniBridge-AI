import React, { useEffect, useRef, useState } from "react";
import { useI18n } from "./i18n.jsx";
import { Icon } from "./icons.jsx";
import { applyTheme, readTheme } from "./ui.jsx";

const LANGUAGES = [
  ["kk", "ҚАЗ"],
  ["ru", "РУС"],
  ["en", "EN"],
];

// Account menu opened from the sidebar footer, modelled on the account menu in Claude.
export function AccountMenu({ user, teacher, navigate, onTour, onSignOut, signingOut, tauri, onCheckUpdates }) {
  const { t, language, setLanguage } = useI18n();
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState(readTheme);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Keep the theme state in step with the topbar toggle.
  useEffect(() => {
    const sync = () => setTheme(readTheme());
    window.addEventListener("ub-theme-change", sync);
    return () => window.removeEventListener("ub-theme-change", sync);
  }, []);

  useEffect(() => {
    if (open) menuRef.current?.querySelector("button")?.focus();
  }, [open]);

  function onMenuKeyDown(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = Array.from(menuRef.current?.querySelectorAll("button:not([disabled])") || []);
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement);
    const next =
      event.key === "ArrowDown"
        ? items[(index + 1) % items.length]
        : items[(index - 1 + items.length) % items.length];
    next.focus();
  }

  function run(action) {
    setOpen(false);
    action();
  }

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem("ub-theme", next);
    } catch {
      // Storage can be blocked; the theme still switches for this visit.
    }
    setTheme(next);
    window.dispatchEvent(new Event("ub-theme-change"));
  }

  return (
    <div className="account-menu-root" ref={rootRef}>
      {open && (
        <div
          className="account-menu"
          role="menu"
          aria-label={t("Account")}
          ref={menuRef}
          onKeyDown={onMenuKeyDown}
        >
          <div className="account-menu-head">
            <strong>{user.name}</strong>
            <small>{user.email}</small>
          </div>

          <div className="account-menu-group">
            <button type="button" className="text-button" role="menuitem" onClick={() => run(() => navigate("My profile"))}>
              <Icon name="profile" size={18} />
              <span>{t("My profile")}</span>
            </button>
            <button type="button" className="text-button" role="menuitem" onClick={() => run(() => navigate("Data access"))}>
              <Icon name="shield" size={18} />
              <span>{t("Data access")}</span>
            </button>
          </div>

          <div className="account-menu-group">
            <div className="account-menu-row" role="group" aria-label={t("Language")}>
              <span className="account-menu-label">
                <Icon name="bulb" size={18} />
                <span>{t("Language")}</span>
              </span>
              <span className="account-menu-seg">
                {LANGUAGES.map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={language === code}
                    className={"text-button" + (language === code ? " is-on" : "")}
                    onClick={() => setLanguage(code)}
                  >
                    {label}
                  </button>
                ))}
              </span>
            </div>
            <button type="button" className="text-button" role="menuitemcheckbox" aria-checked={theme === "dark"} onClick={toggleTheme}>
              <Icon name="eye" size={18} />
              <span>{t("Dark theme")}</span>
              <span className={"account-menu-switch" + (theme === "dark" ? " is-on" : "")} aria-hidden="true" />
            </button>
          </div>

          <div className="account-menu-group">
            <button type="button" className="text-button" role="menuitem" onClick={() => run(() => navigate("Help & FAQ"))}>
              <Icon name="help" size={18} />
              <span>{t("Help & FAQ")}</span>
            </button>
            <button type="button" className="text-button" role="menuitem" onClick={() => run(onTour)}>
              <Icon name="ai" size={18} />
              <span>{t("Guided tour")}</span>
            </button>
            {tauri && (
              <button type="button" className="text-button" role="menuitem" onClick={() => run(onCheckUpdates)}>
                <Icon name="arrow" size={18} />
                <span>{t("Check for updates")}</span>
              </button>
            )}
          </div>

          <div className="account-menu-group">
            <button
              type="button"
              role="menuitem"
              className="text-button is-danger"
              disabled={signingOut}
              onClick={() => run(onSignOut)}
            >
              <Icon name="logout" size={18} />
              <span>{t("Sign out")}</span>
            </button>
          </div>
        </div>
      )}

      <button
        ref={triggerRef}
        type="button"
        className="text-button account-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="avatar">{user.name.slice(0, 1)}</span>
        <span className="account-trigger-text">
          <strong>{user.name}</strong>
          <small>{t(teacher ? "Faculty account" : "Student account")}</small>
        </span>
        <span className="account-trigger-chevron" aria-hidden="true">
          <Icon name="chevron" size={16} />
        </span>
      </button>
    </div>
  );
}
