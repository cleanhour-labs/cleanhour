/** The mark: a sun rising over green ground inside an ink square. */
export function Mark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" className="mark shrink-0 rounded-[25%]">
      <defs>
        <clipPath id="mark-clip">
          <rect width="40" height="40" rx="10" />
        </clipPath>
      </defs>
      <g clipPath="url(#mark-clip)">
        <rect width="40" height="40" fill="#15161a" />
        <path d="M8 27a12 12 0 0 1 24 0Z" fill="#f2b533" />
        <rect x="0" y="27" width="40" height="13" fill="#1e7a4e" />
      </g>
    </svg>
  );
}
