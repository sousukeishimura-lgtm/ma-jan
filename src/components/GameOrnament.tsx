import React from 'react';

// ============================================================================
// Mahjong Soul-inspired Japanese Game SVG Ornaments
// (Brass Filigree, Tenbou Scoring Sticks, Wind Medals, Hanko Seals, Ink Splash)
// ============================================================================

export interface CornerFiligreeProps {
  color?: string;
  sizeClass?: string;
  insetClass?: string;
  opacityClass?: string;
}

/** 4-corner traditional Japanese brass clasp (飾り金具) overlay */
export const CornerFiligree: React.FC<CornerFiligreeProps> = ({
  color = '#c99e49',
  sizeClass = 'w-6 h-6 sm:w-7 sm:h-7',
  insetClass = 'inset-0',
  opacityClass = 'opacity-85',
}) => (
  <div aria-hidden="true" className={`pointer-events-none absolute ${insetClass} z-20 overflow-hidden`}>
    {[
      'top-1.5 left-1.5',
      'top-1.5 right-1.5 -scale-x-100',
      'bottom-1.5 left-1.5 -scale-y-100',
      'bottom-1.5 right-1.5 -scale-x-100 -scale-y-100',
    ].map((pos, idx) => (
      <svg
        key={idx}
        viewBox="0 0 36 36"
        className={`absolute ${pos} ${sizeClass} ${opacityClass}`}
      >
        <path
          d="M2 24 L2 2 L24 2"
          fill="none"
          stroke={color}
          strokeWidth="2.4"
          strokeLinecap="square"
        />
        <path
          d="M7 18 L7 7 L18 7"
          fill="none"
          stroke={color}
          strokeOpacity="0.62"
          strokeWidth="1.3"
        />
        <polygon points="7,7 13,9.8 9.8,13" fill={color} opacity="0.9" />
      </svg>
    ))}
  </div>
);

export interface TenbouIconProps {
  type: 'riichi' | 'honba';
  className?: string;
}

/** Realistic miniature Japanese Mahjong Tenbou stick SVG (1,000pt red center / 100pt 8 black dots) */
export const TenbouIcon: React.FC<TenbouIconProps> = ({
  type,
  className = 'w-9 h-2.5',
}) => (
  <svg
    viewBox="0 0 64 16"
    className={`inline-block shrink-0 ${className}`}
    aria-hidden="true"
  >
    <rect
      x="1.5"
      y="2"
      width="61"
      height="12"
      rx="3.5"
      fill="#faf3e0"
      stroke="#8d6b2f"
      strokeWidth="1.5"
    />
    <line x1="4" y1="4" x2="60" y2="4" stroke="#ffffff" strokeOpacity="0.7" strokeWidth="1" />
    {type === 'riichi' ? (
      <>
        <circle cx="32" cy="8" r="3.4" fill="#c2282d" />
        <circle cx="31.2" cy="7.2" r="1" fill="#ff9a96" opacity="0.75" />
      </>
    ) : (
      <g fill="#1f1b18">
        {[19, 25, 31, 37].map((cx) => (
          <React.Fragment key={cx}>
            <circle cx={cx + 4} cy="5.8" r="1.25" />
            <circle cx={cx + 4} cy="10.2" r="1.25" />
          </React.Fragment>
        ))}
      </g>
    )}
  </svg>
);

