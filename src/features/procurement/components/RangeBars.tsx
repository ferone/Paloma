import { PALETTE } from '../../../design/tokens'
import { fmtPhpCompact } from '../../../design/format'
import { ChartEmpty, useChartWidth } from '../../../charts'
import { AXIS_TEXT } from '../../../charts/frame'
import { type Box, extent, plotW, scale, ticks } from '../../../charts/util'

// Cost-at-risk before and after a proposed action: one horizontal P5–P95 bar per row with the
// P50 tick, the expected cost as a hollow marker and the budget as a dashed vertical line. The
// numbers travel in the aria-label, so the comparison survives without the picture.

export interface RangeBarRow {
  label: string
  p5: number
  p50: number
  p95: number
  expected?: number | null
}

export function RangeBars({ rows, budget, format = fmtPhpCompact, height }: { rows: RangeBarRow[]; budget: number | null; format?: (v: number) => string; height?: number }) {
  const [ref, width] = useChartWidth()
  if (rows.length === 0) return <ChartEmpty height={height ?? 96}>No cost distribution to show.</ChartEmpty>
  const rowH = 30
  const h = height ?? rows.length * rowH + 30
  const box: Box = { w: width, h, ml: 72, mr: 12, mt: 6, mb: 22 }
  const [lo, hi] = extent([...rows.flatMap((r) => [r.p5, r.p95, r.expected ?? null]), budget], 0.08)
  const x = scale(lo, hi, box.ml, box.ml + plotW(box))
  const label = `Cost distribution${budget != null ? ` against a budget of ${format(budget)}` : ''}: ${rows.map((r) => `${r.label} P5 ${format(r.p5)}, P50 ${format(r.p50)}, P95 ${format(r.p95)}${r.expected != null ? `, expected ${format(r.expected)}` : ''}`).join('; ')}.`
  return (
    <figure>
      <div ref={ref} className="relative w-full">
        <svg width={width} height={h} role="img" aria-label={label} className="block">
          {ticks(lo, hi, 3).map((t) => (
            <text key={t} x={x(t)} y={h - 6} textAnchor="middle" style={AXIS_TEXT}>
              {format(t)}
            </text>
          ))}
          {rows.map((r, i) => {
            const cy = box.mt + i * rowH + rowH / 2
            return (
              <g key={r.label}>
                <text x={box.ml - 8} y={cy + 3} textAnchor="end" style={{ ...AXIS_TEXT, fill: PALETTE.foreground }}>
                  {r.label}
                </text>
                <rect x={x(r.p5)} y={cy - 7} width={Math.max(1, x(r.p95) - x(r.p5))} height={14} style={{ fill: PALETTE.series[1] }} opacity={0.35} />
                <line x1={x(r.p5)} x2={x(r.p5)} y1={cy - 7} y2={cy + 7} style={{ stroke: PALETTE.series[1] }} strokeWidth={1.5} />
                <line x1={x(r.p95)} x2={x(r.p95)} y1={cy - 7} y2={cy + 7} style={{ stroke: PALETTE.series[1] }} strokeWidth={1.5} />
                <line x1={x(r.p50)} x2={x(r.p50)} y1={cy - 9} y2={cy + 9} style={{ stroke: PALETTE.foreground }} strokeWidth={2}>
                  <title>{`${r.label}: P5 ${format(r.p5)} · P50 ${format(r.p50)} · P95 ${format(r.p95)}`}</title>
                </line>
                {r.expected != null && <circle cx={x(r.expected)} cy={cy} r={3} fill="none" style={{ stroke: PALETTE.foreground }} strokeWidth={1.2} />}
              </g>
            )
          })}
          {budget != null && (
            <g>
              <line x1={x(budget)} x2={x(budget)} y1={box.mt - 2} y2={h - box.mb + 2} style={{ stroke: PALETTE.brand }} strokeWidth={1} strokeDasharray="4 3" />
              <text x={x(budget) + 4} y={box.mt + 8} style={{ ...AXIS_TEXT, fill: PALETTE.brand }}>
                Budget
              </text>
            </g>
          )}
        </svg>
      </div>
      <figcaption className="mt-1 text-2xs text-muted">Bar P5–P95 · thick tick P50 · hollow circle expected cost · dashed line budget.</figcaption>
    </figure>
  )
}
