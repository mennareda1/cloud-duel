/**
 * CloudDuel brand: one cloud split down the middle, amber for AWS and lilac
 * for Azure, with three live poll bars rising inside it. It says what the app
 * is: a live poll, served by two clouds at once. Inline SVG, allowed by the CSP.
 */

const INK = '#2b1745'; // near-black violet
const AWS = '#e8902e'; // amber, the AWS colour used across the app
const AZURE = '#c9a3e0'; // light fig purple, the Azure colour on dark backgrounds
const CREAM = '#fbf1e1';

/** A cloud drawn in a 64×64 space, base at y = 48. */
function CloudShape() {
  return (
    <>
      <circle cx="20" cy="38" r="8" />
      <circle cx="31" cy="28.5" r="12" />
      <circle cx="44" cy="35" r="9" />
      <rect x="12" y="35" width="40" height="13" rx="6.5" />
    </>
  );
}

/** Split cloud + three result bars. `id` keeps clip-path ids unique per use. */
function DuelCloud({ id }: { id: string }) {
  return (
    <>
      <defs>
        <clipPath id={`${id}-l`}><rect x="0" y="0" width="32" height="64" /></clipPath>
        <clipPath id={`${id}-r`}><rect x="32" y="0" width="32" height="64" /></clipPath>
      </defs>
      <g fill={AWS} clipPath={`url(#${id}-l)`}><CloudShape /></g>
      <g fill={AZURE} clipPath={`url(#${id}-r)`}><CloudShape /></g>
      {/* the seam between the two clouds */}
      <path d="M32 16.5V48" stroke={INK} strokeWidth="1.6" />
      {/* live results: three bars of different heights */}
      <g fill={INK}>
        <rect x="21.5" y="36" width="5.2" height="9" rx="1.3" />
        <rect x="29.4" y="30" width="5.2" height="15" rx="1.3" />
        <rect x="37.3" y="33.5" width="5.2" height="11.5" rx="1.3" />
      </g>
    </>
  );
}

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="58" height="58" rx="15" fill={INK} />
      <DuelCloud id="cd-mark" />
    </svg>
  );
}

/** A single cloud with its own results, for the sign-in scene. */
function SceneCloud({ x, y, fill, bars, label }: { x: number; y: number; fill: string; bars: number[]; label: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(1.9)`}>
      <g fill={fill}><CloudShape /></g>
      <g fill={INK}>
        {bars.map((h, i) => <rect key={i} x={21.5 + i * 7.9} y={45 - h} width="5.2" height={h} rx="1.3" />)}
      </g>
      <text x="32" y="58" textAnchor="middle" fontSize="6.2" fontWeight="700" fill={CREAM} letterSpacing="0.6" fontFamily="Inter Variable, system-ui, sans-serif">{label}</text>
    </g>
  );
}

function Sparkle({ x, y, r, fill = CREAM, className }: { x: number; y: number; r: number; fill?: string; className?: string }) {
  const k = r * 0.22;
  return (
    <path
      className={className}
      d={`M${x} ${y - r}C${x + k} ${y - k} ${x + k} ${y - k} ${x + r} ${y}C${x + k} ${y + k} ${x + k} ${y + k} ${x} ${y + r}C${x - k} ${y + k} ${x - k} ${y + k} ${x - r} ${y}C${x - k} ${y - k} ${x - k} ${y - k} ${x} ${y - r}Z`}
      fill={fill}
    />
  );
}

/** Sign-in scene: AWS and Azure clouds, each with live results, kept in sync. */
export function DuelIllustration({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 240 170" aria-hidden="true" focusable="false">
      <defs>
        <marker id="cd-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M1 1L8 5 1 9" fill="none" stroke={CREAM} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </marker>
      </defs>
      <SceneCloud x={-12} y={10} fill={AWS} bars={[9, 15, 6]} label="AWS" />
      <SceneCloud x={118} y={10} fill={AZURE} bars={[9, 15, 6]} label="AZURE" />
      {/* background sync between the two databases */}
      <g fill="none" stroke={CREAM} strokeWidth="1.8" strokeLinecap="round" strokeDasharray="1 5" opacity="0.85">
        <path d="M100 66C112 56 128 56 140 66" markerEnd="url(#cd-arrow)" />
        <path d="M140 96C128 106 112 106 100 96" markerEnd="url(#cd-arrow)" />
      </g>
      <text x="120" y="85" textAnchor="middle" fontSize="9" fontWeight="700" fill={CREAM} opacity="0.9" fontFamily="Inter Variable, system-ui, sans-serif">sync</text>
      <Sparkle className="twinkle" x={214} y={26} r={7} />
      <Sparkle className="twinkle twinkle-late" x={24} y={30} r={4.5} fill={AWS} />
      <Sparkle className="twinkle" x={120} y={30} r={3.5} />
    </svg>
  );
}
