// NOAA CPC ENSO indices for the procurement catalog (Stage 7): the Oceanic Niño Index
// (oni.ascii.txt) → ENSO_ONI and the relative ONI (RONI.ascii.txt) → ENSO_RONI, both fixed-width
// text with a header line ('SEAS YR TOTAL ANOM') and one row per three-month season. Decisions a
// reader must know:
// - A season is dated on the FIRST OF ITS CENTRE MONTH ('ASO 2026' → 2026-09-01); the YR column is
//   that month's year (CPC labels 'NDJ 2025' by December 2025, 'DJF 1950' by January 1950), so no
//   year rollover is applied.
// - The value column is found BY HEADER NAME ('ANOM', else the index's own name, else the last
//   column): the RONI file's exact columns were not inspected, and a positional read would store
//   the wrong column silently. Any non-blank line that is not a season row, a season code or year
//   that does not parse, a non-finite anomaly or one beyond ±10 °C REFUSES the file (throws; the
//   job records the error; nothing is written) — a parser that cannot trust its input never
//   returns partial data.
// - ensoState(date) answers from the latest stored ONI season whose availableAt is on or before the
//   date. The catalog lag (publicationLagDays 70) is measured from the stored centre-month date:
//   ~60 days until the season's last month closes (CPC cannot compute the Aug–Oct mean before
//   October is over) plus ~10 days of posting (ASO 2026 appeared in early November), so 'ASO 2026'
//   (2026-09-01) is usable from 2026-11-10 and never inside its own window. The lag lives in the
//   catalog, not here, so the forecast layer's generic covariate gate reads the same rule.
// - `since` and `force` do not apply: each file is the whole history from 1950 and is always
//   re-read in full (one request each).
import type { JobContext } from '../../jobs/registry.js'
import type { SeriesPoint } from '../../../shared/macro.js'
import { isCalendarDate } from '../../../shared/procurement.js'
import { PROC_SERIES, availableAt, procSeries, type ProcSeriesSpec } from '../../../shared/procurement/series.js'
import type { RefreshOpts } from './fredSeries.js'
import { isOfflineError, procFetch, textOf } from './http.js'
import { readSeries, upsertSeries } from './repo.js'

export const NOAA_INDEX_URL = {
  oni: 'https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt',
  roni: 'https://www.cpc.ncep.noaa.gov/data/indices/RONI.ascii.txt',
} as const
export type NoaaIndex = keyof typeof NOAA_INDEX_URL

/** Three-month season code → the calendar month at its centre. */
export const SEASON_CENTRE_MONTH: Readonly<Record<string, number>> = { DJF: 1, JFM: 2, FMA: 3, MAM: 4, AMJ: 5, MJJ: 6, JJA: 7, JAS: 8, ASO: 9, SON: 10, OND: 11, NDJ: 12 }
/** An anomaly beyond this is not an ENSO index value (a sentinel or a misread column). */
export const ENSO_MAX_ABS = 10

type NoaaSpec = ProcSeriesSpec & { fetch: { kind: 'noaa'; file: NoaaIndex } }

/** The catalog entries this adapter serves, in catalog order. PURE. */
export function noaaProcSpecs(): NoaaSpec[] {
  return PROC_SERIES.filter((s): s is NoaaSpec => s.fetch.kind === 'noaa')
}

/**
 * The seasons of a CPC index file as monthly points dated on the centre month, ascending. The
 * header line names the columns; the anomaly column is 'ANOM', else the index's own name
 * ('RONI'), else the last column. Throws on a missing header, an unreadable row, a duplicate
 * season or an implausible value. PURE.
 */
