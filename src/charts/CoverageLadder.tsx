import { useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { LadderMonth } from '@shared/procurement-views'
import { PALETTE } from '../design/tokens'
import { fmtKt, fmtNum, fmtPct, fmtTonnes } from '../design/format'
import { type Box, bandPath, linePath, nearestIndex, plotH, plotW, scale, ticks } from './util'
import { AXIS_TEXT, ChartEmpty, ChartLegend, ChartTooltip, GRID, useChartWidth, type TooltipRow } from './frame'
import { STATUS_MARKER, ladderStacks, monthLabel } from './procurement-util'

// Monthly coverage ladder: the engine's layers (stock on hand → fixed physical → contracted with
// the price still open → delta-adjusted derivatives) stacked per month, the open remainder to
// P50 as a dashed outline, the P10–P90 requirement band, the P50 line and the policy corridor
// actually enforced (effectiveMinPct..effectiveMaxPct, already capped at P10 by the engine).
// Nothing is recomputed: status, corridor and cap come from each CoverageCell. Colour is never
// the only signal — every breach or capped month carries a text marker and the aria-label lists
// them. Two decisions: with `onSelect` the svg is a role="group" (an img's children are
// presentational, so month buttons inside one would be hidden from assistive technology), and
// the Modeled hue is spent only on the cap tick and marker, never on a data layer.

export interface CoverageLadderProps {
  months: LadderMonth[]
  /** Tonnes, or every layer as a percentage of the month's P50 requirement. */
  unit: 'pct' | 'tonnes'
  height?: number
  onSelect?: (month: string) => void
}

const LAYER = [
  { key: 'inventory', label: 'Inventory on hand', color: PALETTE.series[5] },
  { key: 'fixedPhysical', label: 'Fixed physical', color: PALETTE.series[1] },
  { key: 'contractedOpen', label: 'Contracted, price open', color: PALETTE.series[3] },
  { key: 'derivatives', label: 'Derivatives (delta)', color: PALETTE.series[2] },
] as const

const STATUS_TEXT: Record<string, string> = {
  capped: 'P10 cap below the band minimum: the hard cap lowers the floor',
  below_min: 'Price-protected cover below the effective minimum',
  above_max: 'Price-protected cover above the effective maximum',
}

export function CoverageLadder({ months, unit, height = 240, onSelect }: CoverageLadderProps) {
  const [ref, width] = useChartWidth()
  const [hover, setHover] = useState<number | null>(null)
  const n = months.length
  const interactive = onSelect != null
  const box: Box = { w: width, h: height, ml: 56, mr: 12, mt: 16, mb: 30 }

  const geo = useMemo(() => {
    const bandW = plotW(box) / Math.max(1, n)
    const x = (i: number) => box.ml + (i + 0.5) * bandW
    const scaleOf = (c: LadderMonth) => (unit === 'pct' ? (c.r50 > 0 ? 100 / c.r50 : 0) : 1)
    const rows = months.map((c) => {
      const s = ladderStacks(c)
      const k = scaleOf(c)
      const corridor = c.effectiveMinPct != null && c.effectiveMaxPct != null ? (unit === 'pct' ? { lo: c.effectiveMinPct, hi: c.effectiveMaxPct } : { lo: (c.effectiveMinPct / 100) * c.r50, hi: (c.effectiveMaxPct / 100) * c.r50 }) : null
      return {
        cell: c,
        stacks: s,
        layers: LAYER.map((l) => s[l.key] * k),
        covered: s.covered * k,
        p50: c.r50 * k,
        p10: c.r10 * k,
        p90: c.r90 * k,
        corridor,
        marker: STATUS_MARKER[c.status],
        capBinding: c.band != null && c.effectiveMaxPct != null && c.effectiveMaxPct < c.band.maxPct,
      }
    })
    let hi = unit === 'pct' ? 110 : 1
    for (const r of rows) hi = Math.max(hi, r.p90, r.covered, r.corridor?.hi ?? 0)
    // 8 % headroom keeps the status marker above the tallest bar inside the plot
    const y = scale(0, hi * 1.08, box.mt + plotH(box), box.mt)
    return { bandW, x, y, hi, rows, px: rows.map((_, i) => x(i)) }
    // box is derived from width/height
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [months, unit, width, height])

  if (n === 0) return <ChartEmpty height={height}>No coverage months to show — the ladder has no cells yet.</ChartEmpty>

  const { bandW, x, y, hi, rows, px } = geo
  const barW = bandW * 0.62
  const fmtY = (v: number) => (unit === 'pct' ? `${fmtNum(v, 0)}%` : fmtKt(v, 0))
  const fmtV = (v: number) => (unit === 'pct' ? `${fmtNum(v, 1)}%` : fmtTonnes(v))
  const yt = ticks(0, hi, Math.max(3, Math.floor(height / 55)))
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(width / 64))))
  const wide = bandW >= 48

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const k = nearestIndex(px, e.clientX - rect.left)
    setHover(k >= 0 ? k : null)
  }
  const select = (month: string) => onSelect?.(month)
  const onKey = (e: KeyboardEvent<SVGGElement>, month: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      select(month)
    }
  }

  const breaches = rows.filter((r) => r.cell.breaches.length > 0)
  const capped = rows.filter((r) => r.cell.status === 'capped')
  const list = (xs: typeof rows) => xs.map((r) => monthLabel(r.cell.month)).join(', ')
  const ariaLabel = `Coverage ladder, ${n} months ${monthLabel(months[0].month)} to ${monthLabel(months[n - 1].month)}, in ${unit === 'pct' ? 'percent of P50' : 'tonnes'}: ${breaches.length} month${breaches.length === 1 ? '' : 's'} with a breach${breaches.length ? ` (${list(breaches)})` : ''}, ${capped.length} capped by the P10 rule${capped.length ? ` (${list(capped)})` : ''}; layers inventory, fixed physical, contracted with the price open and derivatives inside the policy corridor, with the P50 line and the P10–P90 band.`

  const h = hover
  const hr = h !== null ? rows[h] : null
  // A month without a requirement has no percentage of P50: the layer rows read "—" like the engine's measures.
  const layerText = (v: number) => (unit === 'pct' && hr != null && hr.cell.r50 <= 0 ? '—' : fmtV(v))
  const pctText = (p: number | null) => fmtPct(p == null ? null : p / 100, 1)
  const tooltipRows: TooltipRow[] = hr
    ? [
        { label: 'P50 requirement', value: fmtTonnes(hr.cell.r50) },
        { label: 'P10–P90', value: `${fmtTonnes(hr.cell.r10)} – ${fmtTonnes(hr.cell.r90)}` },
        ...LAYER.map((l, i) => ({ label: l.label, value: layerText(hr.layers[i]), color: l.color })),
        { label: 'Open to P50', value: layerText(unit === 'pct' ? (hr.cell.r50 > 0 ? (100 * hr.stacks.open) / hr.cell.r50 : 0) : hr.stacks.open) },
        { label: 'Price-protected', value: pctText(hr.cell.pct.priceProtected) },
        { label: 'Volume secured', value: pctText(hr.cell.pct.volumeSecured) },
        { label: 'Basis-fixed', value: pctText(hr.cell.pct.basisFixed) },
        { label: 'Corridor (effective)', value: hr.cell.effectiveMinPct != null && hr.cell.effectiveMaxPct != null ? `${fmtNum(hr.cell.effectiveMinPct, 0)}–${fmtNum(hr.cell.effectiveMaxPct, 0)}%` : '—' },
        { label: 'P10 cap', value: hr.cell.p10CapPct != null ? `${fmtNum(hr.cell.p10CapPct, 0)}%` : '—' },
        { label: 'Status', value: hr.cell.status.replace('_', ' ') + (hr.cell.breaches.length ? ` · ${hr.cell.breaches.map((b) => b.replace('_', ' ')).join(', ')}` : '') },
      ]
    : []

  return (
    <figure>
      <div ref={ref} className="relative w-full select-none">
        <svg width={width} height={height} role={interactive ? 'group' : 'img'} aria-label={ariaLabel} onPointerMove={onMove} onPointerLeave={() => setHover(null)} className="block touch-none">
          {yt.map((t) => (
            <g key={t}>
              <line x1={box.ml} x2={box.ml + plotW(box)} y1={y(t)} y2={y(t)} style={GRID} opacity={0.6} />
              <text x={box.ml - 6} y={y(t) + 3} textAnchor="end" style={AXIS_TEXT}>
                {fmtY(t)}
              </text>
            </g>
          ))}
          {/* policy corridor: stepped per month (bands change by bucket) */}
          {rows.map((r, i) =>
            r.corridor ? <rect key={`c-${r.cell.month}`} x={x(i) - bandW / 2} width={bandW} y={y(r.corridor.hi)} height={Math.max(0, y(r.corridor.lo) - y(r.corridor.hi))} style={{ fill: PALETTE.brand }} opacity={0.1} /> : null,
          )}
          {/* P10–P90 requirement band */}
          <path
            d={bandPath(
              px,
              rows.map((r) => y(r.p90)),
              rows.map((r) => y(r.p10)),
            )}
            style={{ fill: PALETTE.muted }}
            opacity={0.12}
          />
          {rows.map((r, i) => {
            let top = 0
            const month = r.cell.month
            return (
              <g
                key={month}
                role={interactive ? 'button' : undefined}
                tabIndex={interactive ? 0 : undefined}
                aria-label={interactive ? `${monthLabel(month)}: ${r.cell.status.replace('_', ' ')}` : undefined}
                onClick={interactive ? () => select(month) : undefined}
                onKeyDown={interactive ? (e) => onKey(e, month) : undefined}
                className={interactive ? 'cursor-pointer' : undefined}
              >
                {interactive && <rect x={x(i) - bandW / 2} width={bandW} y={box.mt} height={plotH(box)} fill="transparent" />}
                {LAYER.map((l, k) => {
                  const v = r.layers[k]
                  if (!(v > 0)) return null
                  const y1 = y(top + v)
                  const el = <rect key={l.key} x={x(i) - barW / 2} width={barW} y={y1} height={Math.max(0, y(top) - y1)} style={{ fill: l.color }} opacity={0.9} />
                  top += v
                  return el
                })}
                {r.p50 > r.covered && <rect x={x(i) - barW / 2} width={barW} y={y(r.p50)} height={Math.max(0, y(r.covered) - y(r.p50))} fill="none" style={{ stroke: PALETTE.muted }} strokeWidth={1} strokeDasharray="2 2" opacity={0.8} />}
                {r.capBinding && r.corridor && (
                  <line x1={x(i) - bandW / 2 + 1} x2={x(i) + bandW / 2 - 1} y1={y(r.corridor.hi)} y2={y(r.corridor.hi)} style={{ stroke: PALETTE.modeled }} strokeWidth={2}>
                    <title>{`Policy max capped at P10/P50 = ${fmtNum(r.cell.p10CapPct, 0)}%`}</title>
                  </line>
                )}
                {r.marker && (
                  <text x={x(i)} y={y(Math.max(r.covered, r.p50)) - 5} textAnchor="middle" style={{ ...AXIS_TEXT, fontSize: 9, fill: r.cell.status === 'capped' ? PALETTE.modeled : PALETTE.neg }} fontWeight={600}>
                    <title>{STATUS_TEXT[r.cell.status]}</title>
                    {wide ? r.marker.long : r.marker.short}
                  </text>
                )}
              </g>
            )
          })}
          <path d={linePath(rows.map((r, i) => [x(i), y(r.p50)]))} fill="none" style={{ stroke: PALETTE.foreground }} strokeWidth={1.4} />
          {rows.map((r, i) =>
            i % every === 0 ? (
              <text key={`m-${r.cell.month}`} x={x(i)} y={height - 8} textAnchor="middle" style={AXIS_TEXT}>
                {monthLabel(r.cell.month)}
              </text>
            ) : null,
          )}
          {h !== null && <line x1={px[h]} x2={px[h]} y1={box.mt} y2={box.mt + plotH(box)} style={{ stroke: PALETTE.muted }} strokeWidth={1} opacity={0.5} />}
        </svg>
        {hr && h !== null && <ChartTooltip x={px[h]} y={box.mt} width={width} title={`${monthLabel(hr.cell.month)}${hr.cell.bucket ? ` · ${hr.cell.bucket}` : ''}`} rows={tooltipRows} />}
      </div>
      <ChartLegend
        items={[
          ...LAYER.map((l) => ({ label: l.label, color: l.color, area: true })),
          { label: 'Open to P50 (dashed)', color: PALETTE.muted, dash: true },
          { label: 'P50 requirement', color: PALETTE.foreground },
          { label: 'P10–P90 band', color: PALETTE.muted, area: true },
          { label: 'Policy corridor (effective, capped at P10)', color: PALETTE.brand, area: true },
          { label: 'Cap binding (P10 rule)', color: PALETTE.modeled },
        ]}
      />
    </figure>
  )
}
