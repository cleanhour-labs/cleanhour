// A plain wordmark for Enode (text, not their artwork): shown on the "coming soon" meter option.
export function EnodeMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 74 20" role="img" aria-label="Enode" className={className}>
      <rect x="0.5" y="0.5" width="19" height="19" rx="6" fill="currentColor" opacity="0.12" />
      <path d="M6 10h8M10 6v8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <text x="25" y="14.5" fontSize="13" fontWeight="600" fill="currentColor" fontFamily="inherit" letterSpacing="-0.3">
        enode
      </text>
    </svg>
  );
}
