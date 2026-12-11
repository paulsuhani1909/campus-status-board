const INK = "#1E1B4B";

// A little face for each crowd level: 1 = chilled out ... 5 = overwhelmed. 0 = no data yet.
export default function Face({ level, size = 88, className }) {
  const l = level == null ? 0 : Math.min(5, Math.max(1, Math.round(level)));
  const line = { stroke: INK, strokeWidth: 4, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" };

  let eyes;
  if (l === 0) {
    eyes = (
      <>
        <path d="M29 46 H43" {...line} />
        <path d="M57 46 H71" {...line} />
      </>
    );
  } else if (l === 1) {
    eyes = (
      <>
        <path d="M26 47 Q35 36 44 47" {...line} />
        <path d="M56 47 Q65 36 74 47" {...line} />
      </>
    );
  } else if (l === 5) {
    eyes = (
      <>
        <circle cx="36" cy="46" r="8" fill={INK} />
        <circle cx="64" cy="46" r="8" fill={INK} />
        <circle cx="38.5" cy="43.5" r="2.5" fill="#fff" />
        <circle cx="66.5" cy="43.5" r="2.5" fill="#fff" />
      </>
    );
  } else {
    eyes = (
      <>
        <circle cx="36" cy="45" r="5" fill={INK} />
        <circle cx="64" cy="45" r="5" fill={INK} />
      </>
    );
  }

  const brows =
    l >= 4 ? (
      <>
        <path d="M25 38 L45 31" {...line} strokeWidth="3.5" />
        <path d="M75 38 L55 31" {...line} strokeWidth="3.5" />
      </>
    ) : null;

  let mouth;
  if (l === 0) mouth = <circle cx="50" cy="70" r="5" {...line} strokeWidth="3.5" />;
  else if (l === 1) mouth = <path d="M30 60 Q50 86 70 60 Z" fill={INK} stroke={INK} strokeWidth="4" strokeLinejoin="round" />;
  else if (l === 2) mouth = <path d="M33 64 Q50 78 67 64" {...line} />;
  else if (l === 3) mouth = <path d="M38 69 H62" {...line} />;
  else if (l === 4) mouth = <path d="M35 75 Q50 62 65 75" {...line} />;
  else mouth = <ellipse cx="50" cy="75" rx="11" ry="13" fill={INK} />;

  const drop =
    l === 5 ? <path d="M84 24 Q93 36 84 42 Q75 36 84 24 Z" fill="#7DD3FC" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" /> : null;

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={className} aria-hidden="true" focusable="false">
      <circle cx="50" cy="50" r="44" fill="#fff" stroke={INK} strokeWidth="4" />
      {brows}
      {eyes}
      {mouth}
      {drop}
    </svg>
  );
}