export function parseOniAscii(text: string, kind: NoaaIndex): SeriesPoint[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '')
  const headerAt = lines.findIndex((l) => {
    const t = l.toUpperCase().split(/\s+/)
    return t.includes('SEAS') && t.includes('YR')
  })
  if (headerAt < 0) throw new Error(`NOAA ${kind}: no header line naming SEAS and YR — the file layout changed`)
  const header = lines[headerAt].toUpperCase().split(/\s+/)
  let valueCol = header.indexOf('ANOM')
  if (valueCol < 0) valueCol = header.indexOf(kind.toUpperCase())
  if (valueCol < 0) valueCol = header.length - 1
  if (valueCol < 2) throw new Error(`NOAA ${kind}: the value column cannot be the season or year column (header ${lines[headerAt]})`)
  const byDate = new Map<string, number>()
  for (const line of lines.slice(headerAt + 1)) {
    const t = line.split(/\s+/)
    const season = t[0]?.toUpperCase()
    const month = season === undefined ? undefined : SEASON_CENTRE_MONTH[season]
    if (month === undefined) throw new Error(`NOAA ${kind}: unexpected line ${JSON.stringify(line)} — not a season row`)
    if (!/^\d{4}$/.test(t[1] ?? '')) throw new Error(`NOAA ${kind}: cannot read the year in ${JSON.stringify(line)}`)
    const raw = t[valueCol]
    const value = raw === undefined || !/^[+-]?\d+(\.\d+)?$/.test(raw) ? NaN : Number(raw)
    if (!Number.isFinite(value)) throw new Error(`NOAA ${kind}: cannot read the ${header[valueCol]} value in ${JSON.stringify(line)}`)
    if (Math.abs(value) > ENSO_MAX_ABS) throw new Error(`NOAA ${kind}: implausible anomaly ${value} in ${JSON.stringify(line)} — a sentinel or a misread column`)
    const date = `${t[1]}-${String(month).padStart(2, '0')}-01`
    if (byDate.has(date)) throw new Error(`NOAA ${kind}: season ${season} ${t[1]} appears twice`)
    byDate.set(date, value)
  }
  return [...byDate.entries()].map(([date, value]) => ({ date, value })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

export type EnsoPhase = 'el_nino_strong' | 'el_nino' | 'neutral' | 'la_nina' | 'la_nina_strong'

/** The regime of an ONI value: ±0.5 °C separates an event from neutral, ±1.5 °C marks a strong one. PURE. */
export function ensoPhaseOf(oni: number): EnsoPhase {
  if (oni >= 1.5) return 'el_nino_strong'
  if (oni >= 0.5) return 'el_nino'
  if (oni <= -1.5) return 'la_nina_strong'
  if (oni <= -0.5) return 'la_nina'
  return 'neutral'
}

export interface EnsoState {
  phase: EnsoPhase
  oni: number
  /** The season's centre-month date (the stored point's date). */
  season: string
  /** The first day the value may be used (catalog publicationLagDays after `season`). */
  availableAt: string
  /** The stored source label ('noaa'). */
  source: string
}

/**
 * The ENSO regime in force on `date` from the stored ONI: the latest season whose availableAt
 * (catalog lag of 70 days from the stored centre-month date — the season's last month has closed
 * and CPC has posted it) is on or before the date; a regime tag for the scorecard and a covariate.
 * Null when no season is available yet. Throws on a non-date.
 */
export function ensoState(date: string): EnsoState | null {
  const d = date.slice(0, 10)
  if (!isCalendarDate(d)) throw new Error(`ensoState: date must be YYYY-MM-DD (got ${date})`)
  const spec = procSeries('ENSO_ONI')
  if (!spec) throw new Error('ensoState: ENSO_ONI is missing from PROC_SERIES')
  let best: EnsoState | null = null
  for (const p of readSeries('ENSO_ONI')) {
    const at = availableAt(spec, p.date)
    if (at <= d) best = { phase: ensoPhaseOf(p.value), oni: p.value, season: p.date, availableAt: at, source: p.source }
  }
  return best
}

/**
 * Refresh ENSO_ONI and ENSO_RONI (source 'noaa'): one GET per file, parseOniAscii, upsertSeries.
 * `since` / `force` do not apply (the whole history is re-read). Returns one line with the points
 * written and their date ranges; a failing file is listed as 'error: …' while the other is
 * written; throws when neither succeeded, OfflineError at once.
 */
export async function refreshEnso(ctx: JobContext, opts: RefreshOpts = {}): Promise<string> {
  const specs = noaaProcSpecs()
  const results: string[] = []
  const errors: string[] = []
  let points = 0
  for (const [i, s] of specs.entries()) {
    ctx.progress(i / specs.length, `NOAA ${s.fetch.file}`)
    try {
      const res = await procFetch(NOAA_INDEX_URL[s.fetch.file], { expect: 'text', fetchImpl: opts.fetchImpl })
      const pts = parseOniAscii(textOf(res), s.fetch.file)
      const n = upsertSeries(s.id, pts, 'noaa')
      points += n
      results.push(n > 0 ? `${s.id} ${n} pts ${pts[0].date}→${pts[pts.length - 1].date}` : `${s.id} 0 pts`)
    } catch (err) {
      if (isOfflineError(err)) throw err
      const msg = err instanceof Error ? err.message : String(err)
      errors.push(`${s.id}: ${msg}`)
      ctx.log(`noaa: ${s.id} failed — ${msg}`)
    }
  }
  if (results.length === 0 && errors.length > 0) throw new Error(`noaa: every series failed — ${errors.join(' · ')}`)
  return [`noaa: ${results.length}/${specs.length} series · ${points} points`, ...results, ...errors.map((e) => `error: ${e}`)].join(' · ')
}
