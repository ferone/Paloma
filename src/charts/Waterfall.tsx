import { useId, useState, type KeyboardEvent, type SVGProps } from 'react'
import { PALETTE } from '../design/tokens'
import { fmtPhp, fmtPhpCompact, fmtUsd, fmtUsdCompact } from '../design/format'
import { type Box, extent, plotH, plotW, scale, ticks } from './util'
import { AXIS_TEXT, ChartEmpty, ChartLegend, ChartTooltip, GRID, useChartWidth, type TooltipRow } from './frame'
import { AXIS_CHAR_PX, LABEL_GAP, columnLabels, textPx, waterfallCumulative, waterfallTie, wrapWords, type WaterfallChartLeg } from './procurement-util'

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
// Every leg name is drawn in full, never cut: the bars stand as COLUMNS while each name wraps into
// at most three lines inside its band (a few legs on a wide chart: a variance bridge), else the
// legs are laid out as ROWS (a fifteen-leg landed cost, any chart on a phone): the name in full on
// the left, wrapped when the column is narrow, the floating bar, the leg's value on the right. A
// row is one hit target from edge to edge, so a ₱0 leg (no bar) still opens its derivation. Label
// widths are estimated from the axis font (procurement-util), never measured.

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
  /** Height of the drawing as columns; as rows the drawing takes the height of its rows. */
  height?: number
  format?: (v: number) => string
  ariaLabel?: string
  onSelectLeg?: (key: string, leg: WaterfallChartLeg) => void
}

const SERIES_LEG = PALETTE.series[1]
const MARGIN = { ml: 64, mr: 12, mt: 12 } as const
/** Baseline step between the lines of a wrapped name, px (1.2 × the 10 px axis font). */
const LINE_STEP = 12
/** Rows: the height of a one-line row and the thickness of its bar, px. */
const ROW_H = 20
const ROW_BAR = 12
/** Rows: the name column takes the longest name, at most this share of the drawing (then the names wrap), never under NAME_MIN px. */
const NAME_SHARE = 0.4
const NAME_MIN = 96
/** Rows: clear space between the name column, the plot and the value column, px. */
const COL_GAP = 8

function defaultFormat(currency: 'PHP' | 'USD', magnitude: number): (v: number) => string {
  if (currency === 'PHP') return magnitude >= 100_000 ? fmtPhpCompact : (v) => fmtPhp(v, 0)
  return magnitude >= 100_000 ? fmtUsdCompact : (v) => fmtUsd(v, magnitude >= 1000 ? 0 : 1)
}

