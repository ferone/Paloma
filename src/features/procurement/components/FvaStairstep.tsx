import { FVA_STEPS, type FvaStep, type FvaStepId, type HorizonBucket } from '@shared/procurement/forecast'
import { PALETTE } from '../../../design/tokens'
import { fmtNum, fmtSigned } from '../../../design/format'
import { ChartEmpty, useChartWidth } from '../../../charts'
import { AXIS_TEXT, GRID } from '../../../charts/frame'
import { type Box, plotH, plotW, scale, ticks } from '../../../charts/util'

// Forecast value added as a stair: the error of each step of the process (naive → futures →
// stat → ML/TSFM → ensemble → override → committee) drawn as a horizontal tread at its level,
// risers between treads, the value above each tread and the delta vs the previous step in
// pos/neg text. One bucket at a time (default h1–3): FVA across buckets is not one series.
// A step without a score (n = 0) says "not scored" instead of pretending to be zero.
// On a narrow chart (a phone leaves each step about 40 px) no two labels may overlap: the step
// names alternate between two rows, so each has two bands' width, and a run of consecutive
// unscored steps carries one "not scored" centred on the run (on two lines when even the run is
// too narrow). A name is centred on its band but never runs past the drawing: on a 320 px phone
// the chart is about 262 px wide, the last band's centre lies nearer the edge than half of
// "Committee", and that name moves in until it ends at the edge (the drawing's edge, not the
// plot's: ending at the plot's would cross "Ensemble" on the same row). Label widths are
// estimated from the axis font, never measured, so the layout is the same in every renderer; a
// wide chart keeps one row of names and one mark per step.

const STEP_LABEL: Record<FvaStepId, string> = { naive: 'Naive', futures: 'Futures', stat: 'Stat', ml: 'ML/TSFM', ensemble: 'Ensemble', override: 'Override', committee: 'Committee' }
const NOT_SCORED = 'not scored'
/** Plot margins, px: the y ticks on the left. */
const ML = 44
const MR = 10
/** Advance of one character of AXIS_TEXT (10 px Geist Mono, 0.6 em), with a little room. */
const CHAR_PX = 6.2
/** Clear space a label keeps inside the span it is centred on, px. */
const LABEL_GAP = 4
/** Baseline step between the two rows of step names, px (a 10 px glyph box with its descenders fits in it). */
const ROW_STEP = 14
/** Baseline step between the two lines of a "not scored" mark, px. */
const LINE_STEP = 12

/** Estimated width of a label set in AXIS_TEXT, px. */
const labelW = (label: string): number => label.length * CHAR_PX
/** Whether a label set in AXIS_TEXT fits a span of `span` px with its clear space. */
const fits = (label: string, span: number): boolean => labelW(label) + LABEL_GAP <= span

