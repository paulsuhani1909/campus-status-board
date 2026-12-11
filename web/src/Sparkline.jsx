const W = 300;
const H = 56;
const PAD = 5;
const WINDOW_MS = 2 * 60 * 60 * 1000;
const GAP_MS = 6 * 60 * 1000; // break the line when data is missing for longer than this
const INK = "#1E1B4B";

export default function Sparkline({ points, now, label }) {
  const t0 = now - WINDOW_MS;
  const x = (ts) => ((ts - t0) / WINDOW_MS) * W;
  const y = (lvl) => H - PAD - ((lvl - 1) / 4) * (H - PAD * 2);

  const visible = points.filter((p) => p.ts >= t0);

  // split into continuous segments so gaps read as gaps, not as flat lines
  const segments = [];
  for (const p of visible) {
    const seg = segments[segments.length - 1];
    if (seg && p.ts - seg[seg.length - 1].ts <= GAP_MS) seg.push(p);
    else segments.push([p]);
  }

  const last = visible[visible.length - 1];
  const fmt = (p) => `${x(p.ts).toFixed(1)},${y(p.level).toFixed(1)}`;

  return (
    <figure className="spark">
      <div className="spark-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
          {[1, 3, 5].map((lvl) => (
            <line key={lvl} x1="0" x2={W} y1={y(lvl)} y2={y(lvl)} className="spark-grid" />
          ))}
          {segments.map((seg, i) => {
            // a lone point is drawn as a zero-length rounded line, which renders as a dot
            const pts = seg.length > 1 ? seg.map(fmt).join(" ") : `${fmt(seg[0])} ${x(seg[0].ts) + 0.1},${y(seg[0].level)}`;
            return (
              <polyline
                key={i}
                points={pts}
                fill="none"
                stroke={INK}
                strokeWidth="3"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
        {last && <span className="spark-dot" style={{ top: `${(y(last.level) / H) * 100}%` }} />}
        {visible.length === 0 && <figcaption className="spark-empty">The line draws itself as reports come in</figcaption>}
      </div>
      <div className="spark-axis" aria-hidden="true">
        <span>2 h ago</span>
        <span>now</span>
      </div>
    </figure>
  );
}
