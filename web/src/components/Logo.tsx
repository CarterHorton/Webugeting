/**
 * The CachedOut Podium mark: three leaning podium bars with a coin above the winner.
 * Colors come from --logo-* in styles.css, so the mark follows the dark and light themes.
 */
export function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg className="mark" width={(size * 54) / 44} height={size} viewBox="0 0 54 44" aria-hidden="true">
      <g transform="translate(7.4 0) skewX(-10)">
        <rect className="bar" x="4" y="20" width="13" height="22" rx="1.6" fill="var(--logo-side)" />
        <rect className="bar" x="19.5" y="12" width="13" height="30" rx="1.6" fill="var(--logo-accent)" />
        <rect className="bar" x="35" y="28" width="13" height="14" rx="1.6" fill="var(--logo-side)" />
      </g>
      <g className="coin">
        <circle cx="32.4" cy="5.4" r="4.9" fill="var(--logo-accent)" />
        <path d="M29.6 4.6A3 3 0 0 1 31.8 2.5" fill="none" stroke="#F4F6F7" strokeWidth="1.2" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function Wordmark() {
  return (
    <>
      <Mark />
      <span className="wordmark">
        <span className="cached">Cached</span>
        <span className="out">Out</span>
      </span>
    </>
  );
}
