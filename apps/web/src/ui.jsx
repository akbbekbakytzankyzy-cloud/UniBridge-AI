import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Icon } from "./icons.jsx";
import { useI18n } from "./i18n.jsx";

// ---------- Toasts ----------
const noopToast = { success() {}, error() {}, info() {} };
const ToastContext = createContext(noopToast);

export function ToastProvider({ children }) {
  const { t } = useI18n();
  const [items, setItems] = useState([]);
  const nextId = useRef(1);
  const dismiss = useCallback(
    (id) => setItems((list) => list.filter((t) => t.id !== id)),
    [],
  );
  const push = useCallback(
    (message, tone, action) => {
      const id = nextId.current++;
      setItems((list) => [...list.slice(-2), { id, message, tone, action }]);
      setTimeout(() => dismiss(id), 4200);
    },
    [dismiss],
  );
  // Optional action, e.g. { label, onClick }: clicking the message runs it and closes the toast.
  const value = useMemo(
    () => ({
      success: (m, action) => push(m, "success", action),
      error: (m) => push(m, "error"),
      info: (m) => push(m, "info"),
    }),
    [push],
  );
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={"toast " + item.tone} role="status">
            <span className="toast-dot" aria-hidden="true" />
            {item.action ? (
              <button
                type="button"
                className="toast-link"
                onClick={() => {
                  dismiss(item.id);
                  item.action.onClick();
                }}
              >
                <span>{item.message}</span>
                <span className="toast-link-hint">{item.action.label}</span>
              </button>
            ) : (
              <span>{item.message}</span>
            )}
            <button
              type="button"
              className="toast-close"
              aria-label={t("Dismiss")}
              onClick={() => dismiss(item.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

// ---------- Skeleton loaders ----------
export function Skeleton({ lines = 3, label = "Loading" }) {
  return (
    <div className="skeleton-block" role="status" aria-label={label}>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="skeleton-line" style={{ width: `${92 - i * 14}%` }} />
      ))}
    </div>
  );
}

// ---------- Theme ----------
const MOON = "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z";
const SUN =
  "M12 4V2M12 22v-2M4.9 4.9 3.5 3.5M20.5 20.5l-1.4-1.4M4 12H2M22 12h-2M4.9 19.1l-1.4 1.4M20.5 3.5l-1.4 1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z";

export function readTheme() {
  try {
    return localStorage.getItem("ub-theme") === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
}

export function ThemeToggle() {
  const { t } = useI18n();
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    const sync = () => setTheme(readTheme());
    window.addEventListener("ub-theme-change", sync);
    return () => window.removeEventListener("ub-theme-change", sync);
  }, []);
  function toggle() {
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
  const dark = theme === "dark";
  return (
    <button
      type="button"
      className="icon-button theme-toggle"
      aria-label={t(dark ? "Switch to light theme" : "Switch to dark theme")}
      title={t(dark ? "Light theme" : "Dark theme")}
      onClick={toggle}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={dark ? SUN : MOON} />
      </svg>
    </button>
  );
}

// ---------- Command palette (Ctrl/Cmd + K) ----------
export function CommandPalette({ open, onClose, items }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(
      (i) =>
        !q ||
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        t(i.label).toLowerCase().includes(q) ||
        t(i.group).toLowerCase().includes(q),
    );
  }, [items, query, t]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  if (!open) return null;

  const choose = (item) => {
    item.run();
    onClose();
  };
  const onKey = (e) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter" && results[active]) choose(results[active]);
  };

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label={t("Quick navigation")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="palette-search">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            placeholder={t("Go to a section…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={
              results[active] ? "pal-" + results[active].id : undefined
            }
          />
          <kbd>Esc</kbd>
        </div>
        <ul id="palette-list" role="listbox" className="palette-list">
          {results.map((item, i) => (
            <li
              key={item.id}
              id={"pal-" + item.id}
              role="option"
              aria-selected={i === active}
              className={"palette-item" + (i === active ? " is-active" : "")}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(item)}
            >
              <span className="palette-icon">
                <Icon name={item.icon} size={17} />
              </span>
              <span>{t(item.label)}</span>
              <small>{t(item.group)}</small>
            </li>
          ))}
          {!results.length && <li className="palette-empty">{t("No matching section")}</li>}
        </ul>
      </div>
    </div>
  );
}

// Shows a success message as a toast whenever it changes.
export function useNoticeToast(notice) {
  const toast = useToast();
  useEffect(() => {
    if (notice) toast.success(notice);
  }, [notice, toast]);
  return null;
}
