import React, { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { api } from "./api.js";
import { Icon } from "./icons.jsx";
import { CommandPalette, ThemeToggle } from "./ui.jsx";
import { GuidedTour, TOUR_STEPS } from "./Tour.jsx";
import { LanguageSelect, useI18n } from "./i18n.jsx";
import { AccountMenu } from "./AccountMenu.jsx";
import ConnectExtension from "./ConnectExtension.jsx";
import { extensionDownload } from "./extension-download.js";

const connectingBrowser = /^#ub-connect=[a-f0-9-]{36}$/.test(location.hash);

const lazyNamed = (load, name) =>
  lazy(() => load().then((module) => ({ default: module[name] })));
const FacultyWorkspace = lazy(() => import("./FacultyApp.jsx"));
const TeacherToday = lazyNamed(() => import("./TeachingTools.jsx"), "TeacherToday");
const Courses = lazy(() => import("./Courses.jsx"));
const HelpPage = lazyNamed(() => import("./Help.jsx"), "HelpPage");
const AutofillHistory = lazyNamed(() => import("./AutofillHistory.jsx"), "AutofillHistory");
const DataAccessPage = lazyNamed(() => import("./Tasks.jsx"), "DataAccessPage");
const NotificationsPanel = lazyNamed(() => import("./Tasks.jsx"), "NotificationsPanel");
const TaskListsPage = lazyNamed(() => import("./Tasks.jsx"), "TaskListsPage");
const UpdatesBanner = lazyNamed(() => import("./UpdatesBanner.jsx"), "UpdatesBanner");
const AcademicUpdates = lazyNamed(() => import("./AcademicUpdates.jsx"), "AcademicUpdates");
const UniversityAccounts = lazy(() => import("./UniversityAccounts.jsx"));
const loadPortalSection = (name) =>
  lazyNamed(() => import("./PortalSections.jsx"), name);
const AcademicRecords = loadPortalSection("AcademicRecords");
const AIWorkspace = loadPortalSection("AIWorkspace");
const ServiceRequests = loadPortalSection("ServiceRequests");
const StudentProfile = loadPortalSection("StudentProfile");
const Timetable = loadPortalSection("Timetable");
const facultyPages = ["My profile", "Publications", "Department forms"];
const externalLinks = [
  {
    name: "Digital University",
    short: "DU",
    url: "https://du.astanait.edu.kz/",
    description: "Official academic administration portal.",
  },
  {
    name: "AITU LMS",
    short: "LMS",
    url: "https://lms.astanait.edu.kz/",
    description: "Official Moodle learning environment.",
  },
  {
    name: "University website",
    short: "AITU",
    url: "https://astanait.edu.kz/",
    description: "University news, information and resources.",
  },
];
function PartnerLogos() {
  const { t } = useI18n();
  return (
    <div className="partner-logos" aria-label={t("Partner institutions")}>
      <img src="/brand/university-logo.png" alt="Astana IT University" onError={(e) => { e.currentTarget.style.display = "none"; }} />
      <img src="/brand/mit-logo.png" alt="MIT" onError={(e) => { e.currentTarget.style.display = "none"; }} />
    </div>
  );
}
function Brand({ caption = "DIGITAL CAMPUS", partners = true }) {
  return (
    <div className="brand">
      <span className="brand-symbol">
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <path d="M16 7.5 29 12.5 16 17.5 3 12.5Z" />
          <path d="M9 15v5.2c0 1.9 3.1 3.6 7 3.6s7-1.7 7-3.6V15" />
          <path d="M26.5 13.8V21" />
        </svg>
      </span>
      <div>
        UniBridge<span className="brand-ai">AI</span>
        <small>{caption}</small>
      </div>
      {partners && <PartnerLogos />}
    </div>
  );
}
function PasswordField({ label, name, autoComplete, placeholder, minLength }) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  return (
    <label>
      {t(label)}
      <span className="password-field">
        <input
          name={name}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          placeholder={t(placeholder)}
          minLength={minLength}
          maxLength={128}
          required
        />
        <button
          type="button"
          className="password-toggle"
          aria-label={t(visible ? "Hide password" : "Show password")}
          aria-pressed={visible}
          title={t(visible ? "Hide password" : "Show password")}
          onClick={() => setVisible((v) => !v)}
        >
          <Icon name={visible ? "eyeOff" : "eye"} size={18} />
        </button>
      </span>
    </label>
  );
}
function Login({ onLogin }) {
  const { t } = useI18n();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [mode, setMode] = useState("signin"),
    [registration, setRegistration] = useState(false);
  useEffect(() => {
    api("/auth/options")
      .then((o) => setRegistration(Boolean(o.registration)))
      .catch(() => setRegistration(false));
  }, []);
  const switchTo = (next) => {
    setMode(next);
    setError("");
  };
  async function submit(e) {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget));
    if (mode === "register" && v.password !== v.confirm)
      return setError(t("Passwords do not match."));
    setBusy(true);
    setError("");
    try {
      let data;
      let loginNotice = "";
      if (mode === "register") {
        data = await api("/auth/register", {
          name: v.name,
          email: v.email,
          password: v.password,
        });
      } else {
        try {
          data = await api("/auth/login", {
            email: v.email,
            password: v.password,
          });
        } catch (loginError) {
          const invoke = window.__TAURI_INTERNALS__?.invoke;
          if (loginError.message !== "Invalid email or password" || !invoke)
            throw loginError;
          let legacyUser;
          try {
            legacyUser = await invoke("verify_legacy_local_account", {
              email: v.email,
              password: v.password,
            });
          } catch {
            throw loginError;
          }
          if (legacyUser.role !== "student")
            throw new Error(
              "This previous local account needs an administrator to move it to the shared server.",
            );
          try {
            data = await api("/auth/register", {
              name: legacyUser.name,
              email: legacyUser.email,
              password: v.password,
            });
          } catch (migrationError) {
            if (migrationError.message.includes("already exists"))
              throw new Error(
                "A website account already uses this email. Sign in with that account's password; the local account was left unchanged.",
              );
            throw migrationError;
          }
          loginNotice =
            "Your previous local login now works on the website too. Older records remain saved on this device and have not been copied to the server.";
        }
      }
      onLogin(data.user, loginNotice);
    } catch (err) {
      setError(
        err.message === "Invalid input"
          ? "Check the fields: a valid email and a password of at least 12 characters are required."
          : err.message,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login">
      <section className="intro">
        <Brand />
        <div className="login-story">
          <h1>{t("Your university, in one place.")}</h1>
          <p>{t("Courses, records, research and campus services.")}</p>
        </div>
        <div className="login-bottom">{t("Astana IT University · prototype")}</div>
      </section>
      <section className="signin">
        <LanguageSelect />
        <p className="eyebrow">{t("WELCOME TO UNIBRIDGEAI")}</p>
        <h2>
          {mode === "register"
            ? t("Create your account")
            : mode === "forgot"
              ? t("Forgot your password?")
              : t("Sign in to your campus")}
        </h2>
        <p>
          {mode === "register"
            ? t("Student accounts can be created here. Teacher accounts are issued by an administrator.")
            : mode === "forgot"
              ? t("UniBridgeAI does not send password-reset emails yet.")
              : t("Access your personal academic workspace.")}
        </p>
        {mode === "forgot" ? (
          <div className="forgot-help">
            <p>
              {t("Ask the administrator of your UniBridgeAI installation to reset your password.")}
            </p>
            <p>
              {t("On your own computer (local version): stop the app, run")}{" "}
              <code>npm run local:reset-password</code> {t("in the project folder,")}
              {t("then start the app again. The new password is shown in the window and saved in")}{" "}<code>data/local-access.txt</code>.
            </p>
            <button type="button" onClick={() => switchTo("signin")}>
              {t("Back to sign in")}
              <Icon name="arrow" size={18} />
            </button>
          </div>
        ) : (
          <form key={mode} onSubmit={submit}>
            {mode === "register" && (
              <label>
                {t("Full name")}
                <input
                  name="name"
                  autoComplete="name"
                  placeholder={t("Your name")}
                  minLength={2}
                  maxLength={120}
                  required
                />
              </label>
            )}
            <label>
              {t("Email address")}
              <input
                name="email"
                type="email"
                autoComplete="username"
                placeholder={t("Your UniBridgeAI account email")}
                maxLength={254}
                required
              />
            </label>
            <PasswordField
              label={t("Password")}
              name="password"
              autoComplete={
                mode === "register" ? "new-password" : "current-password"
              }
              placeholder={mode === "register" ? t("At least 12 characters") : t("Enter your password")}
              minLength={mode === "register" ? 12 : undefined}
            />
            {mode === "register" && (
              <PasswordField
                label={t("Repeat password")}
                name="confirm"
                autoComplete="new-password"
                placeholder={t("Repeat the password")}
                minLength={12}
              />
            )}
            {mode === "signin" && (
              <button
                type="button"
                className="link-button forgot-link"
                onClick={() => switchTo("forgot")}
              >
                {t("Forgot password?")}
              </button>
            )}
            <button disabled={busy}>
              {busy
                ? mode === "register"
                  ? t("Creating account…")
                  : t("Signing in…")
                : mode === "register"
                  ? t("Create account")
                  : t("Sign in")}
              <Icon name="arrow" size={18} />
            </button>
          </form>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {mode !== "forgot" && registration && (
          <p className="switch-mode">
            {mode === "register" ? t("Already have an account?") : t("New to UniBridgeAI?")}{" "}
            <button
              type="button"
              className="link-button"
              onClick={() => switchTo(mode === "register" ? "signin" : "register")}
            >
              {mode === "register" ? t("Sign in") : t("Create an account")}
            </button>
          </p>
        )}
        <p className="signin-note">
          {t("One UniBridgeAI account works on the website and in the desktop app.")}
        </p>
        <div className="login-links">
          <a
            href="https://du.astanait.edu.kz/"
            target="_blank"
            rel="noreferrer"
          >
            {t("Official DU")} <Icon name="external" size={13} />
          </a>
          <a
            href="https://lms.astanait.edu.kz/"
            target="_blank"
            rel="noreferrer"
          >
            {t("Official LMS")} <Icon name="external" size={13} />
          </a>
          <a href={extensionDownload} download>{t("Chrome / Edge extension (ZIP)")}</a>
        </div>
      </section>
    </main>
  );
}
function Dashboard({ user, summary, navigate, onAssistant }) {
  const { t, locale } = useI18n();
  const teacher = user.role === "teacher";
  const stats = [
    {
      icon: "courses",
      label: teacher ? "Teaching courses" : "Enrolled courses",
      value: summary?.courses,
      page: "My courses",
      note: "UniBridgeAI records",
    },
    {
      icon: "calendar",
      label: "University timetable",
      value: summary ? summary.timetable_week : "—",
      page: "Timetable",
      note: "Events this week",
    },
    {
      icon: teacher ? "research" : "records",
      label: teacher ? "Publications" : "Academic record",
      value: teacher ? summary?.publications : summary?.records,
      page: teacher ? "Publications" : "Academic records",
      note: teacher ? "Your saved records" : "Published results",
    },
    {
      icon: "services",
      label: "Service drafts",
      value: summary?.requests,
      page: "Services & requests",
      note: "Private · not submitted",
    },
  ];
  const quick = [
    {
      icon: "calendar",
      name: "Timetable",
      page: "Timetable",
      text: "Plan your week",
    },
    {
      icon: "courses",
      name: "My courses",
      page: "My courses",
      text: "Learning materials",
    },
    {
      icon: "records",
      name: teacher ? "Department forms" : "Academic record",
      page: teacher ? "Department forms" : "Academic records",
      text: teacher ? "Reuse your information" : "View your results",
    },
    {
      icon: "services",
      name: "University services",
      page: "Services & requests",
      text: "Prepare a request",
    },
  ];
  return (
    <>
      <div className="page-heading dashboard-heading">
        <div>
          <p className="eyebrow">{t("YOUR DIGITAL UNIVERSITY")}</p>
          <h1>
            {t("Welcome back")}
            <span className="greeting-dot">.</span>
          </h1>
          <p>{t("Everything you need for your university day, in one place.")}</p>
        </div>
        <div className="today-label">
          <Icon name="calendar" />
          <span>
            {new Date().toLocaleDateString(locale, {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
          </span>
        </div>
      </div>
      {teacher && (
        <Suspense
          fallback={
            <section className="panel" aria-busy="true">
              <p className="muted">{t("Loading schedule")}</p>
            </section>
          }
        >
          <TeacherToday navigate={navigate} />
        </Suspense>
      )}
      {teacher && (
        <Suspense fallback={null}>
          <UpdatesBanner user={user} navigate={navigate} />
        </Suspense>
      )}
      <Suspense
        fallback={
          <section className="panel notifications" aria-busy="true">
            <p className="muted">{t("Loading…")}</p>
          </section>
        }
      >
        <NotificationsPanel navigate={navigate} />
      </Suspense>
      <section className="welcome-banner">
        <div>
          <span className="banner-label">{t("UNIBRIDGEAI CAMPUS WORKSPACE")}</span>
          <h2>{t("A more connected university experience.")}</h2>
          <p>{t("Your learning, academic records and university services — together.")}</p>
          <button onClick={() => navigate("My profile")}>
            {t("Open my profile")} <Icon name="arrow" size={17} />
          </button>
        </div>
        <div className="banner-art" aria-hidden="true">
          <span className="art-ring" />
          <div className="art-square one">
            <Icon name="courses" size={30} />
          </div>
          <div className="art-square two">
            <Icon name="research" size={24} />
          </div>
          <div className="art-square three">
            <Icon name="records" size={24} />
          </div>
          <span className="art-dot" />
        </div>
      </section>
      <div className="stats">
        {stats.map((s) => (
          <button
            className="stat-card"
            key={s.label}
            onClick={() => navigate(s.page)}
          >
            <div className="stat-top">
              <span>{t(s.label)}</span>
              <span className="stat-icon">
                <Icon name={s.icon} />
              </span>
            </div>
            <strong>{s.value ?? "—"}</strong>
            <small>{t(s.note)}</small>
          </button>
        ))}
      </div>
      <div className="dashboard-columns">
        <div>
          <section className="panel quick-panel">
            <div className="section-heading">
              <h2>{t("Quick access")}</h2>
              <span className="muted">{t("Your everyday tools")}</span>
            </div>
            <div className="quick-grid">
              {quick.map((q) => (
                <button
                  className="quick-item"
                  key={q.name}
                  onClick={() => navigate(q.page)}
                >
                  <span className="quick-icon">
                    <Icon name={q.icon} size={23} />
                  </span>
                  <strong>{t(q.name)}</strong>
                  <small>{t(q.text)}</small>
                </button>
              ))}
            </div>
          </section>
          {teacher && (
            <Suspense fallback={null}>
              <AcademicUpdates navigate={navigate} />
            </Suspense>
          )}
        </div>
        <div>
          <section className="ai-card">
            <span className="ai-card-icon">
              <Icon name="ai" size={26} />
            </span>
            <span className="tag">{t("AI assistant")}</span>
            <h2>{t("Your academic AI companion.")}</h2>
            <p>{t("Ask questions, draft text and discuss material you paste into the chat.")}</p>
            <button onClick={onAssistant}>
              {t("Open the AI assistant")} <Icon name="arrow" size={16} />
            </button>
            <small>{t("Chat with the configured AI model.")}</small>
          </section>
          <section className="panel connections-card">
            <div className="section-heading">
              <h2>{t("University resources")}</h2>
              <Icon name="link" size={18} />
            </div>
            {externalLinks.slice(0, 2).map((l) => (
              <a
                className="system-row"
                key={l.short}
                href={l.url}
                target="_blank"
                rel="noreferrer"
              >
                <span className="system-monogram">{l.short}</span>
                <span>
                  <strong>{l.name}</strong>
                  <small>{t("External reference")}</small>
                </span>
                <Icon name="external" size={15} />
              </a>
            ))}
          </section>
        </div>
      </div>
    </>
  );
}
function PlannedAcademicPage({ page }) {
  const { t } = useI18n();
  const details = {
    "Study plan": {
      icon: "records",
      title: "Study plan",
      description: "Your programme, curriculum and academic progress.",
      empty: "Your study plan is not available yet",
      text: "Programme modules, credits and prerequisites will be managed in UniBridgeAI. Curriculum setup is the next step.",
    },
    Registration: {
      icon: "courses",
      title: "Course registration",
      description: "Discover available disciplines and manage registration.",
      empty: "Course registration is being prepared",
      text: "The registration workflow will use the UniBridgeAI course catalogue, eligibility rules and enrollment windows.",
    },
    Library: {
      icon: "courses",
      title: "Library & resources",
      description:
        "A place for academic resources and university library services.",
      empty: "No library resources added yet",
      text: "The resource catalogue will bring learning materials and approved research links together.",
    },
    "Thesis & advising": {
      icon: "research",
      title: "Thesis & advising",
      description: "Your research topic, supervisor and advising information.",
      empty: "No advising records yet",
      text: "Thesis topics, supervisors and advising milestones will be managed in this workspace.",
    },
  };
  const d = details[page];
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">{t("ACADEMICS")}</p>
          <h1>{t(d.title)}</h1>
          <p>{t(d.description)}</p>
        </div>
      </div>
      <section className="empty-state">
        <div className="empty-icon"><Icon name={d.icon} size={30} /></div>
        <h3>{t(d.empty)}</h3>
        <p>{t(d.text)}</p>
      </section>
    </>
  );
}
export default function PortalApp() {
  const { t } = useI18n();
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantVisited, setAssistantVisited] = useState(false);
  const openAssistant = () => {
    setAssistantVisited(true);
    setAssistantOpen(true);
  };
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && setAssistantOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [user, setUser] = useState(null),
    [loading, setLoading] = useState(true),
    [page, setPage] = useState(() =>
      location.hash === "#data-access" ? "Data access" :
      new URLSearchParams(window.location.search).has("onedrive")
        ? "Link attachment"
        : "Dashboard",
    ),
    [summary, setSummary] = useState(null),
    [error, setError] = useState(""),
    [search, setSearch] = useState(""),
    [menu, setMenu] = useState(false),
    [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
      try {
        return localStorage.getItem("ub-sidebar-collapsed") === "true";
      } catch {
        return false;
      }
    }),
    [collapsed, setCollapsed] = useState(() => {
      try {
        return JSON.parse(localStorage.getItem("ub-nav-collapsed") || "{}");
      } catch {
        return {};
      }
    }),
    [dirty, setDirty] = useState(false),
    [signingOut, setSigningOut] = useState(false),
    [sessionNotice, setSessionNotice] = useState(""),
    [paletteOpen, setPaletteOpen] = useState(false),
    [tourOpen, setTourOpen] = useState(false),
    [facultyVisited, setFacultyVisited] = useState(false),
    [taskListId, setTaskListId] = useState(null);
  const [remoteChange, setRemoteChange] = useState(false);
  useEffect(() => {
    api("/auth/me")
      .then((d) => setUser(d.user))
      .catch((e) => {
        if (!["Sign in required", "Session expired"].includes(e.message))
          setError(
            "Cannot reach the campus service. Please check that the backend is running.",
          );
      })
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (!user?.id || connectingBrowser) return;
    try {
      if (localStorage.getItem(`ub-tour-seen:${user.id}`) !== "1") {
        localStorage.setItem(`ub-tour-seen:${user.id}`, "1");
        setTourOpen(true);
      }
    } catch {
      // Private browsing may deny storage; the guide is still available via ?.
    }
  }, [user?.id]);
  const closeTour = () => {
    setTourOpen(false);
    if (user?.id) {
      try { localStorage.setItem(`ub-tour-seen:${user.id}`, "1"); } catch { /* optional preference */ }
    }
  };
  useEffect(() => {
    if (!user) return;
    const events = new EventSource("/api/events");
    const changed = () => setRemoteChange(true);
    events.addEventListener("changed", changed);
    return () => events.close();
  }, [user]);
  useEffect(() => {
    if (!user) return;
    let active = true;
    api("/portal/summary")
      .then((d) => {
        if (active) setSummary(d.summary);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [user, page]);
  useEffect(() => {
    const handler = (e) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  const onCourseCount = useCallback(
    (count) => setSummary((s) => ({ ...s, courses: count })),
    [],
  );
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const navigate = (name, listId) => {
    if (listId) setTaskListId(listId);
    if (facultyPages.includes(name)) setFacultyVisited(true);
    setPage(name);
    setSearch("");
    setMenu(false);
    setError("");
  };
  const teacher = user?.role === "teacher";
  const groups = [
    {
      title: "WORKSPACE",
      items: [
        ["Dashboard", "dashboard"],
        ["Task lists", "check"],
      ],
    },
    {
      title: "ACADEMICS",
      items: [
        ["My courses", "courses"],
        ["Timetable", "calendar"],
        ["Academic records", "records"],
      ],
    },
    {
      title: teacher ? "FACULTY" : "PERSONAL",
      items: [
        ["My profile", "profile"],
        ["Link attachment", "link"],
        ["Data access", "shield"],
        ...(teacher
          ? [
              ["Publications", "research"],
              ["Department forms", "records"],
              ["Autofill history", "records"],
            ]
          : []),
      ],
    },
    {
      title: "CAMPUS",
      items: [
        ["Services & requests", "services"],
      ],
    },
    {
      title: "SUPPORT",
      items: [["Help & FAQ", "help"]],
    },
  ];
  // Remember which sections the user collapsed; the section with the open page stays open.
  const toggleGroup = (title) => {
    const next = { ...collapsed, [title]: !collapsed[title] };
    try {
      localStorage.setItem("ub-nav-collapsed", JSON.stringify(next));
    } catch {
      /* storage unavailable: the choice lasts for this session only */
    }
    return next;
  };
  const pageLabel = (p) =>
    p === "Academic records" ? (teacher ? "Gradebook" : "Academic record") : p;
  const matches = groups
    .flatMap((g) => g.items)
    .filter(([name]) =>
      t(pageLabel(name)).toLowerCase().includes(search.toLowerCase()),
    );
  if (loading)
    return (
      <main className="loading">
        <Brand />
        <p>{t("Opening your campus workspace…")}</p>
      </main>
    );
  if (!user)
    return (
      <>
        {error && (
          <div className="connection-error" role="alert">
            {error}
          </div>
        )}
        <Login
          onLogin={(u, message) => {
            setUser(u);
            setSessionNotice(message || "");
            setPage("Dashboard");
            setSummary(null);
            setError("");
          }}
        />
      </>
    );
  if (connectingBrowser) return <ConnectExtension user={user} />;
  const navToggleLabel = sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar";
  function toggleNav() {
    if (window.matchMedia("(max-width: 900px)").matches) {
      setMenu(!menu);
      return;
    }
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    try {
      localStorage.setItem("ub-sidebar-collapsed", String(next));
    } catch {
      // The collapsed state still works until this page is closed.
    }
  }
  return (
    <div className={"shell" + (assistantOpen ? " assistant-open" : "") + (sidebarCollapsed ? " sidebar-collapsed" : "")}>
      <aside className={"sidebar " + (menu ? "is-open" : "") + (sidebarCollapsed ? " is-collapsed" : "")}>
        <div className="sidebar-head">
          <button
            type="button"
            className="icon-button sidebar-toggle"
            aria-label={t(navToggleLabel)}
            aria-expanded={!sidebarCollapsed}
            title={t(navToggleLabel)}
            onClick={toggleNav}
          >
            <Icon name="menu" />
          </button>
          <Brand caption="DIGITAL CAMPUS" partners={false} />
        </div>
        <nav aria-label={t("Main navigation")}>
          {groups.map((g) => {
            const open = sidebarCollapsed || search ? true : !collapsed[g.title];
            const holdsPage = g.items.some(([name]) => name === page);
            return (
            <div
              className={"nav-group" + (open ? " is-open" : " is-collapsed") + (holdsPage ? " has-active" : "")}
              key={g.title}
            >
              <button
                type="button"
                className="nav-label nav-toggle"
                aria-expanded={open}
                aria-controls={"nav-" + g.title}
                onClick={() => setCollapsed(toggleGroup(g.title))}
              >
                <span>{t(g.title)}</span>
                <Icon name="chevron" size={14} />
              </button>
              <div id={"nav-" + g.title} hidden={!open}>
              {g.items.map(([name, icon]) => (
                <button
                  key={name}
                  className={"nav " + (page === name ? "active" : "")}
                  aria-current={page === name ? "page" : undefined}
                  title={sidebarCollapsed ? t(pageLabel(name)) : undefined}
                  onClick={() => navigate(name)}
                >
                  <Icon name={icon} size={18} />
                  <span>{t(pageLabel(name))}</span>
                </button>
              ))}
              </div>
            </div>
            );
          })}
        </nav>
        <div className="app-credit">{t("Developed by Gulnara Abitova. Created within the AI and Data Science Course of MIT.")}</div>
        <div className="sidebar-footer">
          <AccountMenu
            user={user}
            teacher={teacher}
            navigate={navigate}
            onTour={() => setTourOpen(true)}
            signingOut={signingOut}
            tauri={"__TAURI_INTERNALS__" in window}
            onCheckUpdates={() =>
              import("@tauri-apps/api/core").then(({ invoke }) =>
                invoke("check_for_updates").catch((e) => setError(String(e))),
              )
            }
            onSignOut={async () => {
              if (
                dirty &&
                !window.confirm(t("Discard unsaved profile changes and sign out?"))
              )
                return;
              setSigningOut(true);
              try {
                await api("/auth/logout", {});
                document.dispatchEvent(new Event("ub-logout"));
                setUser(null);
                setDirty(false);
                setSummary(null);
              } catch (e) {
                setError(e.message);
              } finally {
                setSigningOut(false);
              }
            }}
          />
        </div>
      </aside>
      {menu && (
        <button
          className="menu-overlay"
          aria-label={t("Close navigation")}
          onClick={() => setMenu(false)}
        />
      )}
      <GuidedTour
        open={tourOpen}
        steps={TOUR_STEPS.filter((s) => teacher || !s.teacherOnly)}
        navigate={navigate}
        onClose={closeTour}
        onOpenFaq={() => {
          closeTour();
          navigate("Help & FAQ");
        }}
      />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        items={groups.flatMap((g) =>
          g.items.map(([name, icon]) => ({
            id: name.replace(/\W+/g, "-").toLowerCase(),
            label: t(pageLabel(name)),
            group: t(g.title),
            icon,
            run: () => navigate(name),
          })),
        )}
      />
      <div className="main-column">
        <header className="topbar">
          <button
            type="button"
            className="icon-button menu-toggle topbar-toggle"
            aria-label={t("Toggle navigation")}
            aria-expanded={menu}
            title={t("Toggle navigation")}
            onClick={toggleNav}
          >
            <Icon name="menu" />
          </button>
          <PartnerLogos />
          <div className="breadcrumb">
            {t("Campus")} <span>/</span> <strong>{t(pageLabel(page))}</strong>
          </div>
          <div className="global-search">
            <Icon name="search" size={18} />
            <input
              aria-label={t("Find a section")}
              placeholder={t("Find a section…")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setSearch("");
              }}
            />
            {search && (
              <div className="search-results">
                {matches.length ? (
                  matches.map(([name, icon]) => (
                    <button
                      key={name}
                      type="button"
                      className="text-button search-result"
                      onClick={() => {
                        setSearch("");
                        navigate(name);
                      }}
                    >
                      <Icon name={icon} size={16} />
                      {t(pageLabel(name))}
                    </button>
                  ))
                ) : (
                  <p>{t("No matching section")}</p>
                )}
              </div>
            )}
          </div>
          <LanguageSelect />
          <span className="avatar top-avatar">{user.name.slice(0, 1)}</span>
                  <button
            type="button"
            className="icon-button help-button"
            aria-label={t("Start guided tour")}
            title={t("Guided tour")}
            onClick={() => setTourOpen(true)}
          >
            <Icon name="help" size={18} />
          </button>
          <ThemeToggle />
        </header>
        <main className="workspace">
          {remoteChange && (
            <div role="status" className="notice sync-notice">
              <span>{t("New changes are available. Refresh when ready.")}</span>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  if (window.confirm(t("Refresh now? Unsaved changes on this page will be lost.")))
                    window.location.reload();
                }}
              >
                {t("Refresh")}
              </button>
            </div>
          )}
          {sessionNotice && (
            <p role="status" className="notice">
              {sessionNotice}
            </p>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <Suspense
            fallback={
              <p className="loading" role="status">
                {t("Opening your campus workspace…")}
              </p>
            }
          >
          {page === "Dashboard" && (
            <Dashboard
              user={user}
              summary={summary}
              navigate={navigate}
              onAssistant={openAssistant}
            />
          )}
          {page === "My courses" && (
            <Courses user={user} onCount={onCourseCount} />
          )}
          {page === "Timetable" && <Timetable user={user} navigate={navigate} />}
          {page === "Academic records" && <AcademicRecords user={user} navigate={navigate} />}
          {page === "Services & requests" && <ServiceRequests />}
          {page === "Link attachment" && <UniversityAccounts />}
          {page === "Data access" && <DataAccessPage teacher={teacher} />}
          {page === "Autofill history" && teacher && <AutofillHistory />}
          {page === "Task lists" && (
            <TaskListsPage listId={taskListId} navigate={navigate} />
          )}
          {page === "Help & FAQ" && (
            <HelpPage teacher={teacher} navigate={navigate} />
          )}
          {[
            "Study plan",
            "Registration",
            "Library",
            "Thesis & advising",
          ].includes(page) && <PlannedAcademicPage page={page} />}
          {teacher && facultyVisited ? (
            <div hidden={!facultyPages.includes(page)}>
              <Suspense
                fallback={
                  <p className="loading" role="status">
                    {t("Opening your campus workspace…")}
                  </p>
                }
              >
                <FacultyWorkspace
                  user={user}
                  tab={facultyPages.includes(page) ? page : "My profile"}
                  visible={facultyPages.includes(page)}
                  onDirtyChange={setDirty}
                />
              </Suspense>
            </div>
          ) : (
            !teacher && page === "My profile" && <StudentProfile user={user} />
          )}
          </Suspense>
          <footer className="workspace-footer">
            <span>UniBridgeAI · {t("University platform")}</span>
            <span>{t("Independent platform · AI assistance")}</span>
          </footer>
        </main>
      </div>
      {!assistantOpen && (
        <button
          type="button"
          className="assistant-fab"
          aria-controls="assistant-panel"
          onClick={openAssistant}
        >
          <img className="assistant-avatar-img" src="/brand/assistant-avatar.png" alt="" width="28" height="28" />
          <span>{t("Assistant")}</span>
        </button>
      )}
      <aside
        id="assistant-panel"
        className="assistant-drawer"
        aria-label={t("AI assistant")}
        hidden={!assistantOpen}
      >
        {assistantVisited && (
          <Suspense
            fallback={
              <p className="loading" role="status">
                {t("Opening your campus workspace…")}
              </p>
            }
          >
            <AIWorkspace
              teacher={teacher}
              page={page}
              onClose={() => setAssistantOpen(false)}
            />
          </Suspense>
        )}
      </aside>
    </div>
  );
}
