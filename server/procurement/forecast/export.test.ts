import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useTestDb } from '../../db/client.js'
import { upsertContractBars, upsertMacro } from '../../db/shared-repo.js'
import { upsertCotReports } from '../../macro/cot-repo.js'
import type { ReleaseRow } from '../../../shared/procurement/releases.js'
import { addMonths, monthOf } from '../../../shared/procurement.js'
import { UNIVERSE } from '../../../shared/universe.js'
import { upsertReleases, upsertSeries } from '../data/repo.js'
import { contractSymbol, coveringMonth } from '../prices.js'
import { procDataDir } from '../python.js'
import { CSV_HEADERS, FORECAST_FILES, STALE_TEMP_MS, buildForecastInputs, exportForecastInputs, exportScoreInputs, plainNumber, toCsv } from './export.js'

const CORN = UNIVERSE.corn.tonneFactor!
const AS_OF = '2024-01-15'

function weekdays(from: string, to: string): string[] {
  const out: string[] = []
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t)
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10))
  }
  return out
}

/** A contract's ordinal (2015-03 → 3) and a date's month index (2013-01 → 1): every close is 400 + 2·ord + idx, constant within a month. */
const ord = (contractMonth: string) => (Number(contractMonth.slice(0, 4)) - 2015) * 12 + Number(contractMonth.slice(5, 7))
const idx = (date: string) => (Number(date.slice(0, 4)) - 2013) * 12 + Number(date.slice(5, 7))
const close = (contractMonth: string, date: string) => 400 + 2 * ord(contractMonth) + idx(date)

/**
 * ZC history: every contract of 2015–2024 trades from the 1st of the month 14 months before its
 * contract month through the 12th of that month, cut at the as-of; plus bars AFTER the as-of with an
 * absurd close that must never be read. `skip` leaves chosen bars out (to make a gap).
 */
function seedCornHistory(skip: (symbol: string, date: string) => boolean = () => false): void {
  const rows = []
  for (let y = 2015; y <= 2024; y++) {
    for (const m of [3, 5, 7, 9, 12]) {
      const c = `${y}-${String(m).padStart(2, '0')}`
      const symbol = contractSymbol('ZC', c)
      for (const date of weekdays(`${addMonths(c, -14)}-01`, `${c}-12`)) {
        if (date > AS_OF || skip(symbol, date)) continue
        rows.push({ symbol, date, open: null, high: null, low: null, close: close(c, date), volume: null, openInterest: null, source: 'databento' })
      }
    }
  }
  for (const date of weekdays('2024-01-16', '2024-02-20')) rows.push({ symbol: 'ZCH24', date, open: null, high: null, low: null, close: 9999, volume: null, openInterest: null, source: 'yahoo' })
  upsertContractBars(rows)
}

const rel = (attribute: string, vintage: string, pubTimestamp: string, effectiveDate: string, value: number, unit: string): ReleaseRow => ({
  source: 'wasde',
  report: 'WASDE',
  seriesKey: `WASDE:Corn:United States:${attribute}`,
  effectiveDate,
  pubTimestamp,
  vintage,
  value,
  unit,
  meta: {},
})

function seedDrivers(): void {
  upsertReleases([
    rel('Avg. Farm Price', '651', '2022-12-09T17:00:00Z', '2021-09-01', 6, '$/bu'),
    rel('Avg. Farm Price', '651', '2022-12-09T17:00:00Z', '2022-09-01', 6.75, '$/bu'),
    rel('Avg. Farm Price', '657', '2023-06-09T17:00:00Z', '2022-09-01', 6.6, '$/bu'),
    rel('Avg. Farm Price', '657', '2023-06-09T17:00:00Z', '2023-09-01', 5.8, '$/bu'),
    rel('StocksToUse', '651', '2022-12-09T17:00:00Z', '2021-09-01', 0.09, 'ratio'),
    rel('StocksToUse', '651', '2022-12-09T17:00:00Z', '2022-09-01', 0.1, 'ratio'),
    rel('StocksToUse', '657', '2023-06-09T17:00:00Z', '2023-09-01', 0.15, 'ratio'),
  ])
  upsertSeries('ENSO_ONI', [{ date: '2022-08-01', value: 1.7 }, { date: '2022-09-01', value: 0.2 }, { date: '2022-10-01', value: -1.6 }, { date: '2023-07-01', value: 0.8 }], 'noaa')
  upsertCotReports([{ market: 'CORN', report: 'disagg', reportDate: '2023-12-26', publishedAt: '2023-12-29T20:30:00Z', openInterest: 1_000_000, positions: { mm: { long: 250_000, short: 125_000 } } }])
  upsertMacro([{ seriesId: 'DTWEXBGS', date: '2023-12-28', value: 119.25, source: 'fred' }])
}

