/** [x, height, quiet]: bars like a waveform's, around the middle of the drawing. */
type Bars = readonly (readonly [number, number, boolean?])[]

const MIX: Bars = [[4, 30], [24, 58], [44, 96], [64, 64], [84, 38, true], [104, 38, true], [124, 64], [144, 104], [164, 60], [184, 30]]
const CUT: Bars = [[6, 40], [26, 74], [62, 50, true], [82, 84, true], [102, 42, true], [142, 88], [162, 52], [182, 30]]
const LOOP = 'M100 70C84 44 68 36 52 36a34 34 0 0 0 0 68c16 0 32-8 48-34s32-34 48-34a34 34 0 0 1 0 68c-16 0-32-8-48-34z'

const bars = (list: Bars) =>
  list.map(([x, height, quiet]) => <rect key={x} className={quiet ? 'quiet' : undefined} x={x} y={70 - height / 2} width="13" height={height} rx="6.5" />)

const DRAWINGS = {
  mix: bars(MIX),
  konnekt: (
    <>
      <rect x="14" y="30" width="112" height="72" rx="10" />
      <path d="M4 118h132" />
      <rect x="150" y="46" width="42" height="76" rx="11" />
      <path d="M164 58h14" />
      <path className="full" d="M62 54v24l20-12z" />
      <path d="M160 24q11-9 22 0M152 13q19-15 38 0" />
    </>
  ),
  edit: (
    <>
      {bars(CUT)}
      <path d="M50 14v112M130 14v112" />
      <circle className="full" cx="50" cy="14" r="6" />
      <circle className="full" cx="130" cy="14" r="6" />
    </>
  ),
  endless: (
    <>
      <path d={LOOP} strokeWidth="24" />
      <path className="hollow" d={LOOP} strokeWidth="12" />
    </>
  ),
  yours: (
    <>
      <path d="M20 34h160M20 70h160M20 106h160" />
      <g className="knobs">
        <circle cx="66" cy="34" r="13" />
        <circle cx="138" cy="70" r="13" />
        <circle cx="92" cy="106" r="13" />
      </g>
    </>
  ),
}

/** The line drawings of the introduction, in the look of the logo. */
export function WelcomeDrawing({ name }: { name: keyof typeof DRAWINGS }) {
  return (
    <svg className="welcome__drawing" viewBox="-8 -2 216 140" aria-hidden="true">
      {DRAWINGS[name]}
    </svg>
  )
}
