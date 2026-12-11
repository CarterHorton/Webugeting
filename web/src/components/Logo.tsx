/** The kit's mark: a W drawn as a rising-and-falling line chart, with a cursor for "your next entry". */
export function Mark({ size = 30, cursor = true }: { size?: number; cursor?: boolean }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <rect width="48" height="48" rx="10" fill="var(--primary)" />
      <path pathLength={60} d="M11 12 L17.5 30 L24 18 L30.5 30 L37 12" fill="none" stroke="#F4F6F7" strokeWidth={cursor ? 3.6 : 4.5} strokeLinecap="square" />
      {cursor && <rect x="29" y="35" width="9" height="3.2" fill="#5FC3DE" />}
    </svg>
  );
}

export function Wordmark() {
  return (
    <>
      <Mark />
      <span>
        <span className="we">We</span>Budgeting
      </span>
    </>
  );
}
