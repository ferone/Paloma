import { useId, useState, type KeyboardEvent } from 'react'
import { PALETTE } from '../design/tokens'
import { fmtPhp, fmtPhpCompact, fmtUsd, fmtUsdCompact } from '../design/format'
import { type Box, extent, plotH, plotW, scale, ticks } from './util'
import { AXIS_TEXT, ChartEmpty, ChartLegend, ChartTooltip, GRID, useChartWidth, type TooltipRow } from './frame'
import { waterfallCumulative, waterfallTie, type WaterfallChartLeg } from './procurement-util'

// Cumulative waterfall: additive legs (landed cost per tonne, or a budget → actual variance
// bridge) as floating bars ending in one total bar. Modeled legs are hatched with an SVG pattern
// and say so in the tooltip; a leg with a derivation is a keyboard-reachable button that hands
// its key to `onSelectLeg` (the svg is then a role="group", because an img's children are
// presentational). Decisions: `total` is the stored PHP total and is drawn only in the PHP view,
// where a gap to the legs is printed in the aria-label and the total's tooltip rather than drawn
// silently; the USD view has no stored total, so its final bar is the sum of the quoted USD legs
// and says so. Signed pos/neg colouring is opt-in (`signed`), because on a cost build-up every
// leg is a cost and reads "adverse" otherwise; the hatch pattern id is built from a sanitised
// useId so several waterfalls on one page never share a <pattern>.

export interface WaterfallProps {
  legs: WaterfallChartLeg[]
  /** The stored PHP total the legs' phpT add up to (the server asserts it within 1e-6). Drawn in the PHP view only; the USD view totals the quoted usdT legs. */
  total: number
  currency: 'PHP' | 'USD'
  /** A reference level in the chart currency (a budget). */
  refLine?: { label: string; value: number }
  /** Variance bridges: a positive leg is adverse (neg colour), a negative one favourable (pos colour). */
  signed?: boolean
  totalLabel?: string
  height?: number
  format?: (v: number) => string
  ariaLabel?: string
  onSelectLeg?: (key: string, leg: WaterfallChartLeg) => void
}

const SERIES_LEG = PALETTE.series[1]
const MARGIN = { ml: 64, mr: 12, mt: 12 } as const

function defaultFormat(currency: 'PHP' | 'USD', magnitude: number): (v: number) => string {
  if (currency === 'PHP') return magnitude >= 100_000 ? fmtPhpCompact : (v) => fmtPhp(v, 0)
  return magnitude >= 100_000 ? fmtUsdCompact : (v) => fmtUsd(v, magnitude >= 1000 ? 0 : 1)
}

