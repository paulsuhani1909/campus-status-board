import { useState } from "react";
import Face from "./Face.jsx";
import Sparkline from "./Sparkline.jsx";
import { LABELS, TREND, UNKNOWN_COLOR, VS_TEXT, levelColor, levelFromCount, mmss, timeAgo, verdictAtLevel, verdictFor } from "./labels.js";

export default function PlaceCard({ place, status, history, now, cooldownUntil, onReport }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const isCount = place.capacity != null;
  const hasLevel = status?.level != null;
  const isLive = status?.state === "live";
  const rounded = hasLevel ? Math.round(status.level) : 0;
  const color = hasLevel ? levelColor(status.level) : UNKNOWN_COLOR;

  const cooldownLeft = Math.max(0, (cooldownUntil - now) / 1000);
  const locked = cooldownLeft > 0 || busy;

  // what the picker offers: 1-5 levels, or "how many machines are free" (0..capacity)
  const options = isCount
    ? Array.from({ length: place.capacity + 1 }, (_, v) => ({
        value: v,
        label: String(v),
        level: levelFromCount(v, place.capacity),
      }))
    : LABELS[place.type].map((label, i) => ({ value: i + 1, label, level: i + 1 }));

  async function submit(value) {
    setBusy(true);
    const res = await onReport(place.id, value);
    setBusy(false);
    setOpen(false);
    if (res.ok) setMessage("Thanks, your report is in!");
    else if (res.cooldownSec) setMessage("You already reported here recently.");
    else setMessage("Couldn't send your report. Try again.");
  }

  const reports = status?.reports ?? 0;
  const odd = status?.outliers ?? 0;
  const note = !hasLevel
    ? "Be the first to say how it is right now."
    : !isLive
      ? "Reports are getting old. Add a fresh one!"
      : `Based on ${reports} recent ${reports === 1 ? "report" : "reports"}` +
        (odd ? `, ignoring ${odd} odd ${odd === 1 ? "one" : "ones"}` : "") +
        (isCount ? " (estimate)" : "");

  const busyCount = isCount && hasLevel ? place.capacity - status.freeEstimate : 0;
  const pipTotal = isCount ? place.capacity : 5;
  const pipsOn = isCount ? busyCount : rounded;
  const trend = isLive && status?.trend ? TREND[status.trend] : null;
  const baseline = isLive ? status?.baseline : null;

  return (
    <article className={isLive ? "card" : "card card-dim"} style={{ "--level": color }} aria-labelledby={`h-${place.id}`}>
      <header className="card-head">
        <h2 id={`h-${place.id}`}>{place.name}</h2>
        <span className="when">
          {status?.lastReportAt ? `Last report ${timeAgo(status.lastReportAt, now)}` : "No reports yet"}
        </span>
      </header>

      <div className="hero">
        {/* key restarts the little pop animation whenever the level changes */}
        <Face key={rounded} level={hasLevel ? status.level : null} size={88} className="face" />
        <div className="hero-text">
          <p className="verdict" aria-live="polite">{verdictFor(place, status)}</p>
          <div
            className={isCount ? "pips pips-small" : "pips"}
            role="img"
            aria-label={hasLevel ? (isCount ? `${busyCount} of ${place.capacity} machines in use` : `Level ${rounded} out of 5`) : "No level yet"}
          >
            {Array.from({ length: pipTotal }, (_, i) => (
              <span key={i} className={i < pipsOn ? "pip on" : "pip"} />
            ))}
          </div>
          <div className="meta">
            {trend && (
              <span className="trend">
                <span aria-hidden="true">{trend.icon}</span> {trend.text}
              </span>
            )}
            {baseline && <span className={`vs vs-${baseline.vs}`}>{VS_TEXT[baseline.vs]}</span>}
            <span className="note">{note}</span>
          </div>
          {baseline && <p className="usual">Usually {verdictAtLevel(place, baseline.level)} around now</p>}
        </div>
      </div>

      <div className="panel">
        <Sparkline points={history ?? []} now={now} label={`Crowd level at ${place.name} over the last two hours`} />
      </div>

      <button
        type="button"
        className="report-toggle"
        aria-expanded={open}
        disabled={locked}
        onClick={() => setOpen((o) => !o)}
      >
        {cooldownLeft > 0
          ? `You can report again in ${mmss(cooldownLeft)}`
          : open
            ? "Cancel"
            : hasLevel
              ? "Report how it is now"
              : "Be the first to report"}
      </button>

      {open && !locked && (
        <fieldset className="picker">
          <legend>{isCount ? "How many machines are free?" : "How is it right now?"}</legend>
          <div className={isCount ? "btns btns-counts" : "btns"}>
            {options.map((o) => (
              <button key={o.value} type="button" style={{ "--tile": levelColor(o.level) }} onClick={() => submit(o.value)}>
                <Face level={o.level} size={30} />
                <span className={isCount ? "tile-num" : undefined}>{o.label}</span>
              </button>
            ))}
          </div>
        </fieldset>
      )}

      <p className="feedback" aria-live="polite">{message}</p>
    </article>
  );
}
