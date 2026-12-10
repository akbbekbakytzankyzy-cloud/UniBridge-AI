import { useMemo, useState } from "react";
import { useI18n } from "./i18n.jsx";

// Outlook / Teams style calendar: a mini month, a day or week time grid,
// overlapping events side by side, a "now" line and a details card.
const HOUR_PX = 56;
const TONES = [
  { bg: "#e8f0ff", ink: "#1d4ed8", bar: "#2563eb" },
  { bg: "#efeaff", ink: "#5b3fd0", bar: "#6d5dfc" },
  { bg: "#e3f6f3", ink: "#0f766e", bar: "#14b8a6" },
  { bg: "#fdf0e6", ink: "#b45309", bar: "#f59e0b" },
  { bg: "#fce9f2", ink: "#be185d", bar: "#ec4899" },
];

const pad = (n) => String(n).padStart(2, "0");
// Calendar days are plain YYYY-MM-DD strings in the viewer's local time.
const localKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (iso, n) => {
  const [y, m, d] = iso.split("-").map(Number);
  return localKey(new Date(y, m - 1, d + n));
};
const localMinutes = (iso) => {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
};
const toneFor = (code = "") => {
  let h = 0;
  for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
};

// Places overlapping events in side-by-side columns.
function layoutDay(items) {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const lanes = [];
  const placed = sorted.map((it) => {
    let lane = lanes.findIndex((end) => end <= it.start);
    if (lane === -1) {
      lanes.push(it.end);
      lane = lanes.length - 1;
    } else lanes[lane] = it.end;
    return { ...it, lane };
  });
  return placed.map((it) => {
    const group = placed.filter((o) => o.start < it.end && it.start < o.end);
    const count = Math.max(...group.map((o) => o.lane)) + 1;
    return { ...it, count };
  });
}