export function Waterfall({ legs, total, currency, refLine, signed = false, totalLabel = 'Total', height = 260, format, ariaLabel, onSelectLeg }: WaterfallProps) {
  const [ref, width] = useChartWidth()
  const [hover, setHover] = useState<number | null>(null)
  const hatchId = `wf-hatch-${useId().replace(/[^\w-]/g, '')}`
  const bars = waterfallCumulative(legs, currency)
  const tie = waterfallTie(bars, total)
  const stored = currency === 'PHP'
  const drawnTotal = stored ? total : tie.legSum
  const n = bars.length + 1
  const interactive = onSelectLeg != null
  // Bands under 70 px rotate and truncate their axis labels, so the bottom margin grows with them.
  const narrow = (width - MARGIN.ml - MARGIN.mr) / n < 70
  const box: Box = { w: width, h: height, ...MARGIN, mb: narrow ? 92 : 44 }

  if (legs.length === 0) return <ChartEmpty height={height}>No cost legs to show.</ChartEmpty>

  const values = [0, drawnTotal, ...bars.flatMap((b) => [b.from, b.to]), ...(refLine ? [refLine.value] : [])]
  const [lo, hi] = extent(values)
  const magnitude = Math.max(...values.map((v) => Math.abs(v)))
  const fmt = format ?? defaultFormat(currency, magnitude)
  const bandW = plotW(box) / n
  const barW = bandW * 0.64
  const x = (i: number) => box.ml + (i + 0.5) * bandW
  const y = scale(lo, hi, box.mt + plotH(box), box.mt)
  const yt = ticks(lo, hi, Math.max(3, Math.floor(height / 55)))
  const legFill = (v: number | null) => (signed && v != null && v !== 0 ? (v > 0 ? PALETTE.neg : PALETTE.pos) : SERIES_LEG)

  const quoted = bars.length - tie.unquoted
  // What the final bar is: the stored total (tied, or with its gap named), or the sum of the quoted USD legs.
  const totalText = stored
    ? tie.tied
      ? `${totalLabel.toLowerCase()} ${fmt(total)}`
      : `${totalLabel.toLowerCase()} ${fmt(total)} (stored) — the legs sum to ${fmt(tie.legSum)}, ${fmt(Math.abs(tie.diff))} off`
    : `${totalLabel.toLowerCase()} ${fmt(tie.legSum)} (sum of the ${quoted} quoted leg${quoted === 1 ? '' : 's'}${tie.unquoted ? `; ${tie.unquoted} not quoted in USD` : ''})`
  const describe = (b: (typeof bars)[number]) => `${b.label} ${b.value == null ? 'not quoted' : fmt(b.value)}${b.modeled ? ' (modeled)' : ''}`
  const label = `${ariaLabel ?? 'Cost waterfall'}: ${bars.map(describe).join(', ')}; ${totalText}${refLine ? `; ${refLine.label} ${fmt(refLine.value)}` : ''}.`

  const axisLabel = (text: string) => (narrow ? (text.length > 18 ? `${text.slice(0, 17)}…` : text) : text)
  const twoLine = (text: string): [string, string | null] => {
    if (narrow || text.length <= 12) return [text, null]
    const k = text.indexOf(' ')
    return k > 0 ? [text.slice(0, k), text.slice(k + 1)] : [text, null]
  }
  const onKey = (e: KeyboardEvent<SVGGElement>, fn: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      fn()
    }
  }

  const totalRows: TooltipRow[] = stored
    ? [{ label: tie.tied ? totalLabel : `${totalLabel} (stored)`, value: fmt(total), color: PALETTE.foreground }, ...(tie.tied ? [] : [{ label: 'Legs sum to', value: fmt(tie.legSum) }, { label: 'Difference', value: fmt(tie.diff) }])]
    : [{ label: `${totalLabel} (quoted legs)`, value: fmt(tie.legSum), color: PALETTE.foreground }, { label: 'Quoted in USD', value: `${quoted} of ${bars.length} legs` }]
  const hb = hover !== null ? (hover < bars.length ? bars[hover] : null) : null
  const tooltip: { title: string; rows: TooltipRow[] } | null =
    hover === null
      ? null
      : hb
        ? {
            title: hb.label,
            rows: [
              { label: 'Leg', value: hb.value == null ? '— (no quote in this currency)' : fmt(hb.value), color: legFill(hb.value) },
              { label: 'Running total', value: fmt(hb.to) },
              ...(hb.modeled ? [{ label: 'Modeled', value: 'yes · hatched', color: PALETTE.modeled }] : []),
              ...(hb.note ? [{ label: 'Note', value: hb.note }] : []),
              ...(onSelectLeg && hb.derivationId ? [{ label: 'Derivation', value: 'click to open' }] : []),
            ],
          }
        : { title: totalLabel, rows: totalRows }

  return (
    <figure>
      <div ref={ref} className="relative w-full select-none">
        <svg width={width} height={height} role={interactive ? 'group' : 'img'} aria-label={label} onPointerLeave={() => setHover(null)} className="block">
          <defs>
            <pattern id={hatchId} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1={0} y1={0} x2={0} y2={6} style={{ stroke: PALETTE.modeled }} strokeWidth={1.5} />
            </pattern>
          </defs>
          {yt.map((t) => (
            <g key={t}>
              <line x1={box.ml} x2={box.ml + plotW(box)} y1={y(t)} y2={y(t)} style={GRID} opacity={0.6} />
              <text x={box.ml - 6} y={y(t) + 3} textAnchor="end" style={AXIS_TEXT}>
                {fmt(t)}
              </text>
            </g>
          ))}
          {bars.map((b, i) => {
            const clickable = interactive && b.derivationId != null
            const open = () => onSelectLeg?.(b.key, legs[i])
            const top = Math.min(b.from, b.to)
            const bottom = Math.max(b.from, b.to)
            const [l1, l2] = twoLine(axisLabel(b.label))
            return (
              <g
                key={b.key}
                role={clickable ? 'button' : undefined}
                tabIndex={clickable ? 0 : undefined}
                aria-label={clickable ? `${b.label}: ${b.value == null ? 'not quoted' : fmt(b.value)}${b.modeled ? ' (modeled)' : ''} — show derivation` : undefined}
                onClick={clickable ? open : undefined}
                onKeyDown={clickable ? (e) => onKey(e, open) : undefined}
                onPointerEnter={() => setHover(i)}
                className={clickable ? 'cursor-pointer' : undefined}
              >
                <rect x={x(i) - bandW / 2} width={bandW} y={box.mt} height={plotH(box)} fill="transparent" />
                {b.value == null ? (
                  <text x={x(i)} y={y(b.from) - 4} textAnchor="middle" style={AXIS_TEXT}>
                    —
                  </text>
                ) : b.value === 0 ? (
                  <line x1={x(i) - barW / 2} x2={x(i) + barW / 2} y1={y(b.from)} y2={y(b.from)} style={{ stroke: PALETTE.muted }} strokeWidth={1.5} />
                ) : (
                  <>
                    <rect x={x(i) - barW / 2} width={barW} y={y(bottom)} height={Math.max(1, y(top) - y(bottom))} style={{ fill: legFill(b.value) }} opacity={0.75} />
                    {b.modeled && (
                      <rect x={x(i) - barW / 2} width={barW} y={y(bottom)} height={Math.max(1, y(top) - y(bottom))} fill={`url(#${hatchId})`} opacity={0.6}>
                        <title>{`${b.label} (Modeled)`}</title>
                      </rect>
                    )}
                  </>
                )}
                {/* connector to the next leg (or to the total bar after the last leg) */}
                <line x1={x(i) + barW / 2} x2={x(i + 1) - barW / 2} y1={y(b.to)} y2={y(b.to)} style={{ stroke: PALETTE.border }} strokeWidth={1} />
                <text
                  x={narrow ? x(i) + 3 : x(i)}
                  y={narrow ? height - box.mb + 10 : height - box.mb + 14}
                  textAnchor={narrow ? 'end' : 'middle'}
                  transform={narrow ? `rotate(-45 ${x(i) + 3} ${height - box.mb + 10})` : undefined}
                  style={AXIS_TEXT}
                >
                  <title>{b.label}</title>
                  {l1}
                  {l2 && (
                    <tspan x={x(i)} dy={11}>
                      {l2}
                    </tspan>
                  )}
                </text>
              </g>
            )
          })}
          <g onPointerEnter={() => setHover(bars.length)}>
            <rect x={x(bars.length) - bandW / 2} width={bandW} y={box.mt} height={plotH(box)} fill="transparent" />
            <rect x={x(bars.length) - barW / 2} width={barW} y={y(Math.max(0, drawnTotal))} height={Math.max(1, Math.abs(y(0) - y(drawnTotal)))} style={{ fill: PALETTE.foreground }} opacity={0.85}>
              {stored && !tie.tied && <title>{`${totalLabel}: stored ${fmt(total)}, legs sum to ${fmt(tie.legSum)}`}</title>}
            </rect>
            <text
              x={narrow ? x(bars.length) + 3 : x(bars.length)}
              y={narrow ? height - box.mb + 10 : height - box.mb + 14}
              textAnchor={narrow ? 'end' : 'middle'}
              transform={narrow ? `rotate(-45 ${x(bars.length) + 3} ${height - box.mb + 10})` : undefined}
              style={{ ...AXIS_TEXT, fill: PALETTE.foreground }}
            >
              {totalLabel}
            </text>
          </g>
          {refLine && (
            <g>
              <line x1={box.ml} x2={box.ml + plotW(box)} y1={y(refLine.value)} y2={y(refLine.value)} style={{ stroke: PALETTE.brand }} strokeWidth={1} strokeDasharray="4 3" opacity={0.9} />
              <text x={box.ml + plotW(box) - 4} y={y(refLine.value) - 3} textAnchor="end" style={{ ...AXIS_TEXT, fill: PALETTE.brand }}>
                {`${refLine.label} ${fmt(refLine.value)}`}
              </text>
            </g>
          )}
        </svg>
        {tooltip && hover !== null && <ChartTooltip x={x(hover)} y={box.mt} width={width} title={tooltip.title} rows={tooltip.rows} />}
      </div>
      <ChartLegend
        items={[
          ...(signed ? [{ label: 'Adverse (cost up)', color: PALETTE.neg, area: true }, { label: 'Favourable (cost down)', color: PALETTE.pos, area: true }] : [{ label: 'Leg', color: SERIES_LEG, area: true }]),
          { label: 'Modeled leg (hatched)', color: PALETTE.modeled, area: true },
          { label: stored ? totalLabel : `${totalLabel} (sum of the quoted legs)`, color: PALETTE.foreground, area: true },
          ...(refLine ? [{ label: refLine.label, color: PALETTE.brand, dash: true }] : []),
        ]}
      />
    </figure>
  )
}
