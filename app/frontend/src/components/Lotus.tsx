/**
 * CloudDuel brand mark: a hand-drawn lotus on still water at dusk.
 * Petals are deliberately uneven (each leans its own way) and edges get a
 * faint ink wobble from an SVG turbulence filter, so it reads as drawn, not
 * generated. Inline SVG: no extra download, allowed by the site's CSP.
 */

/* Fig palette: deep violet, fig purple, amber, peach, plus a near-black violet ink and cream highlights. */
const INK = '#2b1745';
const VIOLET = '#4b2d6e';
const PURPLE = '#6d2a77';
const AMBER = '#d57f1a';
const PEACH = '#e9be80';
const CREAM = '#fbf1e1';

/** The lotus itself, drawn in a 64×64 space with its base at about (32, 44.5). */
function Petals({ veins = true }: { veins?: boolean }) {
  return (
    <g stroke={INK} strokeWidth="1.4" strokeLinejoin="round">
      {/* back petals, fig purple */}
      <path d="M31.2 44.2C23 45 13.6 40.4 9.6 30.1 13.4 29.2 17.9 30 21.9 32.3 26.2 34.8 29.6 38.8 31.2 44.2Z" fill={PURPLE} />
      <path d="M32.8 44.2C41.4 44.6 50.6 39.6 54.2 28.8 50.2 28.4 45.8 29.6 42 32.2 37.8 35 34.4 39 32.8 44.2Z" fill={PURPLE} />
      {/* middle petals, amber */}
      <path d="M31.6 44.4C25.4 41.6 19.8 33.6 20.6 21.8 25.2 24.6 28.8 29.4 30.6 34.6 31.8 38 32.2 41.2 31.6 44.4Z" fill={AMBER} />
      <path d="M32.6 44.4C38.4 41.2 43.6 33 42.2 21.4 37.8 24.4 34.6 29.4 33.2 34.6 32.4 38 32.2 41.4 32.6 44.4Z" fill={AMBER} />
      {/* heart petal, leaning slightly right like a real bloom */}
      <path d="M32.2 44.6C27.2 39.4 26 30.6 27.8 23.6 28.8 19.6 30.4 16.6 32.6 13.8 35 17 36.8 21.2 37.2 26.4 37.8 33.6 35.8 40.2 32.2 44.6Z" fill={PEACH} />
      {veins && (
        <g fill="none" strokeLinecap="round" strokeWidth="0.85">
          <path d="M32.5 18C33.7 25.4 33.5 34 32.4 41.4" stroke={AMBER} />
          <path d="M23.4 26.6C25.8 31.4 28.4 36.2 30.6 41" stroke={INK} />
          <path d="M40.4 26C38.6 31.4 36 36.6 33.7 41" stroke={INK} />
          <path d="M14.6 32.6C19.6 35 24.6 38.6 29 42.6" stroke={INK} />
          <path d="M49.6 31.4C44.6 34 39.6 38 35.2 42.4" stroke={INK} />
        </g>
      )}
    </g>
  );
}

/** Two uneven brush strokes of water, with a lifted-brush dot. */
function Water() {
  return (
    <g fill="none" stroke={PEACH} strokeLinecap="round">
      <path d="M12.5 49.8C18 48.3 23.4 48.5 28.6 49.5 33.4 50.4 38.2 50.3 43 49" strokeWidth="2.3" />
      <path d="M22.5 54.4C27.8 53.4 33.4 53.7 38.4 54.6" strokeWidth="1.8" stroke={AMBER} />
      <circle cx="47.6" cy="48.4" r="1.1" fill={PEACH} stroke="none" />
    </g>
  );
}