export default function WeekCalendar({ from, events, loading, error, onNavigate, onRemove, onNew, teacher }) {
  const { t, locale } = useI18n();
  const [view, setView] = useState("week");
  const [picked, setPicked] = useState(null);
  const [miniMonth, setMiniMonth] = useState(from.slice(0, 7));

  const days = useMemo(
    () => (view === "day" ? [from] : Array.from({ length: 7 }, (_, i) => addDays(from, i))),
    [from, view],
  );
  const today = localKey(new Date());
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  // Grid spans the working day, widened to include every visible event.
  const { startHour, endHour } = useMemo(() => {
    let lo = 8;
    let hi = 19;
    for (const e of events) {
      lo = Math.min(lo, Math.floor(localMinutes(e.starts_at) / 60));
      if (e.ends_at) hi = Math.max(hi, Math.ceil(localMinutes(e.ends_at) / 60));
    }
    return { startHour: Math.max(0, lo), endHour: Math.min(24, Math.max(hi, lo + 1)) };
  }, [events]);
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const gridHeight = hours.length * HOUR_PX;
  const toTop = (minutes) => ((minutes - startHour * 60) * HOUR_PX) / 60;

  const columns = days.map((day) => {
    const items = events
      .filter((e) => localKey(new Date(e.starts_at)) === day)
      .map((e) => {
        const start = localMinutes(e.starts_at);
        const end = e.ends_at ? Math.max(localMinutes(e.ends_at), start + 30) : start + 60;
        return { ...e, start, end };
      });
    return { day, items: layoutDay(items) };
  });

  const weekStart = from;
  const rangeLabel =
    view === "day"
      ? new Date(from + "T12:00:00").toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
      : `${new Date(weekStart + "T12:00:00").toLocaleDateString(locale, { day: "numeric", month: "short" })} – ${new Date(addDays(weekStart, 6) + "T12:00:00").toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}`;

  // Mini month
  const [my, mm] = miniMonth.split("-").map(Number);
  const firstOfMonth = new Date(my, mm - 1, 1);
  const leading = (firstOfMonth.getDay() + 6) % 7;
  const monthDays = new Date(my, mm, 0).getDate();
  const cells = Array.from({ length: Math.ceil((leading + monthDays) / 7) * 7 }, (_, i) => {
    const day = i - leading + 1;
    return day >= 1 && day <= monthDays ? localKey(new Date(my, mm - 1, day)) : null;
  });
  const weekdayLabels = Array.from({ length: 7 }, (_, i) =>
    new Date(2026, 0, 5 + i).toLocaleDateString(locale, { weekday: "short" }),
  );
  const shiftMonth = (n) => {
    const d = new Date(my, mm - 1 + n, 1);
    setMiniMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
  };
  const mondayOf = (key) => {
    const [y, m, d] = key.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    return addDays(key, -((date.getDay() + 6) % 7));
  };

  return (
    <div className="cal">
      <aside className="cal-side">
        <div className="cal-mini-head">
          <strong>
            {firstOfMonth.toLocaleDateString(locale, { month: "long", year: "numeric" })}
          </strong>
          <span>
            <button className="cal-btn" type="button" aria-label={t("Previous")} onClick={() => shiftMonth(-1)}>‹</button>
            <button className="cal-btn" type="button" aria-label={t("Next")} onClick={() => shiftMonth(1)}>›</button>
          </span>
        </div>
        <div className="cal-mini">
          {weekdayLabels.map((w) => (
            <small key={w}>{w}</small>
          ))}
          {cells.map((key, i) =>
            key ? (
              <button
                type="button"
                key={key}
                className={
                  "cal-btn cal-mini-day" +
                  (key === today ? " is-today" : "") +
                  (days.includes(key) ? " in-range" : "")
                }
                onClick={() => onNavigate(view === "day" ? key : mondayOf(key))}
              >
                {Number(key.slice(8))}
              </button>
            ) : (
              <span key={`e${i}`} />
            ),
          )}
        </div>
        <p className="cal-side-note">
          {teacher ? t("Classes you teach and classes you attend appear here.") : t("Your classes appear here.")}
        </p>
      </aside>

      <section className="cal-main">
        <header className="cal-bar">
          <button type="button" className="cal-btn cal-today" onClick={() => onNavigate(mondayOf(today))}>
            {t("Today")}
          </button>
          <span className="cal-nav">
            <button className="cal-btn" type="button" aria-label={t("Previous")} onClick={() => onNavigate(addDays(from, view === "day" ? -1 : -7))}>‹</button>
            <button className="cal-btn" type="button" aria-label={t("Next")} onClick={() => onNavigate(addDays(from, view === "day" ? 1 : 7))}>›</button>
          </span>
          <h2>{rangeLabel}</h2>
          {onNew && (
            <button type="button" className="cal-btn cal-new" onClick={onNew}>
              + {t("New")}
            </button>
          )}
          <div className="cal-views" role="tablist">
            {["day", "week"].map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                className={"cal-btn " + (view === v ? "is-on" : "")}
                onClick={() => setView(v)}
              >
                {v === "day" ? t("Day") : t("Week")}
              </button>
            ))}
          </div>
        </header>

        {error ? (
          <p role="alert" className="error">{error}</p>
        ) : loading ? (
          <p className="cal-status">{t("Loading schedule")}…</p>
        ) : null}

        <div className="cal-scroll">
          <div className="cal-head" style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))` }}>
            <span />
            {days.map((day) => {
              const d = new Date(day + "T12:00:00");
              return (
                <div key={day} className={"cal-dayhead" + (day === today ? " is-today" : "")}>
                  <small>{d.toLocaleDateString(locale, { weekday: "short" })}</small>
                  <strong>{d.getDate()}</strong>
                </div>
              );
            })}
          </div>
          <div className="cal-grid" style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))`, height: gridHeight }}>
            <div className="cal-hours">
              {hours.map((h) => (
                <span key={h} style={{ top: toTop(h * 60) }}>{pad(h)}:00</span>
              ))}
            </div>
            {columns.map(({ day, items }) => (
              <div key={day} className={"cal-col" + (day === today ? " is-today" : "")}>
                {hours.map((h) => (
                  <i key={h} style={{ top: toTop(h * 60) }} />
                ))}
                {day === today && nowMinutes >= startHour * 60 && nowMinutes <= endHour * 60 && (
                  <b className="cal-now" style={{ top: toTop(nowMinutes) }} />
                )}
                {items.map((e) => {
                  const tone = toneFor(e.code);
                  const width = 100 / e.count;
                  return (
                    <button
                      type="button"
                      key={e.id}
                      className="cal-event cal-btn"
                      style={{
                        top: toTop(e.start),
                        height: Math.max(28, toTop(e.end) - toTop(e.start) - 3),
                        left: `calc(${e.lane * width}% + 3px)`,
                        width: `calc(${width}% - 6px)`,
                        background: tone.bg,
                        color: tone.ink,
                        borderLeftColor: tone.bar,
                      }}
                      onClick={() => setPicked(picked?.id === e.id ? null : e)}
                    >
                      <strong>{e.title}</strong>
                      <small>
                        {pad(Math.floor(e.start / 60))}:{pad(e.start % 60)}
                        {e.room ? ` · ${e.room}` : ""}
                      </small>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {picked && (
          <div className="cal-card" role="dialog" aria-label={picked.title}>
            <div className="cal-card-head">
              <strong>{picked.title}</strong>
              <button type="button" className="text-button cal-btn" aria-label={t("Close")} onClick={() => setPicked(null)}>×</button>
            </div>
            <p>
              {new Date(picked.starts_at).toLocaleString(locale, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
            </p>
            <p>{picked.code} · {picked.session_type} · {picked.room || t("Room not assigned")}</p>
            {picked.editable && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  onRemove(picked);
                  setPicked(null);
                }}
              >
                {t("Remove")}
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