const read = (dir: string, name: string) => readFileSync(join(dir, name), 'utf8')
const lines = (text: string) => text.split('\n').slice(0, -1)

describe('exportForecastInputs: the hand-off folder of facts §3', () => {
  let tmp: string

  beforeEach(() => {
    useTestDb()
    tmp = mkdtempSync(join(tmpdir(), 'paloma-forecast-export-'))
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('writes every file with the documented header and exact cells, the manifest last, and no temporary file left', () => {
    seedCornHistory()
    seedDrivers()
    const dir = join(tmp, 'corn')
    const out = exportForecastInputs('corn', dir, { asOf: AS_OF })
    expect(Object.values(out.files).map((p) => p.slice(dir.length + 1)).sort()).toEqual(Object.values(FORECAST_FILES).sort())
    expect(readdirSync(dir).sort()).toEqual(Object.values(FORECAST_FILES).sort())

    for (const name of Object.values(FORECAST_FILES)) {
      const text = read(dir, name)
      expect(text.charCodeAt(0)).not.toBe(0xfeff)
      expect(text).not.toContain('\r')
      expect(text.endsWith('\n')).toBe(true)
    }

    // target_price_usd.csv — 2015-01 … 2023-12, the 12 months of 2014 (no covering-contract closes) skipped
    const target = lines(read(dir, 'target_price_usd.csv'))
    expect(target[0]).toBe('ds,y,contract,n_bars')
    expect(target).toHaveLength(1 + 108)
    expect(target[1]).toBe(`2015-01-01,${431 * CORN},ZCH15,22`)
    expect(target[2]).toBe(`2015-02-01,${(400 + 2 * 3 + 26) * CORN},ZCH15,20`)
    expect(target[3]).toBe(`2015-03-01,${(400 + 2 * 3 + 27) * CORN},ZCH15,9`) // March on ZCH15's own sessions to the 12th
    expect(target[108]).toBe(`2023-12-01,${748 * CORN},ZCZ23,8`)
    expect(target.some((l) => l.startsWith('2024-01'))).toBe(false) // the as-of month is not a target

    // strip.csv — 13 candidate origins × 12 horizons; ZCH23 at the first origin, its close of Friday 30 December
    const strip = lines(read(dir, 'strip.csv'))
    expect(strip[0]).toBe('origin,horizon,target_month,contract,settle_date,implied')
    expect(strip).toHaveLength(1 + 13 * 12)
    expect(strip[1]).toBe(`2022-12-31,1,2023-01-01,ZCH23,2022-12-30,${718 * CORN}`)
    const lastOrigin = strip.filter((l) => l.startsWith('2023-12-31,'))
    expect(lastOrigin).toHaveLength(12)
    expect(lastOrigin[11]).toBe(`2023-12-31,12,2024-12-01,ZCZ24,2023-12-29,${close('2024-12', '2023-12-29') * CORN}`)
    expect(strip.every((l, i) => i === 0 || !l.endsWith(','))).toBe(true) // every cell priced in this history

    // wasde_price.csv — point rows, a prior-year row, the marketing year the value is about
    const wasde = lines(read(dir, 'wasde_price.csv'))
    expect(wasde[0]).toBe('origin,target_month,market_year,value,vintage,available_at,basis')
    expect(wasde).toContain(`2022-12-31,2023-01-01,2022/23,${675 * CORN},651,2022-12-09T17:00:00Z,point`)
    expect(wasde).toContain(`2022-12-31,2023-09-01,2022/23,${675 * CORN},651,2022-12-09T17:00:00Z,prior_year`)
    expect(wasde).toContain(`2023-06-30,2023-07-01,2022/23,${660 * CORN},657,2023-06-09T17:00:00Z,point`)
    expect(wasde).toContain(`2023-06-30,2023-09-01,2023/24,${580 * CORN},657,2023-06-09T17:00:00Z,point`)
    expect(wasde).toHaveLength(1 + 13 * 12)

    // covariates.csv — long form; each value at the instant it became public
    const cov = lines(read(dir, 'covariates.csv'))
    expect(cov[0]).toBe('name,ds,available_at,value')
    expect(cov).toContain('wasde_stu_us,2022-12-09,2022-12-09T17:00:00Z,0.1')
    expect(cov).toContain('wasde_stu_us,2023-06-09,2023-06-09T17:00:00Z,0.15')
    expect(cov).toContain('enso_oni,2022-08-01,2022-10-10T00:00:00Z,1.7')
    expect(cov).toContain('cot_mm_net_oi,2023-12-26,2023-12-29T20:30:00Z,0.125')
    expect(cov).toContain('dxy_broad,2023-12-28,2023-12-30T00:00:00Z,119.25')
    const slope = cov.find((l) => l.startsWith('curve_slope_c2c1,2023-12-'))!
    // end of December 2023: nearby ZCH24, second ZCK24, both closing on Friday 29 December
    expect(slope).toBe(`curve_slope_c2c1,2023-12-29,2023-12-29T23:59:59Z,${(close('2024-05', '2023-12-29') - close('2024-03', '2023-12-29')) / close('2024-03', '2023-12-29')}`)
    expect(cov.some((l) => l.startsWith('rv60,2023-12-29,2023-12-29T23:59:59Z,'))).toBe(true)
    expect(cov.some((l) => l.startsWith('wti,'))).toBe(false)

    // regimes.csv — the phase usable at each origin
    const regimes = lines(read(dir, 'regimes.csv'))
    expect(regimes[0]).toBe('origin,regime')
    expect(regimes).toHaveLength(1 + 13)
    expect(regimes[1]).toBe('2022-12-31,la_nina') // the strong Oct 2022 season, usable from 10 December, folded
    expect(regimes[13]).toBe('2023-12-31,el_nino') // the Jul 2023 season, usable from 9 September

    // manifest.json
    const manifest = JSON.parse(read(dir, 'manifest.json'))
    expect(Object.keys(manifest)).toEqual([
      'targetSource', 'firstOrigin', 'originCount', 'series', 'releases', 'modeled', 'cleanWindowFrom',
      'commodity', 'target', 'unit', 'root', 'horizons', 'minTrainMonths', 'fixedWindowMonths', 'dataThrough', 'firstMonth', 'lastMonth', 'months', 'origins', 'gaps', 'notes',
    ])
    expect(manifest).toMatchObject({
      targetSource: 'contract_settles',
      firstOrigin: '2022-12-31',
      releases: [{ report: 'WASDE', latestVintage: '657' }],
      cleanWindowFrom: {},
      commodity: 'corn',
      target: 'price_usd',
      unit: 'USD/t',
      root: 'ZC',
      horizons: 12,
      minTrainMonths: 96,
      fixedWindowMonths: 96,
      dataThrough: '2023-12-29',
      firstMonth: '2015-01-01',
      lastMonth: '2023-12-01',
      months: 108,
      gaps: [],
    })
    expect(manifest.origins).toHaveLength(13)
    expect(manifest.origins[0]).toBe('2022-12-31')
    expect(manifest.origins[12]).toBe('2023-12-31')
    expect(manifest.originCount).toEqual(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), 12 - i])))
    expect(manifest.series[0]).toEqual({ id: 'target_price_usd', dataThrough: '2023-12-29', publicationLagDays: 0 })
    expect(manifest.series).toContainEqual({ id: 'enso_oni', dataThrough: '2023-07-01', publicationLagDays: 70 })
    expect(manifest.series).toContainEqual({ id: 'dxy_broad', dataThrough: '2023-12-28', publicationLagDays: 2 })
    // the COT stamp is the ingest's schedule (report Tuesday + 3 days at 20:30Z), so its availability is modeled
    expect(manifest.modeled).toEqual([
      { component: 'wasde_price prior_year', derivation: expect.stringContaining('the latest visible marketing year') },
      { component: 'cot_mm_net_oi available_at', derivation: expect.stringContaining('1 of 1 CORN published_at stamps are the scheduled release the COT ingest writes (report date + 3 days at 20:30Z') },
    ])
    expect(manifest.notes.some((n: string) => n.startsWith('covariate cot_mm_net_oi (COT CORN managed money') && n.endsWith('1 of 1 stored published_at stamps are the scheduled release (report date + 3 days at 20:30Z), modeled — see manifest.modeled'))).toBe(true)
    expect(manifest.notes).toContain('covariate wti absent: no stored rows of macro series DCOILWTICO')
    expect(manifest.notes).toContain('2024-01 has not ended on 2024-01-15: not a target')
    expect(manifest.notes.some((n: string) => n.startsWith('12 month(s) 2014-01 → 2014-12 before the first month'))).toBe(true)
    expect(out.manifest).toEqual(manifest)
    expect(out.counts).toEqual({ target: 108, strip: 156, wasdePrice: 156, covariates: cov.length - 1, regimes: 13 })
  })

  it('reads the same inputs it writes: buildForecastInputs is the folder before serialisation', () => {
    seedCornHistory()
    const inputs = buildForecastInputs('corn', { asOf: AS_OF })
    expect(inputs.target.months).toHaveLength(108)
    expect(inputs.origins).toEqual(inputs.manifest.origins)
    // the target of each month is its covering contract's constant close of that month
    for (const t of inputs.target.months) expect(t.y).toBe(close(coveringMonth('ZC', t.month), `${t.month}-15`) * CORN)
    // no bar after the as-of reached anything (the 9999 closes of ZCH24)
    expect(inputs.strip.every((s) => s.implied !== 9999 * CORN)).toBe(true)
    expect(inputs.strip.every((s) => monthOf(s.settleDate!) === monthOf(s.origin))).toBe(true)
    // no WASDE, ENSO, COT or macro rows stored: every covariate but the price-derived two is absent
    expect(inputs.covariates.absent.map((a) => a.name)).toEqual(['wasde_stu_us', 'wasde_stu_world', 'enso_oni', 'cot_mm_net_oi', 'dxy_broad', 'wti'])
    expect(inputs.regimes.every((r) => r.regime === 'unknown')).toBe(true)
  })

  it('fewer than 96 months: no origin, the needs-96-months note counting months with a value, header-only strip / wasde / regimes', () => {
    // every session's close goes to the contract covering the NEXT month — ICE's own calendar (an SB
    // contract stops trading the month before its contract month), so each delivery month is a gap of 0
    upsertContractBars(weekdays('2024-06-03', '2026-11-10').map((date) => ({ symbol: contractSymbol('SB', coveringMonth('SB', addMonths(monthOf(date), 1))), date, open: null, high: null, low: null, close: 20, volume: null, openInterest: null, source: 'databento' })))
    const dir = join(tmp, 'sugar')
    const out = exportForecastInputs('sugar', dir, { asOf: '2026-11-11' })
    expect(out.manifest.origins).toEqual([])
    expect(out.manifest.firstOrigin).toBeNull()
    expect(out.manifest.months).toBe(29) // rows of target_price_usd.csv: 2024-06 … 2026-10
    expect(out.manifest.gaps).toEqual(['2024-07-01', '2024-10-01', '2025-03-01', '2025-05-01', '2025-07-01', '2025-10-01', '2026-03-01', '2026-05-01', '2026-07-01', '2026-10-01'])
    // history = months WITH A VALUE (29 rows − 10 gaps), the count Python's short-history warning uses
    expect(out.manifest.notes).toContain('needs 96 months of contract history; 19 available (29 months in the series, 10 of them gaps)')
    expect(out.manifest.notes.some((n) => n.startsWith('10 gap months inside the series below 5 closes of the covering contract: 2024-07, 2024-10,') && n.endsWith('no origin is exported until they are filled (the Python loader refuses a gapped series; it never interpolates)'))).toBe(true)
    expect(out.manifest.releases).toEqual([])
    expect(out.manifest.notes).toContain('wasde benchmark absent: WASDE carries no sugar table in the stored selection')
    expect(read(dir, 'strip.csv')).toBe(`${CSV_HEADERS.strip.join(',')}\n`)
    expect(read(dir, 'wasde_price.csv')).toBe(`${CSV_HEADERS.wasdePrice.join(',')}\n`)
    expect(read(dir, 'regimes.csv')).toBe(`${CSV_HEADERS.regimes.join(',')}\n`)
    expect(lines(read(dir, 'target_price_usd.csv'))).toHaveLength(1 + 29)
  })

  it('96 months or more with a gap inside: no origin (Python refuses a gapped series), the gap row written empty, no needs-96 note', () => {
    // June 2019 is covered by ZCN19: without its June closes the month is a gap of 0
    seedCornHistory((symbol, date) => symbol === 'ZCN19' && date.startsWith('2019-06'))
    const dir = join(tmp, 'corn')
    const out = exportForecastInputs('corn', dir, { asOf: AS_OF })
    expect(out.manifest).toMatchObject({ months: 108, gaps: ['2019-06-01'], origins: [], firstOrigin: null, firstMonth: '2015-01-01', lastMonth: '2023-12-01' })
    expect(out.manifest.originCount).toEqual(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), 0])))
    expect(lines(read(dir, 'target_price_usd.csv'))).toContain('2019-06-01,,ZCN19,0')
    expect(lines(read(dir, 'target_price_usd.csv'))).toHaveLength(1 + 108)
    for (const key of ['strip', 'wasdePrice', 'regimes'] as const) expect(read(dir, FORECAST_FILES[key])).toBe(`${CSV_HEADERS[key].join(',')}\n`)
    expect(out.counts).toMatchObject({ target: 108, strip: 0, wasdePrice: 0, regimes: 0 })
    expect(out.manifest.notes).toContain('1 gap month inside the series below 5 closes of the covering contract: 2019-06 — no origin is exported until they are filled (the Python loader refuses a gapped series; it never interpolates)')
    // 107 months hold a value: the history is long enough, the gap alone holds the origins back
    expect(out.manifest.notes.some((n) => n.startsWith('needs 96 months'))).toBe(false)
  })

  it('a write that fails part-way leaves no manifest.json (the completeness marker) and no temporary file', () => {
    seedCornHistory()
    const dir = join(tmp, 'corn')
    exportForecastInputs('corn', dir, { asOf: AS_OF })
    expect(existsSync(join(dir, 'manifest.json'))).toBe(true)
    // regimes.csv becomes a directory: its rename fails after the earlier files were replaced
    rmSync(join(dir, 'regimes.csv'))
    mkdirSync(join(dir, 'regimes.csv'))
    expect(() => exportForecastInputs('corn', dir, { asOf: AS_OF })).toThrow()
    expect(existsSync(join(dir, 'manifest.json'))).toBe(false)
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
    // a later good write restores the folder, Python's own files beside it untouched
    rmSync(join(dir, 'regimes.csv'), { recursive: true })
    writeFileSync(join(dir, 'backtest_price_usd.json'), '{}')
    exportForecastInputs('corn', dir, { asOf: AS_OF })
    expect(existsSync(join(dir, 'manifest.json'))).toBe(true)
    expect(read(dir, 'backtest_price_usd.json')).toBe('{}')
  })

  it('a line without a listed future is refused before anything is written', () => {
    const dir = join(tmp, 'malt')
    expect(() => exportForecastInputs('malt', dir, { asOf: AS_OF })).toThrow('malt has no listed future')
    expect(existsSync(dir)).toBe(false)
  })
})