/** A name drawn on one line or more: one line is the text node itself, more are tspans at absolute positions. */
function NameText({ lines, x, y, anchor, style, title }: { lines: string[]; x: number; y: number; anchor: 'start' | 'middle'; style: SVGProps<SVGTextElement>['style']; title?: string }) {
  return (
    <text x={x} y={y} textAnchor={anchor} style={style}>
      {title != null && <title>{title}</title>}
      {lines.length === 1
        ? lines[0]
        : lines.map((l, k) => (
            <tspan key={k} x={x} y={y + k * LINE_STEP}>
              {l}
            </tspan>
          ))}
    </text>
  )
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

  if (legs.length === 0) return <ChartEmpty height={height}>No cost legs to show.</ChartEmpty>

  const values = [0, drawnTotal, ...bars.flatMap((b) => [b.from, b.to]), ...(refLine ? [refLine.value] : [])]
  const [lo, hi] = extent(values)
  const magnitude = Math.max(...values.map((v) => Math.abs(v)))
  const fmt = format ?? defaultFormat(currency, magnitude)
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

  // Columns while every name fits its band on at most three lines; else one row per leg.
  const columns = columnLabels([...bars.map((b) => b.label), totalLabel], (width - MARGIN.ml - MARGIN.mr) / n)

  const onKey = (e: KeyboardEvent<SVGGElement>, fn: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      fn()
    }
  }
  /** The leg's group: a button when the leg owns a derivation (and the chart opens them), and the hover target either way. */
  const legGroup = (b: (typeof bars)[number], i: number): SVGProps<SVGGElement> => {
    const clickable = interactive && b.derivationId != null
    const open = () => onSelectLeg?.(b.key, legs[i])
    return {
      role: clickable ? 'button' : undefined,
      tabIndex: clickable ? 0 : undefined,
      'aria-label': clickable ? `${b.label}: ${b.value == null ? 'not quoted' : fmt(b.value)}${b.modeled ? ' (modeled)' : ''} — show derivation` : undefined,
      onClick: clickable ? open : undefined,
      onKeyDown: clickable ? (e) => onKey(e, open) : undefined,
      onPointerEnter: () => setHover(i),
      className: clickable ? 'cursor-pointer' : undefined,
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

  const hatch = (
    <defs>
      <pattern id={hatchId} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1={0} y1={0} x2={0} y2={6} style={{ stroke: PALETTE.modeled }} strokeWidth={1.5} />
      </pattern>
    </defs>
  )
  const totalTitle = stored && !tie.tied ? <title>{`${totalLabel}: stored ${fmt(total)}, legs sum to ${fmt(tie.legSum)}`}</title> : null
  const legend = (
    <ChartLegend
      items={[
        ...(signed ? [{ label: 'Adverse (cost up)', color: PALETTE.neg, area: true }, { label: 'Favourable (cost down)', color: PALETTE.pos, area: true }] : [{ label: 'Leg', color: SERIES_LEG, area: true }]),
        { label: 'Modeled leg (hatched)', color: PALETTE.modeled, area: true },
        { label: stored ? totalLabel : `${totalLabel} (sum of the quoted legs)`, color: PALETTE.foreground, area: true },
        ...(refLine ? [{ label: refLine.label, color: PALETTE.brand, dash: true }] : []),
      ]}
    />
  )

  // ── Columns: the bars stand side by side, each name wrapped under its bar ──────────────────────
  if (columns) {
    const maxLines = Math.max(...columns.map((l) => l.length))
    const box: Box = { w: width, h: height, ...MARGIN, mb: 22 + maxLines * LINE_STEP }
    const bandW = plotW(box) / n
    const barW = bandW * 0.64
    const x = (i: number) => box.ml + (i + 0.5) * bandW
    const y = scale(lo, hi, box.mt + plotH(box), box.mt)
    const yt = ticks(lo, hi, Math.max(3, Math.floor(height / 55)))
    const nameY = height - box.mb + 14
    return (
      <figure>
        <div ref={ref} className="relative w-full select-none">
          <svg width={width} height={height} role={interactive ? 'group' : 'img'} aria-label={label} data-layout="columns" onPointerLeave={() => setHover(null)} className="block">
            {hatch}
            {yt.map((t) => (
              <g key={t}>
                <line x1={box.ml} x2={box.ml + plotW(box)} y1={y(t)} y2={y(t)} style={GRID} opacity={0.6} />
                <text x={box.ml - 6} y={y(t) + 3} textAnchor="end" style={AXIS_TEXT}>
                  {fmt(t)}
                </text>
              </g>
            ))}
            {bars.map((b, i) => {
              const top = Math.min(b.from, b.to)
              const bottom = Math.max(b.from, b.to)
              return (
                <g key={b.key} {...legGroup(b, i)}>
                  <rect x={x(i) - bandW / 2} width={bandW} y={box.mt} height={height - box.mt} fill="transparent" />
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
                  <NameText lines={columns[i]} x={x(i)} y={nameY} anchor="middle" style={AXIS_TEXT} title={b.label} />
                </g>
              )
            })}
            <g onPointerEnter={() => setHover(bars.length)}>
              <rect x={x(bars.length) - bandW / 2} width={bandW} y={box.mt} height={height - box.mt} fill="transparent" />
              <rect x={x(bars.length) - barW / 2} width={barW} y={y(Math.max(0, drawnTotal))} height={Math.max(1, Math.abs(y(0) - y(drawnTotal)))} style={{ fill: PALETTE.foreground }} opacity={0.85}>
                {totalTitle}
              </rect>
              <NameText lines={columns[bars.length]} x={x(bars.length)} y={nameY} anchor="middle" style={{ ...AXIS_TEXT, fill: PALETTE.foreground }} />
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
        {legend}
      </figure>
    )
  }

  // ── Rows: one leg per row, its name in full on the left, the bar, its value on the right ────────
  const names = [...bars.map((b) => b.label), totalLabel]
  const valueTexts = [...bars.map((b) => (b.value == null ? '—' : fmt(b.value))), fmt(drawnTotal)]
  const longestWord = Math.max(...names.flatMap((s) => s.split(/\s+/).map((w) => textPx(w))))
  const nameW = Math.max(longestWord, Math.min(Math.max(...names.map((s) => textPx(s))), Math.max(NAME_MIN, width * NAME_SHARE) - LABEL_GAP)) + LABEL_GAP
  const maxChars = Math.max(1, Math.floor((nameW - LABEL_GAP) / AXIS_CHAR_PX))
  const lines = names.map((s) => wrapWords(s, maxChars))
  const valueW = Math.max(...valueTexts.map((v) => textPx(v)))
  const px0 = nameW + COL_GAP
  const px1 = Math.max(px0 + 24, width - valueW - COL_GAP)
  const xv = scale(lo, hi, px0, px1)
  // the reference label rides above the rows; the value axis below them
  const top = refLine ? 18 : 4
  const rowH = lines.map((l) => ROW_H + (l.length - 1) * LINE_STEP)
  const rowTop = rowH.map((_, i) => top + rowH.slice(0, i).reduce((s, h) => s + h, 0))
  const rowsEnd = top + rowH.reduce((s, h) => s + h, 0)
  const mid = (i: number) => rowTop[i] + rowH[i] / 2
  const svgH = rowsEnd + 18
  // value-axis ticks, labelled left to right while a label clears the previous one and stays in the drawing
  const xt = ticks(lo, hi, Math.max(2, Math.floor((px1 - px0) / 80)))
  const tickLabels: { t: number; text: string; left: number; right: number }[] = []
  for (const t of xt) {
    const text = fmt(t)
    const w = textPx(text)
    const left = Math.min(Math.max(xv(t) - w / 2, 0), width - w)
    const prev = tickLabels[tickLabels.length - 1]
    if (prev == null || left >= prev.right + LABEL_GAP) tickLabels.push({ t, text, left, right: left + w })
  }
  const nameY = (i: number) => mid(i) - ((lines[i].length - 1) * LINE_STEP) / 2 + 3.5
  const tipX = hover === null ? 0 : xv(hover < bars.length ? bars[hover].to : drawnTotal)
  const tipY = hover === null ? 0 : rowTop[hover] + rowH[hover]
  const refText = refLine ? `${refLine.label} ${fmt(refLine.value)}` : ''
  return (
    <figure>
      <div ref={ref} className="relative w-full select-none">
        <svg width={width} height={svgH} role={interactive ? 'group' : 'img'} aria-label={label} data-layout="rows" onPointerLeave={() => setHover(null)} className="block">
          {hatch}
          {xt.map((t) => (
            <line key={t} x1={xv(t)} x2={xv(t)} y1={top} y2={rowsEnd} style={GRID} opacity={t === 0 ? 1 : 0.6} />
          ))}
          {tickLabels.map((l) => (
            <text key={l.t} x={l.left} y={rowsEnd + 12} textAnchor="start" style={AXIS_TEXT}>
              {l.text}
            </text>
          ))}
          {bars.map((b, i) => {
            const x1 = xv(Math.min(b.from, b.to))
            const x2 = xv(Math.max(b.from, b.to))
            const yb = mid(i) - ROW_BAR / 2
            const next = i + 1 < bars.length ? mid(i + 1) : mid(bars.length)
            return (
              <g key={b.key} {...legGroup(b, i)}>
                <rect x={0} width={width} y={rowTop[i]} height={rowH[i]} fill="transparent" />
                {b.value === 0 ? (
                  <line x1={xv(b.from)} x2={xv(b.from)} y1={yb} y2={yb + ROW_BAR} style={{ stroke: PALETTE.muted }} strokeWidth={1.5} />
                ) : b.value != null ? (
                  <>
                    <rect x={x1} width={Math.max(1, x2 - x1)} y={yb} height={ROW_BAR} style={{ fill: legFill(b.value) }} opacity={0.75} />
                    {b.modeled && (
                      <rect x={x1} width={Math.max(1, x2 - x1)} y={yb} height={ROW_BAR} fill={`url(#${hatchId})`} opacity={0.6}>
                        <title>{`${b.label} (Modeled)`}</title>
                      </rect>
                    )}
                  </>
                ) : null}
                {/* connector down to the next leg (or to the total bar after the last leg) */}
                <line x1={xv(b.to)} x2={xv(b.to)} y1={yb + ROW_BAR} y2={next - ROW_BAR / 2} style={{ stroke: PALETTE.border }} strokeWidth={1} />
                <NameText lines={lines[i]} x={0} y={nameY(i)} anchor="start" style={AXIS_TEXT} title={b.label} />
                <text x={width - 1} y={mid(i) + 3.5} textAnchor="end" style={{ ...AXIS_TEXT, fill: PALETTE.foreground }}>
                  {valueTexts[i]}
                </text>
              </g>
            )
          })}
          <g onPointerEnter={() => setHover(bars.length)}>
            <rect x={0} width={width} y={rowTop[bars.length]} height={rowH[bars.length]} fill="transparent" />
            <rect x={xv(Math.min(0, drawnTotal))} width={Math.max(1, Math.abs(xv(drawnTotal) - xv(0)))} y={mid(bars.length) - ROW_BAR / 2} height={ROW_BAR} style={{ fill: PALETTE.foreground }} opacity={0.85}>
              {totalTitle}
            </rect>
            <NameText lines={lines[bars.length]} x={0} y={nameY(bars.length)} anchor="start" style={{ ...AXIS_TEXT, fill: PALETTE.foreground }} />
            <text x={width - 1} y={mid(bars.length) + 3.5} textAnchor="end" style={{ ...AXIS_TEXT, fill: PALETTE.foreground }}>
              {valueTexts[bars.length]}
            </text>
          </g>
          {refLine && (
            <g>
              <line x1={xv(refLine.value)} x2={xv(refLine.value)} y1={top - 4} y2={rowsEnd} style={{ stroke: PALETTE.brand }} strokeWidth={1} strokeDasharray="4 3" opacity={0.9} />
              <text x={Math.min(Math.max(xv(refLine.value) - textPx(refText) / 2, 0), width - textPx(refText))} y={top - 7} textAnchor="start" style={{ ...AXIS_TEXT, fill: PALETTE.brand }}>
                {refText}
              </text>
            </g>
          )}
        </svg>
        {tooltip && hover !== null && <ChartTooltip x={tipX} y={tipY} width={width} title={tooltip.title} rows={tooltip.rows} />}
      </div>
      {legend}
    </figure>
  )
}
