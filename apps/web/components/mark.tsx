/** The Sunrise cell mark: a sun rising from green ground inside an ink square. */
export function Mark({ size = 36, onInk = false }: { size?: number; onInk?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" rx="10" fill={onInk ? "#f6f5f1" : "#15161a"} />
      <path d="M8 27a12 12 0 0 1 24 0Z" fill="#f2b533" />
      <rect x="0" y="27" width="40" height="13" fill="#1e7a4e" />
      <rect width="40" height="40" rx="10" fill="none" />
    </svg>
  );
}