describe('exportScoreInputs: live.csv and actuals.csv', () => {
  let tmp: string

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'paloma-score-export-'))
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('writes the live vintages by id and the actuals by month, absent values as empty cells', () => {
    const out = exportScoreInputs(
      'corn',
      [
        { id: 2, method: 'ets', origin: '2026-10-31', horizon: 1, targetMonth: '2026-11', point: 180.5, quantiles: { '0.05': 170, '0.5': 180.5, '0.95': 191 } },
        { id: 1, method: 'naive', origin: '2026-10', horizon: 2, targetMonth: '2026-12-01', point: null, quantiles: {} },
      ],
      [{ month: '2026-11', value: 182.25 }, { month: '2026-10-01', value: 175 }],
      tmp,
    )
    expect(out.counts).toEqual({ live: 2, actuals: 2 })
    expect(read(tmp, 'live.csv')).toBe(
      'live_id,method,origin,horizon,target_month,point,q0.05,q0.1,q0.25,q0.5,q0.75,q0.9,q0.95\n' +
        '1,naive,2026-10-31,2,2026-12-01,,,,,,,,\n' +
        '2,ets,2026-10-31,1,2026-11-01,180.5,170,,,180.5,,,191\n',
    )
    expect(read(tmp, 'actuals.csv')).toBe('target_month,actual\n2026-10-01,175\n2026-11-01,182.25\n')
    expect(readdirSync(tmp).sort()).toEqual(['actuals.csv', 'live.csv'])
  })

  it('refuses two different actuals for one month', () => {
    expect(() => exportScoreInputs('corn', [], [{ month: '2026-11', value: 1 }, { month: '2026-11-01', value: 2 }], tmp)).toThrow('two actuals for corn 2026-11')
  })

  it('sweeps the temporary files a killed writer left — old ones of a known file only — before it writes', () => {
    const old = (Date.now() - STALE_TEMP_MS - 60_000) / 1000
    const plant = (name: string, stale: boolean) => {
      writeFileSync(join(tmp, name), 'x')
      if (stale) utimesSync(join(tmp, name), old, old)
    }
    plant('.strip.csv.999-abcdef012345.tmp', true) // a forecast file's temp from a dead writer
    plant('.live.csv.998-0123456789ab.tmp', true) // a score file's temp from a dead writer
    plant('.manifest.json.997-aaaaaaaaaaaa.tmp', false) // young: may be a live writer's — kept
    plant('.notes.txt.999-abcdef012345.tmp', true) // not a hand-off file — kept
    plant('.strip.csv.999-abcdef.tmp', true) // not writeAtomically's tag shape — kept
    plant('backtest_price_usd.json', true) // Python's result — kept
    exportScoreInputs('corn', [], [], tmp)
    expect(readdirSync(tmp).sort()).toEqual(['.manifest.json.997-aaaaaaaaaaaa.tmp', '.notes.txt.999-abcdef012345.tmp', '.strip.csv.999-abcdef.tmp', 'actuals.csv', 'backtest_price_usd.json', 'live.csv'])
  })

  it('writes into procDataDir(line) when no folder is given (the in-memory database\'s own segment under the test suite)', () => {
    const expected = procDataDir('ethanol')
    // data/procurement/<segment of the in-memory database — 'memory-<pid>', one per test worker (python.ts)>/ethanol
    expect(dirname(dirname(expected))).toBe(resolve('data', 'procurement'))
    expect(basename(dirname(expected))).toMatch(/^memory(-\d+){0,2}$/)
    expect(basename(expected)).toBe('ethanol')
    // leave the tree as found: remove the parents this test created — rmdir only ever removes an EMPTY
    // folder, so a folder another test file is writing at the same time is never taken with it
    const parents = [dirname(expected), dirname(dirname(expected))]
    const existed = parents.map((p) => existsSync(p))
    try {
      const out = exportScoreInputs('ethanol', [], [])
      expect(out.dir).toBe(expected)
      expect(read(expected, 'live.csv')).toBe(`${CSV_HEADERS.live.join(',')}\n`)
      expect(read(expected, 'actuals.csv')).toBe('target_month,actual\n')
    } finally {
      rmSync(expected, { recursive: true, force: true })
      parents.forEach((p, i) => {
        if (existed[i]) return
        try {
          rmdirSync(p)
        } catch {
          // not empty (another test's folder) or already gone: leave it
        }
      })
    }
  })
})

