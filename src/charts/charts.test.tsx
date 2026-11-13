// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { SpreadChart, SeasonalPattern, PerYearOverlay, EquityCurve, OutcomeHistogram, ForwardCurveChart, RegimeGateChart, SeasonalReturnsHeatmap, WindowStatsTable } from './index'
import { smoothEnvelope, type EnvelopeRow } from './SeasonalPattern'
import { bandPath, doyToLabel, extent, niceDateTicks, ticks } from './util'

const dates = Array.from({ length: 300 }, (_, i) => new Date(Date.UTC(2023, 0, 2 + i)).toISOString().slice(0, 10))

describe('chart utils', () => {
  it('ticks, extent, bands and labels', () => {
    expect(ticks(0, 10, 5)).toEqual([0, 2, 4, 6, 8, 10])
    expect(extent([1, null, 3])[0]).toBeLessThan(1)
    expect(bandPath([0, 1], [1, 1], [0, 0])).toMatch(/^M0\.0,1\.0 L1\.0,1\.0/)
    expect(doyToLabel(72)).toBe('13 Mar')
    expect(doyToLabel(1, 244)).toBe('1 Sep')
    expect(niceDateTicks(dates, 4).length).toBeGreaterThan(1)
  })
})

describe('charts render with accessible labels and no hex colours', () => {
  it('SpreadChart shows a hover read-out with the z-score', () => {
    const points = dates.map((d, i) => ({ date: d, value: Math.sin(i / 10), mean: 0, sd: 0.5, z: Math.sin(i / 10) / 0.5 }))
    const { container } = render(<SpreadChart points={points} window={60} />)
    const svg = screen.getByRole('img', { name: /rolling 60-day mean/ })
    fireEvent.pointerMove(svg, { clientX: 300, clientY: 50 })
    expect(screen.getByText('z-score')).toBeTruthy()
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{6}/i)
  })

  it('seasonal, per-year, equity, histogram, curve, gate, heatmap and window table', () => {
    const env = Array.from({ length: 200 }, (_, i) => ({ doy: i + 1, p10: -1, p25: -0.5, p50: 0, p75: 0.5, p90: 1, mean: 0 }))
    const ticksM = [{ doy: 1, label: 'Jan' }, { doy: 32, label: 'Feb' }]
    render(<SeasonalPattern envelope={env} current={{ year: 2026, points: [{ doy: 1, value: 0.2 }, { doy: 2, value: 0.3 }] }} monthTicks={ticksM} windows={[{ entryDoy: 10, exitDoy: 40, side: 'long' }]} />)
    render(<PerYearOverlay years={[{ year: 2024, points: [{ doy: 1, value: 1 }, { doy: 5, value: 2 }] }]} current={null} monthTicks={ticksM} />)
    render(<EquityCurve points={dates.slice(0, 50).map((d, i) => ({ date: d, model: i, passive: i / 2, drawdown: -i % 5 }))} />)
    render(<OutcomeHistogram bins={[{ from: -10, to: 0, count: 2 }, { from: 0, to: 10, count: 5 }]} />)
    render(<ForwardCurveChart curves={[{ key: 'now', label: 'latest', color: 'var(--brand)', nodes: [{ days: 30, label: 'Dec 26', price: 100 }, { days: 90, label: 'Feb 27', price: 101 }] }]} />)
    render(<RegimeGateChart k={2.5} points={dates.slice(0, 80).map((d) => ({ date: d, outZ: 0.5, slopeZ: -0.3 }))} />)
    render(<SeasonalReturnsHeatmap basis="pct" years={[2024]} cells={[{ year: 2024, month: 1, ret: 2.5 }]} summary={[{ month: 1, pctPositive: 100, median: 2.5, avg: 2.5 }]} />)
    render(<WindowStatsTable windows={[{ entryLabel: '1 Mar', exitLabel: '1 Apr', side: 'short', years: 9, winRate: 0.8, avgPnl: 120, medianPnl: 100, tStat: 2.1, profitFactor: 3, avgMae: -80, active: true }]} />)
    expect(screen.getByRole('img', { name: /Seasonal envelope/ })).toBeTruthy()
    expect(screen.getByRole('img', { name: /term structure/ })).toBeTruthy()
    expect(screen.getByText('now')).toBeTruthy()
    expect(screen.getAllByText('+2.5', { selector: 'td' }).length).toBe(2)
  })
})

