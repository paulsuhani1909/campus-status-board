import Face from "./Face.jsx";
import { UNKNOWN_COLOR, levelColor, verdictFor } from "./labels.js";

/**
 * The "where should I go?" answer: one chip per group showing the calmest place right now.
 * The chips double as filters for the list below.
 */
export default function GroupChips({ best, filter, onFilter }) {
  return (
    <section className="chips-wrap">
    <h2 className="chips-label">Calmest right now</h2>
    <nav className="chips" aria-label="Where should I go?">
      <button
        type="button"
        className="chip chip-all"
        style={{ "--chip": "#fff" }}
        aria-pressed={filter === "all"}
        onClick={() => onFilter("all")}
      >
        {filter === "all" && <span className="chip-check" aria-hidden="true">✓</span>}
        <span className="chip-text">
          <span className="chip-title">All places</span>
          <span className="chip-sub">Sorted calmest first</span>
        </span>
      </button>

      {best.map(({ group, place, status }) => (
        <button
          key={group.id}
          type="button"
          className="chip"
          style={{ "--chip": place ? levelColor(status.level) : UNKNOWN_COLOR }}
          aria-pressed={filter === group.id}
          onClick={() => onFilter(filter === group.id ? "all" : group.id)}
        >
          {filter === group.id && <span className="chip-check" aria-hidden="true">✓</span>}
          <Face level={place ? status.level : null} size={44} />
          <span className="chip-text">
            <span className="chip-title">{group.label}</span>
            {place ? (
              <>
                <span className="chip-sub">{place.name}</span>
                <span className="chip-verdict">{verdictFor(place, status)}</span>
              </>
            ) : (
              <span className="chip-sub">No recent reports</span>
            )}
          </span>
        </button>
      ))}
    </nav>
    </section>
  );
}
