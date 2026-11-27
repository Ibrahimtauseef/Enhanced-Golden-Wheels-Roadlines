export function BrandMark({
  inverted = false,
  compact = false,
  hideLabelOnMobile = false,
}: {
  inverted?: boolean;
  compact?: boolean;
  hideLabelOnMobile?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2 sm:gap-2.5 min-w-0 whitespace-nowrap">
      <svg
        width="30"
        height="30"
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="w-7 h-7 sm:w-[30px] sm:h-[30px] shrink-0"
      >
        <rect
          width="36"
          height="36"
          rx="8"
          fill={inverted ? '#102b4e' : '#001633'}
          stroke={inverted ? '#3e608b' : 'none'}
        />
        <path
          d="M6 25C10.5 19.5 19 18.5 30 22"
          stroke="#da7912"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M8 14H21V20H8V14Z"
          fill="#ffffff"
          fillOpacity="0.95"
        />
        <path
          d="M21 15.5H26.2L28.5 18.2V20H21V15.5Z"
          fill="#afc7f3"
        />
        <circle cx="12.5" cy="22.5" r="2.2" fill="#da7912" />
        <circle cx="25" cy="22.5" r="2.2" fill="#da7912" />
      </svg>
      {!compact && (
        <span
          className={`font-display text-[13px] sm:text-base font-bold tracking-tight truncate ${
            hideLabelOnMobile ? 'hidden sm:inline ' : ''
          }${inverted ? 'text-white' : 'text-[#001633]'}`}
        >
          Golden Wheels Roadlines
        </span>
      )}
    </span>
  );
}