describe('SeasonalPattern smoothing (opt-in, the procurement Strategy page)', () => {
  // A daily envelope as the quant engine stores it: each calendar day pools only the seasons that traded that day, a set
  // that repeats every seven days (the weekends), so the figures carry a weekly pattern on top of the seasonal one. Here the
  // pattern sums to zero over a week and rides on a straight trend, from day 2 (no session on 1 January) to day 101.
  const WEEK = [3, -2, 1, 0, -1, 2, -3]
  const trend = (doy: number) => doy / 10
  const env: EnvelopeRow[] = Array.from({ length: 100 }, (_, i) => {
    const doy = i + 2
    const w = WEEK[doy % 7]
    return { doy, p10: trend(doy) - 4 + w, p25: trend(doy) - 2 + w, p50: trend(doy) + w / 2, p75: trend(doy) + 2 + w, p90: trend(doy) + 4 + w, mean: trend(doy) + w }
  })
  const monthTicks = [
    { doy: 1, label: 'Jan' },
    { doy: 32, label: 'Feb' },
    { doy: 60, label: 'Mar' },
  ]
  /** Mean |Δy| between consecutive points of a drawn path, px. */
  const roughness = (path: Element | null): number => {
    const pts = (path?.getAttribute('d') ?? '').split(/[ML]/).filter((s) => s.trim()).map((s) => Number(s.split(',')[1]))
    let sum = 0
    for (let i = 1; i < pts.length; i++) sum += Math.abs(pts[i] - pts[i - 1])
    return sum / Math.max(1, pts.length - 1)
  }

  it('a centred 7-day average cancels the weekly pattern, leaves out the days whose window is cut and fills no missing day (PURE)', () => {
    const s = smoothEnvelope(env, 7)
    for (const r of s.filter((x) => x.doy >= 5 && x.doy <= 98)) {
      expect(r.mean).toBeCloseTo(trend(r.doy), 9)
      expect(r.p50).toBeCloseTo(trend(r.doy), 9)
      expect(r.p10).toBeCloseTo(trend(r.doy) - 4, 9)
      expect(r.p90).toBeCloseTo(trend(r.doy) + 4, 9)
    }
    // the first and last three days: their window runs past the envelope, so they are not drawn at all
    expect(s.filter((r) => r.mean == null).map((r) => r.doy)).toEqual([2, 3, 4, 99, 100, 101])
    expect(s.find((r) => r.doy === 2)).toEqual({ doy: 2, p10: null, p25: null, p50: null, p75: null, p90: null, mean: null })
    // a day without a row stays without one, a missing value stays missing, the others average the days they have
    const holed = env.filter((r) => r.doy !== 50).map((r) => (r.doy === 60 ? { ...r, p90: null } : r))
    const h = smoothEnvelope(holed, 7)
    expect(h.find((r) => r.doy === 50)).toBeUndefined()
    expect(h.find((r) => r.doy === 60)!.p90).toBeNull()
    const six = [49, 51, 52, 53, 54, 55].map((d) => env.find((r) => r.doy === d)!.mean!)
    expect(h.find((r) => r.doy === 52)!.mean).toBeCloseTo(six.reduce((a, b) => a + b, 0) / 6, 9)
    // an even window is the next odd one; the input is never changed
    expect(smoothEnvelope(env, 6)).toEqual(s)
    expect(env[10].mean).toBe(trend(12) + WEEK[12 % 7])
  })

  it('draws the averages only when asked, and then says so in the legend, the caption and the tooltip; the current season stays as served', () => {
    const current = { year: 2026, points: env.slice(0, 40).map((r) => ({ doy: r.doy, value: r.mean! + 1 })) }
    const { container: plain, unmount } = render(<SeasonalPattern envelope={env} current={current} monthTicks={monthTicks} />)
    // the default (the fund's Seasonality page): the stored envelope, the plain legend, no caption
    expect(screen.getByText('mean')).toBeTruthy()
    expect(plain.querySelector('figcaption')).toBeNull()
    const rawRough = roughness(plain.querySelector('path[stroke-width="1.6"]'))
    /** The x of each point of the current season's path (the y scale follows the drawn bands). */
    const xs = (root: Element) => (root.querySelector('path[stroke-width="2"]')?.getAttribute('d') ?? '').split(/[ML]/).filter((s) => s.trim()).map((s) => s.trim().split(',')[0])
    const rawCurrent = xs(plain)
    expect(rawCurrent).toHaveLength(40)
    unmount()

    const { container } = render(<SeasonalPattern envelope={env} current={current} monthTicks={monthTicks} smoothDays={7} />)
    for (const label of ['mean (7-day)', 'median (7-day)', '25–75% / 10–90% (7-day)']) expect(screen.getByText(label)).toBeTruthy()
    expect(container.querySelector('figcaption')!.textContent).toBe(
      'Bands, mean and median are centred 7-day averages of the daily envelope: each calendar day pools only the seasons that traded that day, and that set changes with the weekends, so the daily figures zig-zag. The first and last 3 days of the envelope, whose window is incomplete, are not drawn. The current season is drawn session by session, unsmoothed.',
    )
    // the drawn mean follows the trend: a small fraction of the raw line's day-to-day swing
    expect(roughness(container.querySelector('path[stroke-width="1.6"]'))).toBeLessThan(rawRough / 10)
    // the current season keeps every session it was served at
    expect(xs(container)).toEqual(rawCurrent)
    // the tooltip reads the rows that are drawn, and the current season as served: day 21 (21 Jan) shows 2026 at 6.10 (the
    // stored day's mean 5.10 plus 1) beside the average 2.10; day 50 (19 Feb) the average 5.00, never the stored day's 3.00
    const svg = screen.getByRole('img', { name: 'Seasonal envelope with the current season overlaid' })
    const at = (doy: number) => {
      fireEvent.pointerMove(svg, { clientX: 56 + ((doy - 1) / 365) * (640 - 68), clientY: 50 })
      return container.querySelector('[role="presentation"]') as HTMLElement
    }
    const value = (tip: HTMLElement, label: string) => within(tip).getByText(label).nextElementSibling!.textContent
    const jan = at(21)
    expect(within(jan).getByText('21 Jan')).toBeTruthy()
    expect([value(jan, '2026'), value(jan, 'mean (7-day)')]).toEqual(['6.10', '2.10'])
    const feb = at(50)
    expect(within(feb).getByText('19 Feb')).toBeTruthy()
    expect(value(feb, 'mean (7-day)')).toBe('5.00')
    expect(within(feb).getByText('10–90% (7-day)')).toBeTruthy()
  })
})