export function FvaStairstep({ steps, unit, bucket, height = 160 }: { steps: FvaStep[]; unit: string; bucket?: HorizonBucket; height?: number }) {
  const [ref, width] = useChartWidth()
  const use = bucket ?? (steps.some((s) => s.bucket === 'h1-3') ? 'h1-3' : steps[0]?.bucket)
  const ordered = FVA_STEPS.map((id) => steps.find((s) => s.bucket === use && s.step === id) ?? null)
  const scored = ordered.filter((s): s is FvaStep => s != null && s.value != null)
  if (scored.length === 0) return <ChartEmpty height={height}>No forecast value added scored yet{use ? ` for ${use}` : ''}.</ChartEmpty>

  const n = ordered.length
  const bandW = plotW({ w: width, h: height, ml: ML, mr: MR, mt: 0, mb: 0 }) / n
  // Too narrow for the names side by side: they alternate between two rows and the drawing grows by one row, so the plot keeps its height.
  const stagger = !FVA_STEPS.every((id) => fits(STEP_LABEL[id], bandW))
  const svgH = height + (stagger ? ROW_STEP : 0)
  const box: Box = { w: width, h: svgH, ml: ML, mr: MR, mt: 26, mb: 24 + (stagger ? ROW_STEP : 0) }
  const x0 = (i: number) => box.ml + i * bandW
  // A step name at its band's centre, moved in just enough to stay inside the drawing.
  const nameX = (i: number) => {
    const half = labelW(STEP_LABEL[FVA_STEPS[i]]) / 2
    return Math.min(Math.max(x0(i) + bandW / 2, half), width - half)
  }
  const hi = Math.max(...scored.map((s) => s.value as number)) * 1.15 || 1
  const y = scale(0, hi, box.mt + plotH(box), box.mt)
  const midY = box.mt + plotH(box) / 2
  const metric = scored[0].metric.toUpperCase()
  const described = ordered
    .map((s, i) => `${STEP_LABEL[FVA_STEPS[i]]} ${s?.value == null ? 'not scored' : `${fmtNum(s.value, 1)}${s.deltaVsPrev == null ? '' : ` (${fmtSigned(s.deltaVsPrev, 1)})`}`}`)
    .join(' → ')
  const label = `Forecast value added, ${use}, ${metric} in ${unit}: ${described}.`

  // Each tread remembers the previous scored level so the riser can be drawn to it.
  const treads: { id: FvaStepId; step: FvaStep | null; from: number | null }[] = []
  let prev: number | null = null
  for (let i = 0; i < ordered.length; i++) {
    const s = ordered[i]
    treads.push({ id: FVA_STEPS[i], step: s, from: prev })
    if (s?.value != null) prev = s.value
  }

  // The "not scored" marks: one per unscored step while the mark fits its band, else one centred on each run of consecutive unscored steps.
  const perStep = fits(NOT_SCORED, bandW)
  const marks: { from: number; x: number; lines: string[] }[] = []
  for (let i = 0; i < n; i++) {
    if (ordered[i]?.value != null) continue
    let to = i
    if (!perStep) while (to + 1 < n && ordered[to + 1]?.value == null) to++
    const span = (to - i + 1) * bandW
    marks.push({ from: i, x: x0(i) + span / 2, lines: fits(NOT_SCORED, span) ? [NOT_SCORED] : ['not', 'scored'] })
    i = to
  }

  return (
    <figure>
      <div ref={ref} className="relative w-full">
        <svg width={width} height={svgH} role="img" aria-label={label} className="block">
          {ticks(0, hi, 3).map((t) => (
            <g key={t}>
              <line x1={box.ml} x2={box.ml + plotW(box)} y1={y(t)} y2={y(t)} style={GRID} opacity={0.6} />
              <text x={box.ml - 6} y={y(t) + 3} textAnchor="end" style={AXIS_TEXT}>
                {fmtNum(t, t < 10 ? 1 : 0)}
              </text>
            </g>
          ))}
          {treads.map(({ id, step: s, from }, i) => {
            const cx = x0(i) + bandW / 2
            const v = s?.value ?? null
            return (
              <g key={id}>
                {v != null && (
                  <>
                    {from != null && <line x1={x0(i)} x2={x0(i)} y1={y(from)} y2={y(v)} style={{ stroke: PALETTE.muted }} strokeWidth={1} strokeDasharray="2 2" />}
                    <line x1={x0(i) + 2} x2={x0(i + 1) - 2} y1={y(v)} y2={y(v)} style={{ stroke: PALETTE.foreground }} strokeWidth={2} />
                    <text x={cx} y={y(v) - 4} textAnchor="middle" style={{ ...AXIS_TEXT, fill: PALETTE.foreground }}>
                      {fmtNum(v, 1)}
                    </text>
                    {s?.deltaVsPrev != null && (
                      <text x={cx} y={box.mt - 12} textAnchor="middle" style={{ ...AXIS_TEXT, fill: s.deltaVsPrev < 0 ? PALETTE.pos : s.deltaVsPrev > 0 ? PALETTE.neg : PALETTE.muted }}>
                        {fmtSigned(s.deltaVsPrev, 1)}
                      </text>
                    )}
                  </>
                )}
                {/* Staggered names: the even steps on the upper row, the odd ones on the lower. */}
                <text x={nameX(i)} y={svgH - 8 - (stagger && i % 2 === 0 ? ROW_STEP : 0)} textAnchor="middle" style={AXIS_TEXT}>
                  {STEP_LABEL[id]}
                </text>
              </g>
            )
          })}
          {marks.map((m) => (
            <text key={m.from} x={m.x} y={midY} textAnchor="middle" style={{ ...AXIS_TEXT, fill: PALETTE.faint }}>
              {m.lines.length === 1
                ? m.lines[0]
                : m.lines.map((line, k) => (
                    <tspan key={line} x={m.x} y={midY - LINE_STEP / 3 + k * LINE_STEP}>
                      {line}
                    </tspan>
                  ))}
            </text>
          ))}
        </svg>
      </div>
      <figcaption className="mt-1 text-2xs text-muted">
        {metric} ({unit}) of each step minus the previous one, {use}. A negative delta reduces the error; a positive step is waste. Override and committee steps score once they have a track record.
      </figcaption>
    </figure>
  )
}
