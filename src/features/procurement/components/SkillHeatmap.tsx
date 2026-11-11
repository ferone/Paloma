import { useId } from 'react'
import { MIN_SCORED_ORIGINS, PROC_COMMODITIES } from '@shared/procurement'
import type { ForecastTarget } from '@shared/procurement/forecast'
import type { SkillCell, SkillGrid } from '@shared/procurement-views'
import { PALETTE } from '../../../design/tokens'
import { fmtNum, fmtSigned } from '../../../design/format'
import { divergingColor } from '../../../charts/util'

// Forecast skill by (line, target) × horizon. A cell the Diebold–Mariano test does not
// distinguish from the benchmark (p > 0.10, marker "ns") and a cell the test has not been run on
// (no p-value, marker "nt") are both hatched with an SVG pattern (one <pattern> per table,
// referenced by a small overlay <svg> in each cell — never a CSS background image, which some
// browsers drop in print) AND carry their text marker, so the two states read differently and
// the meaning survives without colour. Cells with too few scored origins show n only.

const TARGET_LABEL: Record<ForecastTarget, string> = { price_usd: 'USD/t', price_php: 'landed ₱/t', demand: 'demand' }
const METRIC_LABEL: Record<SkillGrid['metric'], string> = { rrmse: 'Relative RMSE', crps_skill: 'CRPS skill' }
const BENCHMARK_LABEL: Record<SkillGrid['benchmark'], string> = { futures: 'the futures-implied path', naive: 'the no-change forecast' }

/** Signed skill (positive = better than the benchmark): 1 − rRMSE, or the CRPS skill score itself. */
const signedSkill = (metric: SkillGrid['metric'], v: number | null): number | null => (v == null ? null : metric === 'rrmse' ? 1 - v : v)

type DmState = 'significant' | 'ns' | 'nt'
const dmState = (c: SkillCell): DmState => (c.dmP == null ? 'nt' : c.dmP > 0.1 ? 'ns' : 'significant')
const DM_NOTE: Record<DmState, string> = { significant: '', ns: ' · not significant', nt: ' · DM test not run' }

export function SkillHeatmap({ grid, minOrigins = MIN_SCORED_ORIGINS }: { grid: SkillGrid; minOrigins?: number }) {
  const hatchId = `skill-hatch-${useId().replace(/[^\w-]/g, '')}`
  const rows: { key: string; line: SkillCell['line']; target: ForecastTarget; label: string }[] = []
  for (const c of grid.cells) {
    const key = `${c.line}|${c.target}`
    if (!rows.some((r) => r.key === key)) rows.push({ key, line: c.line, target: c.target, label: `${PROC_COMMODITIES[c.line].short} · ${TARGET_LABEL[c.target]}` })
  }
  const horizons = [...new Set(grid.cells.map((c) => c.h))].sort((a, b) => a - b)
  const mags = grid.cells.map((c) => Math.abs(signedSkill(grid.metric, c.value) ?? 0)).sort((a, b) => a - b)
  const scaleMax = Math.max(0.05, mags[Math.floor(mags.length * 0.9)] || 0)
  const fmtCell = (v: number | null) => (grid.metric === 'rrmse' ? fmtNum(v, 2) : fmtSigned(v, 2))
  const cellOf = (row: (typeof rows)[number], h: number) => grid.cells.find((c) => c.line === row.line && c.target === row.target && c.h === h) ?? null

  if (rows.length === 0) return <p className="text-xs text-muted">No skill cells scored yet.</p>

  return (
    <div className="relative overflow-x-auto">
      <svg width={0} height={0} aria-hidden className="absolute">
        <defs>
          <pattern id={hatchId} width={5} height={5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1={0} y1={0} x2={0} y2={5} style={{ stroke: PALETTE.border }} strokeWidth={1.4} />
          </pattern>
        </defs>
      </svg>
      <table className="w-full border-separate border-spacing-px text-2xs">
        <caption className="sr-only">
          {METRIC_LABEL[grid.metric]} by horizon vs {BENCHMARK_LABEL[grid.benchmark]}; hatched cells are not significant (ns) or not yet tested (nt)
        </caption>
        <thead>
          <tr>
            <th scope="col" className="label px-1.5 py-1 text-left font-medium">
              Line · target
            </th>
            {horizons.map((h) => (
              <th key={h} scope="col" className="label px-1 py-1 text-right font-medium">
                h{h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row" className="whitespace-nowrap px-1.5 py-0.5 text-left font-normal text-muted">
                {row.label}
              </th>
              {horizons.map((h) => {
                const c = cellOf(row, h)
                if (!c) return <td key={h} className="num px-1 py-0.5 text-right text-faint">—</td>
                const thin = c.n < minOrigins
                const dm = thin ? 'significant' : dmState(c)
                const hatched = dm !== 'significant'
                const ci = c.ciLow != null && c.ciHigh != null ? ` [${fmtCell(c.ciLow)}, ${fmtCell(c.ciHigh)}]` : ''
                const title = thin
                  ? `${row.label} h${h}: ${c.n} of ${minOrigins} origins scored — track record building`
                  : `${row.label} h${h}: ${METRIC_LABEL[grid.metric]} ${fmtCell(c.value)}${ci} · DM p ${c.dmP == null ? '—' : fmtNum(c.dmP, 2)} · n ${c.n}${DM_NOTE[dm]}`
                return (
                  <td
                    key={h}
                    title={title}
                    className={`num relative px-1 py-0.5 text-right ${thin ? 'text-muted' : 'text-foreground'}`}
                    style={thin ? undefined : { background: divergingColor(signedSkill(grid.metric, c.value), scaleMax) }}
                  >
                    {hatched && (
                      <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full">
                        <rect width="100%" height="100%" fill={`url(#${hatchId})`} opacity={0.7} />
                      </svg>
                    )}
                    <span className="relative">
                      {thin ? `n ${c.n}` : fmtCell(c.value)}
                      {hatched && <span className="ml-0.5 text-faint">{dm}</span>}
                    </span>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1.5 text-2xs text-muted">
        {METRIC_LABEL[grid.metric]} vs {BENCHMARK_LABEL[grid.benchmark]}{grid.metric === 'rrmse' ? ' (below 1 = better than the benchmark)' : ' (above 0 = better than the benchmark)'}. Hatched · ns: not distinguishable from the benchmark (Diebold–Mariano, HLN-corrected, p &gt; 0.10) · nt: DM test not run yet. Cells with fewer than {minOrigins} scored origins show n only.
      </p>
    </div>
  )
}