function Sparkle({ x, y, r, fill = CREAM, className }: { x: number; y: number; r: number; fill?: string; className?: string }) {
  const k = r * 0.22; // how pinched the waist of the star is
  return (
    <path
      className={className}
      d={`M${x} ${y - r}C${x + k} ${y - k} ${x + k} ${y - k} ${x + r} ${y}C${x + k} ${y + k} ${x + k} ${y + k} ${x} ${y + r}C${x - k} ${y + k} ${x - k} ${y + k} ${x - r} ${y}C${x - k} ${y - k} ${x - k} ${y - k} ${x} ${y - r}Z`}
      fill={fill}
    />
  );
}

/** Slight wobble on every edge, like ink on paper. */
function InkFilter({ id, scale, frequency }: { id: string; scale: number; frequency: number }) {
  return (
    <filter id={id} x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency={frequency} numOctaves="2" seed="7" />
      <feDisplacementMap in="SourceGraphic" scale={scale} xChannelSelector="R" yChannelSelector="G" />
    </filter>
  );
}

export function LotusMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <InkFilter id="cd-ink-mark" scale={1.1} frequency={0.3} />
      </defs>
      {/* a hand-cut tile rather than a perfect rounded square */}
      <path
        d="M14 3.5C26 2.2 40 2.6 50.5 3.8 57.6 4.6 60.6 8.4 60.9 15 61.5 27 61.3 40 60.4 50.2 59.8 57 56 60.4 49.4 60.8 37 61.6 25 61.3 14.2 60.5 7.6 60 3.9 56.4 3.4 49.6 2.6 38 2.8 25 3.6 14.4 4.1 7.8 7.6 4.2 14 3.5Z"
        fill={VIOLET}
      />
      <g filter="url(#cd-ink-mark)">
        <Water />
        <Petals />
        <Sparkle x={48.5} y={14.5} r={4.4} />
        <circle cx="15.5" cy="16.5" r="1" fill={AMBER} />
      </g>
    </svg>
  );
}

/** Larger scene for the sign-in panel: bloom, bud, lily pad, ripples, sparkles. */
export function LotusIllustration({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 240 190" aria-hidden="true" focusable="false">
      <defs>
        <InkFilter id="cd-ink-scene" scale={3} frequency={0.09} />
      </defs>
      <g filter="url(#cd-ink-scene)">
        {/* ripples */}
        <g fill="none" stroke={PEACH} strokeLinecap="round">
          <path d="M18 172C52 165 92 164 128 168 162 172 196 171 228 164" strokeWidth="3" opacity="0.55" />
          <path d="M58 182C92 177 130 177 168 181" strokeWidth="2" opacity="0.35" />
        </g>
        {/* lily pad with its notch */}
        <path d="M40 166C22 166 9 160 11 152 13 144 30 139 50 140 58 140.5 65 142 70 144.5L47 153 69 158C63 163 52 166 40 166Z" fill={PEACH} stroke={INK} strokeWidth="1.5" opacity="0.85" />
        <path d="M47 153 22 151M47 153 30 160M47 153 33 144" stroke={INK} strokeWidth="1" fill="none" strokeLinecap="round" />
        {/* a closed bud on its stem */}
        <path d="M50 160C51 142 54 124 62 106" stroke={PEACH} strokeWidth="3" fill="none" strokeLinecap="round" />
        <path d="M62 107C54.5 99 54.5 87 62.5 77.5 70.5 86 70 98 62 107Z" fill={AMBER} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M62.4 82C64 90 63.6 98 62.2 103" stroke={CREAM} strokeWidth="1.1" fill="none" strokeLinecap="round" />
        {/* the bloom: the same hand-drawn lotus as the logo, scaled up */}
        <g transform="translate(54.4 13.1) scale(3.3)">
          <Petals />
        </g>
        <Sparkle className="twinkle" x={206} y={36} r={9} />
        <Sparkle className="twinkle twinkle-late" x={30} y={58} r={5.5} fill={AMBER} />
        <Sparkle className="twinkle" x={226} y={92} r={4} />
        <circle cx="190" cy="66" r="1.6" fill={CREAM} opacity="0.8" />
        <circle cx="38" cy="96" r="1.3" fill={CREAM} opacity="0.6" />
      </g>
    </svg>
  );
}