describe('CSV cells', () => {
  it('writes plain decimals at full precision, never exponent notation', () => {
    expect(plainNumber(123.456)).toBe('123.456')
    expect(plainNumber(431 * CORN)).toBe(String(431 * CORN))
    expect(plainNumber(1.25e-7)).toBe('0.000000125')
    expect(plainNumber(-2.5e-8)).toBe('-0.000000025')
    expect(plainNumber(1e21)).toBe('1000000000000000000000')
    expect(plainNumber(1.5e21)).toBe('1500000000000000000000')
    expect(plainNumber(0)).toBe('0')
    expect(plainNumber(-0)).toBe('0')
    const tiny = 1e-8 / 3 // String() gives 3.3333333333333334e-9: the plain form round-trips to the same double
    expect(plainNumber(tiny)).toBe('0.0000000033333333333333334')
    expect(Number(plainNumber(tiny))).toBe(tiny)
    expect(() => plainNumber(Number.NaN)).toThrow()
  })

  it('leaves absent values empty and quotes only a cell that needs it', () => {
    expect(toCsv(['a', 'b', 'c'], [[null, Number.POSITIVE_INFINITY, 'x,y'], [1, undefined, 'say "hi"']])).toBe('a,b,c\n,,"x,y"\n1,,"say ""hi"""\n')
    expect(toCsv(['a'], [])).toBe('a\n')
  })
})
