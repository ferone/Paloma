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

const STEP_LABEL: Record<FvaStepId, string> = { naive: 'Naive', futures: 'Futures', stat: 'Stat', ml: 'ML/TSFM', ensemble: 'Ensemble', override: 'Override', committee: 'Committee' }

export function FvaStairstep({ steps, unit, bucket, height = 160 }: { steps: FvaStep[]; unit: string; bucket?: HorizonBucket; height?: number }) {
  const [ref, width] = useChartWidth()
  const use = bucket ?? (steps.some((s) => s.bucket === 'h1-3') ? 'h1-3' : steps[0]?.bucket)
  const ordered = FVA_STEPS.map((id) => steps.find((s) => s.bucket === use && s.step === id) ?? null)
  const scored = ordered.filter((s): s is FvaStep => s != null && s.value != null)
  if (scored.length === 0) return <ChartEmpty height={height}>No forecast value added scored yet{use ? ` for ${use}` : ''}.</ChartEmpty>

  const box: Box = { w: width, h: height, ml: 44, mr: 10, mt: 26, mb: 24 }
  const n = ordered.length
  const bandW = plotW(box) / n
  const x0 = (i: number) => box.ml + i * bandW
  const hi = Math.max(...scored.map((s) => s.value as number)) * 1.15 || 1
  const y = scale(0, hi, box.mt + plotH(box), box.mt)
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

  return (
    <figure>
      <div ref={ref} className="relative w-full">
        <svg width={width} height={height} role="img" aria-label={label} className="block">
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
                {v == null ? (
                  <text x={cx} y={box.mt + plotH(box) / 2} textAnchor="middle" style={{ ...AXIS_TEXT, fill: PALETTE.faint }}>
                    not scored
                  </text>
                ) : (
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
                <text x={cx} y={height - 8} textAnchor="middle" style={AXIS_TEXT}>
                  {STEP_LABEL[id]}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
      <figcaption className="mt-1 text-2xs text-muted">
        {metric} ({unit}) of each step minus the previous one, {use}. A negative delta reduces the error; a positive step is waste. Override and committee steps score once they have a track record.
      </figcaption>
    </figure>
  )
}
