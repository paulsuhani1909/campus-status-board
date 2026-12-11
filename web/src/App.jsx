import { useEffect, useMemo, useState } from "react";
import Admin from "./Admin.jsx";
import GroupChips from "./GroupChips.jsx";
import PlaceCard from "./PlaceCard.jsx";
import { GROUPS } from "./labels.js";
import { useStatusBoard } from "./useStatusBoard.js";

function useNow(intervalMs) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

const loadCooldowns = () => {
  try {
    return JSON.parse(localStorage.getItem("cooldowns") ?? "{}");
  } catch {
    return {};
  }
};

// live places first, then stale, then no data; calmest first within each
const rank = (s) => (s?.state === "live" ? 0 : s?.state === "stale" ? 1 : 2);
const byCalm = (statuses) => (a, b) => {
  const sa = statuses[a.id];
  const sb = statuses[b.id];
  return rank(sa) - rank(sb) || (sa?.level ?? 99) - (sb?.level ?? 99);
};

function Board() {
  const { places, statuses, history, connected, loadError, report } = useStatusBoard();
  const now = useNow(1000);
  const [cooldowns, setCooldowns] = useState(loadCooldowns);
  const [filter, setFilter] = useState("all");

  async function handleReport(placeId, value) {
    const res = await report(placeId, value);
    if (res.cooldownSec) {
      const next = { ...cooldowns, [placeId]: Date.now() + res.cooldownSec * 1000 };
      setCooldowns(next);
      try {
        localStorage.setItem("cooldowns", JSON.stringify(next));
      } catch {}
    }
    return res;
  }

  // calmest live place in each group
  const best = useMemo(
    () =>
      GROUPS.map((group) => {
        const calmest = places
          .filter((p) => p.group === group.id && statuses[p.id]?.state === "live")
          .sort(byCalm(statuses))[0];
        return { group, place: calmest ?? null, status: calmest ? statuses[calmest.id] : null };
      }),
    [places, statuses]
  );

  const visible = useMemo(
    () => places.filter((p) => filter === "all" || p.group === filter).sort(byCalm(statuses)),
    [places, statuses, filter]
  );

  return (
    <main className="page">
      <header className="top">
        <div>
          <h1>Campus Status Board</h1>
          <p className="lede">
            See what’s busy before you walk over. Students report, and newer reports count for more.
          </p>
        </div>
        <span className={connected ? "conn on" : "conn"} role="status">
          <span className="conn-dot" />
          {connected ? "Live" : "Reconnecting"}
        </span>
      </header>

      {loadError && <p className="error">{loadError}</p>}

      {places.length > 0 && <GroupChips best={best} filter={filter} onFilter={setFilter} />}

      {places.length === 0 && !loadError && <p className="lede">No places yet. Add some from the admin page.</p>}

      <div className="grid">
        {visible.map((p) => (
          <PlaceCard
            key={p.id}
            place={p}
            status={statuses[p.id]}
            history={history[p.id]}
            now={now}
            cooldownUntil={cooldowns[p.id] ?? 0}
            onReport={handleReport}
          />
        ))}
      </div>

      <footer className="foot">
        <a href="#/admin">Manage places</a>
      </footer>
    </main>
  );
}

// Tiny hash router: #/admin shows the admin page, anything else the board.
export default function App() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return hash.startsWith("#/admin") ? <Admin /> : <Board />;
}
