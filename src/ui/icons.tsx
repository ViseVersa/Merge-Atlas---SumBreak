import type { ReactNode } from 'react';

/** Original line icons and board markers. All decorative: labels live on the controls that use them. */
const Svg = ({ children, vb = 24, className }: { children: ReactNode; vb?: number; className?: string }) => (
  <svg viewBox={`0 0 ${vb} ${vb}`} className={className ?? 'ico'} aria-hidden="true" focusable="false">
    {children}
  </svg>
);
const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const IcoUndo = () => (
  <Svg>
    <path {...S} d="M8.500 5.500 4 10l4.500 4.500" />
    <path {...S} d="M4 10h10a5 5 0 0 1 0 10h-3.500" />
  </Svg>
);
export const IcoRestart = () => (
  <Svg>
    <path {...S} d="M20 12a8 8 0 1 1-2.6-5.9" />
    <path {...S} d="M20 4v5h-5" />
  </Svg>
);
export const IcoHint = () => (
  <Svg>
    <circle {...S} cx="12" cy="12" r="8.5" />
    <path d="M15.6 8.4 13.4 13.4 8.4 15.6 10.6 10.6Z" fill="currentColor" />
  </Svg>
);
export const IcoLock = () => (
  <Svg>
    <rect {...S} x="5.5" y="10.5" width="13" height="9.5" rx="2.2" />
    <path {...S} d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
  </Svg>
);
export const IcoBack = () => (
  <Svg>
    <path {...S} d="M14.5 5 8 12l6.5 7" />
  </Svg>
);
export const IcoNext = () => (
  <Svg>
    <path {...S} d="M9.5 5 16 12l-6.5 7" />
  </Svg>
);
export const IcoMap = () => (
  <Svg>
    <path {...S} d="M3.5 6.5 9 4.5l6 2 5.5-2v13L15 19.500l-6-2-5.500 2Z" />
    <path {...S} d="M9 4.500v13M15 6.500v13" />
  </Svg>
);
export const IcoCog = () => (
  <Svg>
    <circle {...S} cx="12" cy="12" r="3" />
    <path
      {...S}
      d="M12 3.500v2.200M12 18.300v2.200M3.500 12h2.200M18.300 12h2.200M6 6l1.600 1.600M16.400 16.400 18 18M18 6l-1.600 1.600M7.600 16.400 6 18"
    />
  </Svg>
);
export const IcoCheck = () => (
  <Svg>
    <path {...S} strokeWidth={2.6} d="m5.500 12.500 4.200 4.200L18.500 7.500" />
  </Svg>
);
export const IcoSound = ({ off }: { off?: boolean }) => (
  <Svg>
    <path {...S} d="M4.500 9.500h3l4.500-4v13l-4.500-4h-3Z" />
    {off ? <path {...S} d="m16 9.500 5 5M21 9.500l-5 5" /> : <path {...S} d="M15.500 9a4.500 4.500 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11" />}
  </Svg>
);
export const IcoClose = () => (
  <Svg>
    <path {...S} d="m6 6 12 12M18 6 6 18" />
  </Svg>
);

// ------------------------------------------------------------ board markers
export const MarkGear = () => (
  <svg viewBox="0 0 40 40" className="mark-svg" aria-hidden="true">
    <g className="gear-teeth">
      {Array.from({ length: 8 }, (_, i) => (
        <rect key={i} x="17" y="1.500" width="6" height="8" rx="1.500" transform={`rotate(${i * 45} 20 20)`} fill="currentColor" />
      ))}
      <circle cx="20" cy="20" r="13" fill="currentColor" />
    </g>
    <path className="gear-arrow" d="M14 13.500 24.500 20 14 26.500Z" />
  </svg>
);
export const MarkLantern = () => (
  <svg viewBox="0 0 40 40" className="mark-svg" aria-hidden="true">
    <path className="lan-top" d="M14 7h12l2 4H12Z" />
    <rect className="lan-body" x="11" y="11" width="18" height="19" rx="5" />
    <path className="lan-flame" d="M20 14c3 3.500 4.500 6 4.500 8.500a4.500 4.500 0 0 1-9 0c0-2.500 1.500-5 4.500-8.500Z" />
    <rect className="lan-top" x="14" y="30" width="12" height="3.500" rx="1.500" />
  </svg>
);
export const MarkStar = () => (
  <svg viewBox="0 0 40 40" className="mark-svg" aria-hidden="true">
    <path
      className="star-shape"
      d="M20 3.500 24.600 14l11.400 1.200-8.500 7.700 2.400 11.200L20 28.400l-9.900 5.700 2.400-11.200L4 15.200 15.400 14Z"
    />
  </svg>
);
export const MarkFrost = () => (
  <svg viewBox="0 0 40 40" className="mark-svg" aria-hidden="true">
    <g className="flake" fill="none" strokeWidth="3" strokeLinecap="round">
      <path d="M20 6v28M7.900 13l24.200 14M7.900 27 32.100 13" />
      <path d="m16 9 4 4 4-4M16 31l4-4 4 4" strokeWidth="2.200" />
    </g>
  </svg>
);
export const MarkMagnet = () => (
  <svg viewBox="0 0 40 40" className="mark-svg" aria-hidden="true">
    <path className="mag-body" d="M8 8h9v13a3 3 0 0 0 6 0V8h9v13a12 12 0 0 1-24 0Z" />
    <path className="mag-tip" d="M8 8h9v6H8ZM23 8h9v6h-9Z" />
  </svg>
);
export const MarkFlame = () => (
  <svg viewBox="0 0 40 40" className="mark-svg" aria-hidden="true">
    <path
      className="flame-shape"
      d="M21 4c1 6 9 9.500 9 18.500a10 10 0 0 1-20 0c0-4.500 2.500-7.500 4.500-9.500.5 3 1.500 4.500 3 5.500C17 13 18.500 8 21 4Z"
    />
  </svg>
);
export const MarkGoal = () => (
  <svg viewBox="0 0 40 40" className="mark-svg" aria-hidden="true">
    <path className="goal-pole" d="M12 6v29" fill="none" strokeWidth="3.500" strokeLinecap="round" />
    <path className="goal-flag" d="M13.500 7.500h16l-4.500 6 4.500 6h-16Z" />
  </svg>
);
export const MarkCoral = () => (
  <svg viewBox="0 0 60 60" className="coral-svg" aria-hidden="true">
    <path
      className="coral-a"
      d="M30 54V34M30 40c-8-2-13-8-13-17M30 44c9-2 14-9 14-19M17 23c-4-2-6-6-6-11M17 23c2-4 2-8 0-13M44 25c4-2 7-6 7-12M44 25c-3-4-3-9-1-14M30 34c-2-7-1-14 2-22M32 12c-2-2-3-4-3-7M32 12c2-1 4-3 5-6"
      fill="none"
      strokeWidth="5"
      strokeLinecap="round"
    />
  </svg>
);