export interface WindMedalProps {
  wind: string;
  isDealer?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/** Octagonal Japanese seat-wind medal emblem (東/南/西/北, crimson-gold for dealer) */
export const WindMedal: React.FC<WindMedalProps> = ({
  wind,
  isDealer = false,
  size = 'md',
  className = '',
}) => {
  const dimClass =
    size === 'sm'
      ? 'w-6 h-6 text-[13px]'
      : size === 'lg'
        ? 'w-9 h-9 text-lg'
        : 'w-7 h-7 text-sm';

  return (
    <span
      className={`relative inline-flex items-center justify-center shrink-0 select-none ${dimClass} ${className}`}
      aria-label={isDealer ? `${wind}家（親）` : `${wind}家`}
    >
      <svg viewBox="0 0 36 36" className="absolute inset-0 w-full h-full" aria-hidden="true">
        <polygon
          points="11,2 25,2 34,11 34,25 25,34 11,34 2,25 2,11"
          fill={isDealer ? '#9f1b20' : '#172742'}
          stroke={isDealer ? '#f5cf72' : '#c99e49'}
          strokeWidth="2.2"
        />
        <polygon
          points="12.5,5 23.5,5 31,12.5 31,23.5 23.5,31 12.5,31 5,23.5 5,12.5"
          fill="none"
          stroke={isDealer ? '#ffe7a6' : '#e4c16f'}
          strokeOpacity="0.45"
          strokeWidth="1"
        />
      </svg>
      <span
        className={`relative z-10 font-wa-title font-extrabold leading-none ${
          isDealer ? 'text-[#fff3cc]' : 'text-[#f3e6c8]'
        }`}
      >
        {wind}
      </span>
    </span>
  );
};

export interface HankoStampProps {
  text: string;
  tone?: 'crimson' | 'gold' | 'jade';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  tilted?: boolean;
  className?: string;
}

/** Traditional Japanese vermilion / gold square Hanko seal stamp */
export const HankoStamp: React.FC<HankoStampProps> = ({
  text,
  tone = 'crimson',
  size = 'md',
  tilted = false,
  className = '',
}) => {
  const toneClass =
    tone === 'gold'
      ? 'border-[#f4cf72] bg-[#5a3c0c] text-[#fff3cc] shadow-[0_6px_16px_rgba(0,0,0,0.55)]'
      : tone === 'jade'
        ? 'border-[#7cead6] bg-[#0f4f42] text-[#ebfffb] shadow-[0_6px_16px_rgba(0,0,0,0.55)]'
        : 'border-[#e05248] bg-[#a81c20] text-[#fff1eb] shadow-[0_6px_18px_rgba(92,12,14,0.58)]';

  const sizeClass =
    size === 'xs'
      ? 'px-1.5 py-0.5 text-[10px] border-[1.5px]'
      : size === 'sm'
        ? 'px-2 py-1 text-xs border-2'
        : size === 'lg'
          ? 'px-3 py-1.5 text-lg sm:text-xl border-[2.5px]'
          : 'px-2.5 py-1 text-sm border-2';

  return (
    <span
      className={`relative inline-flex items-center justify-center rounded-[3px] font-wa-title font-extrabold leading-none tracking-[0.1em] select-none shrink-0 ${toneClass} ${sizeClass} ${
        tilted ? '-rotate-6' : ''
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-[2px] rounded-[1px] border border-current opacity-40"
      />
      <span className="relative z-10">{text}</span>
    </span>
  );
};

export interface BrushSplashBgProps {
  fill?: string;
  accent?: string;
  className?: string;
}

/** Bold sumi-e ink brush stroke + gold leaf splatter SVG backdrop for cut-ins */
export const BrushSplashBg: React.FC<BrushSplashBgProps> = ({
  fill = '#0c1322',
  accent = '#f2cc6c',
  className = 'absolute inset-0 w-full h-full pointer-events-none',
}) => (
  <svg
    viewBox="0 0 960 180"
    preserveAspectRatio="none"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M18 104 C170 46, 390 36, 680 62 C810 74, 892 52, 946 42 L928 128 C740 150, 350 156, 46 126 Z"
      fill={fill}
      opacity="0.94"
    />
    <path
      d="M72 64 C270 32, 570 30, 888 54 L874 68 C580 50, 285 52, 92 78 Z"
      fill={accent}
      opacity="0.22"
    />
    <path
      d="M110 132 C340 148, 610 144, 854 118 L844 128 C610 154, 342 156, 122 140 Z"
      fill={accent}
      opacity="0.18"
    />
    {[
      [112, 34, 4.5],
      [148, 52, 2.4],
      [196, 146, 4.0],
      [252, 134, 2.2],
      [714, 40, 2.6],
      [772, 32, 4.4],
      [828, 142, 4.2],
      [862, 124, 2.4],
    ].map(([cx, cy, r], i) => (
      <circle
        key={i}
        cx={cx}
        cy={cy}
        r={r}
        fill={i % 2 === 0 ? accent : fill}
        opacity={i % 2 === 0 ? '0.82' : '0.72'}
      />
    ))}
  </svg>
);

export interface WashiPatternOverlayProps {
  tone?: 'washi' | 'lacquer';
  className?: string;
}

/** Subtle Japanese geometric Asanoha/Seigaiha-inspired woven texture overlay (4–6% opacity) */
export const WashiPatternOverlay: React.FC<WashiPatternOverlayProps> = ({
  tone = 'washi',
  className = 'pointer-events-none absolute inset-0 w-full h-full',
}) => {
  const stroke = tone === 'washi' ? '#8c6930' : '#f3cf72';
  const opacity = tone === 'washi' ? 0.06 : 0.055;
  const patternId = `mjs-pattern-${tone}`;

  return (
    <svg className={className} aria-hidden="true">
      <defs>
        <pattern id={patternId} width="36" height="36" patternUnits="userSpaceOnUse">
          <path
            d="M0 18 L18 0 L36 18 L18 36 Z"
            fill="none"
            stroke={stroke}
            strokeWidth="0.9"
            strokeOpacity={opacity}
          />
          <circle
            cx="18"
            cy="18"
            r="5"
            fill="none"
            stroke={stroke}
            strokeWidth="0.8"
            strokeOpacity={opacity}
          />
          <path
            d="M18 0 L18 36 M0 18 L36 18"
            fill="none"
            stroke={stroke}
            strokeWidth="0.6"
            strokeOpacity={opacity * 0.8}
          />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
  );
};