/** One glyph per world, used on the map, the title card and the finale ring. */
export function WorldEmblem({ world }: { world: number }) {
  const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  const glyphs: ReactNode[] = [
    <path key="0" {...P} d="M7 33V13l13-6 13 6v20l-13-6ZM20 7v20" />,
    <path key="1" {...P} d="M20 34V20M20 26c-6-1-9-5-9-11M20 28c6-1 10-6 10-13M11 15c-2-2-3-4-3-7M30 15c2-2 3-5 3-8M20 20c-1-5 0-9 2-14" />,
    <g key="2" {...P}>
      <circle cx="20" cy="20" r="8" />
      <path d="M20 5v5M20 30v5M5 20h5M30 20h5M9.400 9.400l3.500 3.500M27.100 27.100l3.500 3.500M30.600 9.400l-3.500 3.500M12.900 27.100l-3.500 3.500" />
    </g>,
    <g key="3" {...P}>
      <ellipse cx="12" cy="20" rx="5" ry="9" />
      <ellipse cx="28" cy="20" rx="5" ry="9" />
      <path d="M17 20h6" strokeDasharray="1 4" />
    </g>,
    <path key="4" {...P} d="M20 5v30M7 12.500l26 15M7 27.500l26-15M16 8l4 4 4-4M16 32l4-4 4 4" />,
    <g key="5" {...P}>
      <path d="M14 8h12l2 4H12ZM12 12h16v14a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6Z" />
      <path d="M20 17c2 2.500 3 4 3 6a3 3 0 0 1-6 0c0-2 1-3.500 3-6Z" />
    </g>,
    <path key="6" {...P} d="M9 8h7v13a4 4 0 0 0 8 0V8h7v13a11 11 0 0 1-22 0ZM9 14h7M24 14h7" />,
    <path key="7" {...P} d="M21 5c1 6 9 9 9 18a10 10 0 0 1-20 0c0-4.500 2.500-7.500 4.500-9.500.5 3 1.500 4.500 3 5.500C17 14 18.500 9 21 5Z" />,
    <g key="8" {...P}>
      <path d="M8 28 16 14l9 9 7-13" />
      <circle cx="8" cy="28" r="1.800" fill="currentColor" />
      <circle cx="16" cy="14" r="1.800" fill="currentColor" />
      <circle cx="25" cy="23" r="1.800" fill="currentColor" />
      <circle cx="32" cy="10" r="1.800" fill="currentColor" />
    </g>,
    <path key="9" {...P} d="M4 32 15 12l6 10 4-6 11 16ZM15 12l-3 8 3-2 3 3" />,
  ];
  return (
    <svg viewBox="0 0 40 40" className="emblem" aria-hidden="true">
      {glyphs[world]}
    </svg>
  );
}

export function Logo() {
  return (
    <svg viewBox="0 0 120 120" className="logo" aria-hidden="true">
      <circle cx="60" cy="60" r="56" className="logo-disc" />
      <g className="logo-contours" fill="none" strokeWidth="2">
        <path d="M14 78c14-10 22-30 34-30s14 14 24 14 16-18 34-22" />
        <path d="M10 62c12-8 22-28 36-28s16 14 26 14 14-14 32-18" />
        <path d="M22 92c12-8 18-22 28-22s14 10 24 10 14-12 28-16" />
      </g>
      <rect x="28" y="44" width="30" height="30" rx="7" className="logo-tile-a" />
      <rect x="62" y="44" width="30" height="30" rx="7" className="logo-tile-b" />
      <path d="M52 59h16M63 53l6 6-6 6" className="logo-arrow" fill="none" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
